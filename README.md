# Tower

Did you know a group of giraffes is called a tower? Tower is a small ticketing app: create events, hold tickets in a timed basket, and buy them. The one rule that matters: **sold + held tickets never exceed an event's capacity**, even under concurrent requests and right as holds expire.

Built with Next.js 16 (App Router), TypeScript, SQLite (better-sqlite3) and Bootstrap 5.

## Setup

Needs Node.js 24 or newer (tested on 26.13). Nothing else: the database is a file, created on first use.

```bash
npm install
npm run dev          # the app, at http://localhost:3000
npm run proof        # the concurrency proof (builds the app, about 15 s)
```

`npm install` may warn that some install scripts weren't run. That's fine: better-sqlite3 ships a prebuilt binary.

Log in with any username (a new name creates a new user), create an event, open it and hold some tickets.

To watch a hold expire without waiting 5 minutes, shorten the hold time:

```bash
HOLD_TTL_SECONDS=30 npm run dev
```

Settings, with defaults in `.env` (a variable set in the shell wins):

| Variable | Default | Meaning |
| --- | --- | --- |
| `HOLD_TTL_SECONDS` | `300` | How long a hold reserves tickets |
| `DATABASE_PATH` | `./tower.db` | The SQLite file. Delete it to start fresh |

### The concurrency proof

```bash
npm run proof                                       # must pass
UNSAFE_CHECK=1 npm run proof -- --skip-build        # negative control: must fail
UNSAFE_CHECK=time npm run proof -- --skip-build     # second negative control: must fail
```

`--skip-build` reuses the last build. The proof exits 0 on pass and 1 on any problem.

## Concurrency

### The approach

Every write (hold, purchase, release) runs inside one SQLite `BEGIN IMMEDIATE` transaction, and reads the current time **after** the lock is taken. All of it is in [`server/services/holds.ts`](server/services/holds.ts).

`BEGIN IMMEDIATE` takes the database's write lock before the transaction reads anything. While one write holds it, every other write waits (up to a 5 s `busy_timeout`, then 503). So each write can check and then act without anything changing in between:

**Hold**

1. Take the lock, then read `now`.
2. If this user already has a live hold for the event, refuse (409).
3. Work out availability; if the request is for more than is available, refuse (409).
4. Insert the hold with `expires_at = now + HOLD_TTL_SECONDS`, and commit.

**Purchase**

1. Take the lock, then read `now`.
2. The hold must exist (404), be yours (403) and be live (409, saying whether it expired, was released or was already purchased).
3. Mark it `purchased` and insert one ticket row per ticket, and commit. Both happen or neither does. A purchase buys the whole hold: there are no partial purchases.

Purchase doesn't re-check availability: a live hold's tickets are already counted as taken, so turning them into sold tickets leaves sold + held unchanged.

**Release**

1. Take the lock, then read `now`.
2. Check the hold the same way as purchase.
3. Set `status = 'released'` and `expires_at = now`, and commit.

**Availability is never stored.** It's worked out on every check, in one SQL statement:

```
available = total_tickets − (tickets sold) − (sum of quantity in live holds)
```

**A live hold** is `status = 'active' AND expires_at > now`. Every query uses this one definition. Strict `>` means that at the exact millisecond of expiry the hold is already gone.

### Expiry with no background job

A hold stops counting the moment `now` passes its `expires_at`, because it no longer matches the live-hold rule. Nothing has to run at expiry time, so there's no job to fall behind or fail.

Timing out isn't stored as a status. A timed-out hold is still `active` with `expires_at` in the past, and that's worked out from the time, like everything else. Releases are stored, as `released`, so the data keeps how and when every hold ended (`purchased`, `released`, or timed out) for later reporting.

### Why read the time after the lock

Anything read before the lock can be out of date by the time you act on it. If a purchase read `now` at 11:59:59.990 and then waited 20 ms for the lock, a hold that expired at 12:00:00.000 would still look live to it. Meanwhile, a rival hold could already have taken those tickets. Reading `now` inside the lock means the time, the counts and the decision all describe the same moment.

### Why this over the alternatives

| Option | Why not |
| --- | --- |
| Plain (deferred) `BEGIN` | Takes the write lock only at the first write. Under WAL, a transaction whose earlier reads have gone stale then fails with `SQLITE_BUSY` instead of waiting: safe, but contention turns into errors that every write path would have to retry |
| Stored availability counter with a conditional `UPDATE` | Fast, but expiry then needs a background job to give tickets back, and the counter can drift from the real holds |
| A sweeper job as the source of truth for expiry | Correct only as often as it runs; between runs, expired holds still block sales |
| Unique index on (user, event) for one hold per user | Expired holds still say `active`, so the index would block a user from holding again after expiry |
| SERIALIZABLE isolation with retries, optimistic locking, or a queue | All work, but each adds retry or queue code to every write path. One lock per write is the least code to get right and to explain |
| Postgres with row locks | The production path (see below). SQLite needs no server or Docker, so the app and the proof run with one command each |

**In production** I'd use Postgres. Lock the event row with `SELECT … FOR UPDATE`, so buyers for *different* events don't wait for each other, and take the time from the database so several app servers agree on expiry. The same rule carries over: use `clock_timestamp()` read after the lock, not `now()`, which is when the transaction started.

**Fairness is a separate problem.** The lock guarantees correctness, not order: when several requests wait, whichever gets the lock next wins, not necessarily the first to arrive. Fair ordering belongs in front of the sale (a waiting room), not in the database lock. See "With more time".

### How it's proven

`npm run proof` ([`scripts/proof.ts`](scripts/proof.ts)) builds the app once and starts **4 separate `next start` processes on one database file**. With one Node process, its single thread would hide any race. With four, only the database lock stands between concurrent writes. The proof logs in 100 users and sends requests to the 4 servers in turn, with a 2 s hold time:

1. **Stampede:** 500 simultaneous holds of 1–4 tickets for 50 tickets.
2. **Mixed load:** for 6 s (3 hold lifetimes), users hold, then buy (some after expiry), release, re-hold or walk away. Some purchases and releases are sent twice at once to two different servers (a double click), and some holds get a purchase and a release at the same moment. At most one of each pair may succeed. At least one purchase must succeed, because a purchase that always refused would never oversell either.
3. **Expiry race:** 50 events at once. A buyer holds all 5 tickets, then the purchase and 10 rival holds fire within milliseconds either side of expiry. They must never both win. The run reports how often each side won, to show the boundary was really hit.
4. **Tickets come back:** after the last hold ends, the API must show `available = total − sold` for every event. This catches the opposite bug, where expired or released holds never let go.
5. **Final check.**

Two checks read the database file directly, never trusting the app's answers:

- **A sampler** checks sold + live held ≤ total every 10 ms during the run.
- **A history replay** afterwards rebuilds every hold's lifetime and checks the invariant at every moment, not just the moments sampled. It also checks that no user ever had two live holds on one event, and that ticket rows match purchased holds exactly.

Any unexpected status code or network error also fails the run, and so do 503s (busy) on more than 1% of requests.

**What it doesn't cover.** The proof only catches bugs its traffic triggers. It doesn't test several machines (one clock, one disk), a clock jumping backwards, or a process crashing mid-write. Nor does it pin the expiry boundary to the exact millisecond: requests are timed over HTTP, so a bug that opens a 1 ms window, such as one query using `>=` instead of `>`, would almost never be hit. That's why a single `LIVE` definition is used everywhere; a unit test with a fixed clock would be the way to cover it.

**Negative controls.** A test that has never been seen to fail proves little, so each control removes one protection and the proof must catch it:

- `UNSAFE_CHECK=1`: `hold()` checks availability before taking the lock, a genuine race between processes. It failed 10 out of 10 runs. On a 16-core laptop the stampede oversold by 1–6 tickets every time; on slower machines the mixed load and the history replay catch it instead.
- `UNSAFE_CHECK=time`: `purchase()` uses a time read before the lock. A plain early read was caught 0 times in 10 runs: on one machine, lock waits are too short for a hold to expire during one. So this control uses a time 50 ms stale, as if read before a 50 ms lock wait. In effect that's a 50 ms grace period after expiry, so it shows the proof catches a wrong expiry boundary rather than proving lock contention is safe. It failed 13 out of 13 runs. The lesson: reading the time before the lock is invisible in local testing, so the code relies on the rule (time after the lock), not on a test.

The new checks were tested the same way, by injecting each bug temporarily: checking a hold outside the lock in `purchase()` was caught in 3 of 3 runs (holds bought twice, bought and released, wrong ticket counts), and a `purchase()` that always refuses was caught in 2 of 2 ("no purchase succeeded").

A typical passing run, about 4,000 requests split evenly across the 4 servers:

```
1. Stampede
  500 holds of 1–4 for 50 tickets: 22 accepted (50 tickets), 478 refused
2. Mixed load
  374 holds: 109 bought, 22 bought too late (409), 73 released, 72 re-held, 98 left to expire
3. Expiry race
  50 rounds: purchase won 10, new holds won 40, neither 0
4. Tickets come back
  after the last hold expired, 52 of 52 events show every unsold ticket back on sale
5. Final check
  replayed 588 holds across 52 events; sampler took 969 snapshots
  requests per server: :3201 1019, :3202 1019, :3203 1019, :3204 1018
PASS: no oversell, and every unsold ticket came back on sale
```

## How it's built

The UI reads data in server components and writes through server actions. A REST API under `/api` exposes the same operations for scripts and the proof. Pages, actions and route handlers all call the same services in `server/services/`.

```
app/
  page.tsx, login/, events/[id]/, tickets/   pages (server components)
  actions.ts                                 server actions for the UI
  api/                                       REST route handlers
components/                                  Navbar, EventCard, HoldPanel, Countdown, CreateEventForm
server/
  db.ts            one connection, WAL, busy_timeout, immediate() transaction helper
  schema.sql       users, events, holds, tickets
  services/        holds.ts (the concurrency core), events.ts, users.ts
  session.ts       the userId cookie
  errors.ts        AppError → HTTP status
scripts/proof.ts   the concurrency proof
```

### API

The logged-in user is a `userId` cookie set by `/api/login`. Errors are `{ "error": "…" }` with 400 (bad input), 401 (not logged in), 403 (not your hold), 404 (not found), 409 (not enough tickets, already holding, or hold not live) or 503 (database busy).

| Method | Path | Body | Does |
| --- | --- | --- | --- |
| POST | `/api/login` | `{ username }` | Creates the user if new; sets the cookie |
| POST | `/api/events` | `{ name, startsAt, totalTickets }` | Creates an event |
| GET | `/api/events` | | Lists events with `available` |
| GET | `/api/events/:id` | | One event with `available` |
| POST | `/api/events/:id/holds` | `{ quantity }` | Holds tickets |
| DELETE | `/api/holds/:id` | | Releases your hold |
| POST | `/api/holds/:id/purchase` | | Buys your hold; returns the tickets |
| GET | `/api/me/tickets` | | Your tickets |

```bash
curl -c me.txt -H 'content-type: application/json' -d '{"username":"alice"}' localhost:3000/api/login
curl -b me.txt -H 'content-type: application/json' -d '{"quantity":2}' localhost:3000/api/events/1/holds
```

## How I worked

I used Claude as my main development tool. I owned the direction, planning, testing strategy and review; Claude wrote essentially all of the implementation code. I worked in small, gated phases so I could review each change before moving on.

### Tools and delegation

- Claude drafted the implementation plan and checklist. I refined the spec: data models, adding a release action, and choices such as SQLite over Postgres.
- `CLAUDE.md` rules: one commit per phase and a stop for my review before continuing, which kept most changes under 200 lines.
- Claude implemented each phase; I reviewed the code and directed the next change.
- I wrote the testing plan, had Claude review and expand it, pruned its suggestions, and added the release check (unsold tickets must come back after holds end).

### What I rejected or corrected

- **A wrong claim about deferred transactions.** An early README draft said a plain `BEGIN` would oversell. Testing showed it fails with `SQLITE_BUSY` instead, which is safe but noisy, so I rewrote the explanation.
- **A tighter race test that failed for the wrong reason:** its failures came from refused connections, not overselling so it needed re-written.
- **A flaky test that relied on a blocking pause,** replaced with a more reliable approach.
- **Gaps in the proof** found in a fresh review session: double submissions and a purchase flow that never succeeds both passed. I added both checks and a 503 limit.

### Design decisions

- Keeping release and timeout distinguishable in the data, for later analytics.
- Improving imports (example: Google font) so the build and proof work offline.
- Documenting the hold-size cap as a known risk rather than expanding scope.

### Time

About 4 hours of working time: .5hrs minutes of planning and research, ~3hr implementing and reviewing, .5hrs ReadMe polish.

## Risk and review
- Ship on my own review: 
  - Simple UI, 
  - Read paths, 
  - Input validation

**I dont like having 0 second approvers even if its a quick cursory review even on simple changes the code should be easy to read and quick to approve*

- Needs a second reviewer: 
  - anything in holds.ts or db.ts, and any new write path. For example nothing enforces using immediate() which would be an issue if it was missed.
  - Unproven risks:
    - the clock jumping backwards;
    - several machines with drifting clocks, or SQLite on shared storage;
- Monitor during a big onsale:
  - 503 rate and lock wait times;
  - 409s by reason;
  - p99 hold latency;
  - holds that time out vs getting purchased;
  - sold + held against capacity, checked independently;
  - clock sync on the servers.
- The browser checks are only for fast user feedback; the server enforces every rule.

## Product questions

### 1. Oversold, but the numbers do not agree
I'd first clarify what the promoter means by "oversold." Are they referring to duplicate tickets, more people entering than expected, an incorrect capacity setting, or tickets sold through another channel?

Before the call, I'd want to compare our sales records against any available door scan data and look for discrepancies. I'd also give the Account Manager a quick explanation of how our system manages capacity and prevents overselling, so they can confidently explain what our records show without dismissing the promoter's concerns.

The goal would be to go into the conversation with facts, identify where the discrepancy might be, and avoid making assumptions before we understand what happened.

### 2. Explain your own system to a client

The most likely explanation is that at 9:02, all available tickets were either purchased or temporarily held in customers' baskets. When someone adds tickets to their basket, those tickets are temporarily unavailable to other buyers. If the purchase isn't completed within the hold window, the tickets are released and made available again.

That would explain why another customer was able to purchase two tickets at 9:14. The sold-out message reflected availability at that particular moment, rather than a permanent sellout.

I can understand why that would be confusing from a customer's perspective, but it's an intentional part of the process that helps ensure tickets aren't oversold. This could also be a longer conversation of how hold vs sold is seen by purchasers

### 3. A request you think is a bad idea

I'd explain to the Account Manager that I understand the commercial opportunity, but I think 24-hour holds introduce some significant risks. Tickets would effectively be locked away for an entire day while buyers coordinate payment, potentially turning away customers who are ready to purchase. It also creates opportunities for people to hoard inventory without any real commitment to buying.

Rather than simply saying no, I'd propose a shorter hold window that gives buyers enough time to complete checkout, alongside an option for group bookings or coordinated payments.

With the onsale still three weeks away, I'd also suggest we explore the client's actual requirements and see whether there's a way to accommodate their needs without compromising the buying experience for everyone else, such as waiting rooms, afterpay options, etc.

I'd want to find a solution that helps secure the client while protecting the integrity of the onsale.

## With more time

### Known risk

- **No cap on hold size.** A hold can be as large as the tickets left, and buying writes one ticket row per ticket inside the write lock. Buying 5 million tickets held the lock for about 18 s (measured), so every other buyer waited or got 503. The fix is a maximum per hold (I'd start at 10, configurable per event).

### Correctness and testing

- **Unit tests with a fixed clock** for `ownLiveHold` and `checkAvailability` at `expires_at − 1`, `expires_at` and `expires_at + 1`. The proof can't hit a 1 ms window over HTTP
- **Move the `UNSAFE_CHECK` negative controls out of the production service** into a test-only seam
- **Idempotency keys on purchase,** so a retried request returns the original result
- **Stop holds once an event has started.** Today, tickets can be held for past events

### Scale

- **Postgres with per-event row locks**, using the database clock so several app servers agree on expiry (see Concurrency)
- **A virtual waiting room**, so buyers get in in a fair order. Today, whichever request gets the lock next wins, not the first to arrive. One approach: shuffle everyone who arrives before the onsale opens (so bots and fast connections gain nothing), then serve later arrivals first come, first served
- **Live availability updates** instead of refreshing

### Product

- **Per-person ticket limits**
- **An on-sale time per event.** Today, sales open as soon as the event is created
- **Changing basket quantity in place,** keeping the original timer (today: release and hold again)
- **The low-tickets notice** (the brief's stretch goal): the system proposes it and a person approves it before it's published (see below)
- **Hold analytics:** abandoned carts, timeouts versus releases, re-holds before purchase, time from hold to purchase. The data already supports these; later, an audit log of every hold change
- **Guest checkout (not built; today you must log in):** I'd tie holds to a `holders` table so guests and logged-in users share one ID and go through the same logic, and collect an email at checkout. Guests could sidestep "one basket per person" with a fresh browser, so I'd add a per-event switch to turn guest checkout off for high-demand onsales
- **Buyer email on tickets,** and an orders table

### Foundations

- **Zod schemas** for request bodies and form input, replacing the hand-written checks

## Low-tickets notice: basic approach

The brief's stretch goal: the system proposes a notice and a person approves it before it's published. How I'd approach it:

- **Propose:** after a hold or purchase commits, if tickets left fall below a threshold, insert a `proposed` notice into a `notices` table. This runs outside the sale's lock, so it can't slow or break a sale. A unique index allows one open proposal per event, so two servers can't propose twice.
- **Approve:** the proposal appears on the event page, but only to the event's organiser (or roles with permissions); buyers don't see it. The organiser can edit the text, then approve or reject it. If two people approve at the same moment, only the first counts and the second is told it's already decided. Because held tickets can come back, approval re-checks how many are left and refuses if the notice is no longer true.
- **Publish:** once approved, the notice shows on the event page and event card for everyone. The system can never publish on its own, and the table records who approved it and when.
