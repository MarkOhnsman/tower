// npm run proof: builds the app once, starts 4 `next start` processes on one SQLite file,
// fires concurrent holds, purchases and releases at them, and exits 1 on any oversell it detects,
// on duplicate purchases or releases both succeeding, or if purchasing stops working.
// Two negative controls, each of which must make it fail:
//   UNSAFE_CHECK=1     hold() checks availability before taking the lock
//   UNSAFE_CHECK=time  purchase() reads the time before taking the lock
// Add `-- --skip-build` to reuse the last build.
import Database from "better-sqlite3";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";

const PORTS = [3201, 3202, 3203, 3204];
const DB_PATH = "proof.db";
const TTL_MS = 2000;
const UNSAFE = process.env.UNSAFE_CHECK ?? "";
const UNSAFE_MODES: Record<string, string> = {
  "1": "availability is checked before the lock",
  time: "purchase reads the time before the lock",
};
if (UNSAFE && !UNSAFE_MODES[UNSAFE]) throw new Error(`UNSAFE_CHECK must be 1 or time, not ${UNSAFE}`);

const failures: string[] = [];
function fail(message: string) {
  failures.push(message);
  console.log(`  ✗ ${message}`);
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const randInt = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));

// ---------- Servers ----------

const servers: ChildProcess[] = [];
process.on("exit", () => servers.forEach((s) => s.pid && process.kill(-s.pid, "SIGTERM")));
process.on("SIGINT", () => process.exit(130));

async function startServers() {
  for (const port of PORTS) {
    const server = spawn("node_modules/.bin/next", ["start", "-p", String(port)], {
      env: { ...process.env, DATABASE_PATH: DB_PATH, HOLD_TTL_SECONDS: String(TTL_MS / 1000), UNSAFE_CHECK: UNSAFE },
      detached: true, // own process group, so the exit handler can stop it and its children
      stdio: ["ignore", "ignore", "inherit"],
    });
    servers.push(server);
  }
  for (const port of PORTS) {
    for (let i = 0; ; i++) {
      const ok = await fetch(`http://localhost:${port}/api/events`).then((r) => r.ok, () => false);
      if (ok) break;
      if (i === 100) throw new Error(`Server on port ${port} didn't start`);
      await sleep(200);
    }
  }
  console.log(`4 servers: ${PORTS.map((p, i) => `:${p} (pid ${servers[i].pid})`).join(", ")}`);
}

// ---------- HTTP client: round-robin across the 4 servers ----------

type Res = { status: number; body: any };
let requestCount = 0;
const perPort = new Map<number, number>();
const statusCounts = new Map<number, number>();

async function api(method: string, path: string, userId?: number, body?: unknown, onPort?: number): Promise<Res> {
  const port = onPort ?? PORTS[requestCount % PORTS.length];
  requestCount++;
  perPort.set(port, (perPort.get(port) ?? 0) + 1);
  try {
    const res = await fetch(`http://localhost:${port}/api${path}`, {
      method,
      headers: { "content-type": "application/json", ...(userId ? { cookie: `userId=${userId}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = { status: res.status, body: await res.json() };
    statusCounts.set(res.status, (statusCounts.get(res.status) ?? 0) + 1);
    // 409 (not enough, already holding, expired) and 503 (busy) are correct refusals under load.
    if (![200, 201, 409, 503].includes(res.status)) fail(`${method} ${path} → ${res.status} ${JSON.stringify(result.body)}`);
    return result;
  } catch (err) {
    fail(`${method} ${path} → ${(err as Error).message}`);
    return { status: 0, body: null };
  }
}

async function createEvent(name: string, totalTickets: number): Promise<number> {
  const res = await api("POST", "/events", undefined, { name, startsAt: "2027-01-01T20:00:00Z", totalTickets });
  if (res.status !== 201) throw new Error(`Couldn't create event ${name}`);
  return res.body.event.id;
}

// ---------- Checker: reads the database file directly, never through the app ----------

// A fresh database file, with the tables created before 4 servers open it at once.
for (const suffix of ["", "-wal", "-shm"]) rmSync(DB_PATH + suffix, { force: true });
const db = new Database(DB_PATH);
db.pragma("busy_timeout = 5000");
db.pragma("journal_mode = WAL");
db.exec(readFileSync("server/schema.sql", "utf8"));

const countsQuery = db.prepare(`
  SELECT e.id, e.name, e.total_tickets AS total,
         (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id) AS sold,
         (SELECT COALESCE(SUM(quantity), 0) FROM holds h
           WHERE h.event_id = e.id AND h.status = 'active' AND h.expires_at > ?) AS held
    FROM events e`);
type Counts = { id: number; name: string; total: number; sold: number; held: number };

// Start the read snapshot first, then read the time: every write in the snapshot then used a
// `now` no later than ours, the same rule the app follows by reading `now` after the lock.
const snapshot = db.transaction(() => {
  db.prepare("SELECT 1 FROM events LIMIT 1").get();
  return countsQuery.all(Date.now()) as Counts[];
});

let samples = 0;
const oversoldEvents = new Set<number>();
let sampling = true;
async function sampleLoop() {
  while (sampling) {
    samples++;
    for (const e of snapshot()) {
      if (e.sold + e.held > e.total && !oversoldEvents.has(e.id)) {
        oversoldEvents.add(e.id);
        fail(`${e.name}: sold ${e.sold} + live held ${e.held} > total ${e.total}`);
      }
    }
    await sleep(10);
  }
}

// After the run: replay every hold's lifetime from the history and check the invariant held at
// every moment, not just at the moments the sampler happened to look.
type HoldRow = {
  id: number; eventId: number; userId: number; quantity: number; status: string;
  createdAt: number; expiresAt: number; boughtAt: number | null; tickets: number;
};
function historyCheck() {
  const holds = db.prepare(`
    SELECT h.id, h.event_id AS eventId, h.user_id AS userId, h.quantity, h.status,
           h.created_at AS createdAt, h.expires_at AS expiresAt,
           (SELECT MIN(created_at) FROM tickets t WHERE t.hold_id = h.id) AS boughtAt,
           (SELECT COUNT(*) FROM tickets t WHERE t.hold_id = h.id) AS tickets
      FROM holds h`).all() as HoldRow[];
  const events = db.prepare("SELECT id, name, total_tickets AS total FROM events").all() as Counts[];

  for (const event of events) {
    const mine = holds.filter((h) => h.eventId === event.id);
    // A hold takes its tickets from createdAt; they come back at expiresAt (expiry or release),
    // unless it was purchased, when they stay taken as sold tickets.
    const changes: [number, number][] = [];
    for (const h of mine) {
      changes.push([h.createdAt, h.quantity]);
      if (h.status !== "purchased") changes.push([h.expiresAt, -h.quantity]);
    }
    changes.sort((a, b) => a[0] - b[0] || a[1] - b[1]); // at the same ms, returns before takes
    let taken = 0;
    let peak = 0;
    for (const [, delta] of changes) peak = Math.max(peak, (taken += delta));
    if (peak > event.total) fail(`${event.name}: ${peak} tickets taken at once, total is ${event.total}`);

    const sold = mine.reduce((n, h) => n + h.tickets, 0);
    if (sold > event.total) fail(`${event.name}: ${sold} tickets sold, total is ${event.total}`);

    // One live hold per user per event: a user's holds must never overlap in time.
    const byUser = new Map<number, HoldRow[]>();
    for (const h of mine) byUser.set(h.userId, [...(byUser.get(h.userId) ?? []), h]);
    for (const [userId, list] of byUser) {
      list.sort((a, b) => a.createdAt - b.createdAt);
      for (let i = 1; i < list.length; i++) {
        const prev = list[i - 1];
        const prevEnd = prev.status === "purchased" ? prev.boughtAt! : prev.expiresAt;
        if (list[i].createdAt < prevEnd) fail(`${event.name}: user ${userId} had two live holds at once`);
      }
    }
  }
  for (const h of holds) {
    const expected = h.status === "purchased" ? h.quantity : 0;
    if (h.tickets !== expected) fail(`hold ${h.id} (${h.status}, quantity ${h.quantity}) has ${h.tickets} tickets`);
  }
  return { holds: holds.length, events: events.length };
}

// ---------- Scenarios ----------

async function stampede(users: number[]) {
  const eventId = await createEvent("Stampede", 50);
  const results = await Promise.all(
    Array.from({ length: 500 }, (_, i) =>
      api("POST", `/events/${eventId}/holds`, users[i % users.length], { quantity: randInt(1, 4) })),
  );
  const accepted = results.filter((r) => r.status === 201);
  const ticketsHeld = accepted.reduce((n, r) => n + r.body.hold.quantity, 0);
  console.log(`  500 holds of 1–4 for 50 tickets: ${accepted.length} accepted (${ticketsHeld} tickets), ${results.length - accepted.length} refused`);
  if (accepted.length === 0) fail("Stampede: no hold was accepted");
}

async function mixedLoad(users: number[]) {
  const eventId = await createEvent("Mixed load", 300);
  const end = Date.now() + 3 * TTL_MS;
  const n = { holds: 0, bought: 0, buyTooLate: 0, released: 0, reheld: 0, abandoned: 0, doubled: 0, buyVsRelease: 0 };
  // Two requests for the same hold at once, sent to two different servers.
  const twoServers = () => { const i = randInt(0, PORTS.length - 1); return [PORTS[i], PORTS[(i + 1) % PORTS.length]]; };
  await Promise.all(users.map(async (userId) => {
    while (Date.now() < end) {
      const h = await api("POST", `/events/${eventId}/holds`, userId, { quantity: randInt(1, 4) });
      if (h.status !== 201) { await sleep(randInt(20, 200)); continue; }
      n.holds++;
      const holdId = h.body.hold.id;
      const roll = Math.random();
      if (roll < 0.3) {
        await sleep(randInt(0, TTL_MS + 400)); // some purchases land after expiry
        if (Math.random() < 0.3) {
          // A double-clicked purchase: at most one may succeed.
          const [a, b] = twoServers();
          const both = await Promise.all([a, b].map((port) => api("POST", `/holds/${holdId}/purchase`, userId, undefined, port)));
          const ok = both.filter((r) => r.status === 200).length;
          if (ok > 1) fail(`Mixed load: hold ${holdId} was bought twice`);
          ok ? n.bought++ : n.buyTooLate++;
          n.doubled++;
        } else {
          const p = await api("POST", `/holds/${holdId}/purchase`, userId);
          p.status === 200 ? n.bought++ : n.buyTooLate++;
        }
      } else if (roll < 0.45) {
        await sleep(randInt(0, 500));
        if (Math.random() < 0.5) {
          const [a, b] = twoServers();
          const both = await Promise.all([a, b].map((port) => api("DELETE", `/holds/${holdId}`, userId, undefined, port)));
          if (both.filter((r) => r.status === 200).length > 1) fail(`Mixed load: hold ${holdId} was released twice`);
          n.doubled++;
        } else {
          await api("DELETE", `/holds/${holdId}`, userId);
        }
        n.released++;
      } else if (roll < 0.55) {
        // Buy and release the same hold at once: exactly one of them may win.
        await sleep(randInt(0, 500));
        const [a, b] = twoServers();
        const [p, r] = await Promise.all([
          api("POST", `/holds/${holdId}/purchase`, userId, undefined, a),
          api("DELETE", `/holds/${holdId}`, userId, undefined, b),
        ]);
        if (p.status === 200 && r.status === 200) fail(`Mixed load: hold ${holdId} was both bought and released`);
        if (p.status === 200) n.bought++;
        n.buyVsRelease++;
      } else if (roll < 0.75) {
        await sleep(randInt(0, 500)); // re-hold: release, then hold a different quantity
        await api("DELETE", `/holds/${holdId}`, userId);
        await api("POST", `/events/${eventId}/holds`, userId, { quantity: randInt(1, 4) });
        n.reheld++;
      } else {
        await sleep(TTL_MS + randInt(0, 200)); // abandon: let it expire
        n.abandoned++;
      }
    }
  }));
  console.log(`  ${n.holds} holds: ${n.bought} bought, ${n.buyTooLate} bought too late (409), ${n.released} released, ${n.reheld} re-held, ${n.abandoned} left to expire`);
  console.log(`  ${n.doubled} purchases or releases sent twice at once, ${n.buyVsRelease} buy-vs-release races on the same hold`);
  // Safety alone isn't enough: a purchase that always refused would never oversell.
  if (n.bought === 0) fail("Mixed load: no purchase succeeded");
}

async function expiryRace(users: number[]) {
  const ROUNDS = 50;
  const TICKETS = 5;
  const buyers = users.slice(0, ROUNDS);
  const rivals = users.slice(ROUNDS);
  const outcomes = await Promise.all(Array.from({ length: ROUNDS }, async (_, r) => {
    const eventId = await createEvent(`Expiry race ${r + 1}`, TICKETS);
    const h = await api("POST", `/events/${eventId}/holds`, buyers[r], { quantity: TICKETS });
    if (h.status !== 201) { fail(`Expiry race ${r + 1}: buyer couldn't hold`); return "error"; }
    const { id: holdId, expiresAt } = h.body.hold;
    // Fire everything within a few ms either side of expiry (requests take a few ms to arrive).
    const at = (offset: number) => sleep(Math.max(0, expiresAt + offset - Date.now()));
    const purchase = at(randInt(-30, 10)).then(() => api("POST", `/holds/${holdId}/purchase`, buyers[r]));
    const flood = rivals.slice(0, 10).map((u) =>
      at(randInt(-30, 10)).then(() => api("POST", `/events/${eventId}/holds`, u, { quantity: randInt(1, TICKETS) })));
    const [p, ...holds] = await Promise.all([purchase, ...flood]);
    const bought = p.status === 200;
    const held = holds.some((x) => x.status === 201);
    if (bought && held) fail(`Expiry race ${r + 1}: the purchase and a new hold both won`);
    return bought ? "purchase" : held ? "holds" : "neither";
  }));
  const count = (o: string) => outcomes.filter((x) => x === o).length;
  console.log(`  ${ROUNDS} rounds: purchase won ${count("purchase")}, new holds won ${count("holds")}, neither ${count("neither")}`);
  if (count("purchase") === 0 || count("holds") === 0) {
    console.log("  ⚠ one side won every round, so the expiry boundary wasn't really exercised");
  }
}

// Every hold has ended (bought, released or expired), so every unsold ticket must be back on sale.
// Catches the opposite failure to overselling: expired or released holds that never let go.
async function releaseCheck() {
  const { lastExpiry } = db.prepare("SELECT MAX(expires_at) AS lastExpiry FROM holds").get() as { lastExpiry: number };
  await sleep(Math.max(0, lastExpiry - Date.now() + 50));
  const sold = new Map(
    (db.prepare("SELECT event_id AS id, COUNT(*) AS n FROM tickets GROUP BY event_id").all() as { id: number; n: number }[])
      .map((r) => [r.id, r.n]),
  );
  const { body } = await api("GET", "/events");
  let ok = 0;
  for (const e of body.events) {
    const expected = e.totalTickets - (sold.get(e.id) ?? 0);
    if (e.available === expected) ok++;
    else fail(`${e.name}: ${e.available} available after every hold ended, expected ${expected}`);
  }
  console.log(`  after the last hold expired, ${ok} of ${body.events.length} events show every unsold ticket back on sale`);
}

// ---------- Run ----------

console.log(UNSAFE
  ? `UNSAFE_CHECK=${UNSAFE}: negative control. ${UNSAFE_MODES[UNSAFE]}; this run should FAIL.\n`
  : "Concurrency proof\n");

if (!process.argv.includes("--skip-build")) {
  console.log("Building…");
  const build = spawnSync("node_modules/.bin/next", ["build"], { encoding: "utf8" });
  if (build.status !== 0) {
    console.log(build.stdout, build.stderr);
    process.exit(1);
  }
}

await startServers();

const users: number[] = [];
for (let i = 1; i <= 100; i++) users.push((await api("POST", "/login", undefined, { username: `user${i}` })).body.user.id);

const sampler = sampleLoop();
console.log("\n1. Stampede");
await stampede(users);
console.log("\n2. Mixed load");
await mixedLoad(users);
console.log("\n3. Expiry race");
await expiryRace(users);
sampling = false;
await sampler;

console.log("\n4. Tickets come back");
await releaseCheck();

console.log("\n5. Final check");
const checked = historyCheck();
console.log(`  replayed ${checked.holds} holds across ${checked.events} events; sampler took ${samples} snapshots`);
console.log(`  requests per server: ${PORTS.map((p) => `:${p} ${perPort.get(p)}`).join(", ")}`);
console.log(`  responses: ${[...statusCounts].sort().map(([s, c]) => `${s}×${c}`).join(", ")}`);

// Refusing everything with 503 would also never oversell.
const busy = statusCounts.get(503) ?? 0;
if (busy > requestCount * 0.01) fail(`${busy} of ${requestCount} requests got 503 (busy), more than 1%`);

if (failures.length) {
  console.log(`\nFAIL: ${failures.length} problem(s)${UNSAFE ? " (expected: the negative control caught the unsafe check)" : ""}`);
  process.exit(1);
}
console.log(`\nPASS: no oversell, and every unsold ticket came back on sale${UNSAFE ? ". The negative control did NOT catch the unsafe check" : ""}`);
process.exit(0);
