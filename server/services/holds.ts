import { getDb, immediate } from "../db";
import { AppError, positiveInt } from "../errors";

export type Hold = {
  id: number;
  eventId: number;
  userId: number;
  quantity: number;
  status: "active" | "purchased" | "released";
  expiresAt: number;
};
export type Ticket = { id: number; eventId: number; holdId: number; userId: number };

const HOLD_COLUMNS = "id, event_id AS eventId, user_id AS userId, quantity, status, expires_at AS expiresAt";
const TICKET_COLUMNS = "id, event_id AS eventId, hold_id AS holdId, user_id AS userId";

// The one definition of a live hold, used by every query below. Strict ">" means
// that at the exact millisecond of expiry the hold is already gone.
const LIVE = "status = 'active' AND expires_at > @now";

function ttlMs(): number {
  return Math.round((Number(process.env.HOLD_TTL_SECONDS) || 300) * 1000);
}

// available = total - sold - live held, in one statement so it is one consistent read.
// Writes call it inside immediate(), so nothing can change it before they act on it.
export function checkAvailability(eventId: number, now: number): number {
  const row = getDb()
    .prepare(
      `SELECT total_tickets
            - (SELECT COUNT(*) FROM tickets WHERE event_id = @eventId)
            - (SELECT COALESCE(SUM(quantity), 0) FROM holds WHERE event_id = @eventId AND ${LIVE})
            AS available
       FROM events WHERE id = @eventId`,
    )
    .get({ eventId, now }) as { available: number } | undefined;
  if (!row) throw new AppError(404, "Event not found");
  return row.available;
}

export function hold(userId: number, eventId: number, quantity: unknown): Hold {
  const qty = positiveInt(quantity, "quantity");
  // Negative control for the proof only (UNSAFE_CHECK=1): checking availability before taking
  // the lock lets two processes see the same free tickets. The proof must then catch an oversell.
  const unsafeAvailable = process.env.UNSAFE_CHECK === "1" ? checkAvailability(eventId, Date.now()) : undefined;
  return immediate(() => {
    const now = Date.now(); // read after the lock is taken, so it can't go stale while waiting
    const db = getDb();
    const existing = db
      .prepare(`SELECT id FROM holds WHERE event_id = @eventId AND user_id = @userId AND ${LIVE}`)
      .get({ eventId, userId, now });
    if (existing) throw new AppError(409, "You already have tickets on hold for this event");
    const available = unsafeAvailable ?? checkAvailability(eventId, now);
    if (qty > available) throw new AppError(409, available === 0 ? "Sold out" : `Only ${available} ticket${available === 1 ? "" : "s"} left`);
    return db
      .prepare(`INSERT INTO holds (event_id, user_id, quantity, expires_at) VALUES (?, ?, ?, ?) RETURNING ${HOLD_COLUMNS}`)
      .get(eventId, userId, qty, now + ttlMs()) as Hold;
  });
}

// Shared by purchase and release (call inside immediate): the hold must exist, be yours and be live.
function ownLiveHold(userId: number, holdId: number, now: number): Hold {
  const hold = getDb()
    .prepare(`SELECT ${HOLD_COLUMNS}, (${LIVE}) AS live FROM holds WHERE id = @holdId`)
    .get({ holdId, now }) as (Hold & { live: 0 | 1 }) | undefined;
  if (!hold) throw new AppError(404, "Hold not found");
  if (hold.userId !== userId) throw new AppError(403, "That hold isn't yours");
  if (!hold.live) throw new AppError(409, hold.status === "active" ? "Hold expired" : `Hold already ${hold.status}`);
  return hold;
}

// No availability check needed: a live hold's tickets are already counted as taken,
// so turning them into sold tickets leaves sold + held unchanged.
export function purchase(userId: number, holdId: number): Ticket[] {
  // Negative control for the proof only (UNSAFE_CHECK=time): a time read before the lock goes stale
  // while we wait, so a hold that expired meanwhile still looks live. The proof must then catch an
  // oversell. A plain early read was caught 0 times in 10 runs (local lock waits are too short for a
  // hold to expire during one), so this uses the time from 50 ms earlier, as if read before a 50 ms
  // wait. In effect it is a 50 ms grace period after expiry: it shows the proof catches a wrong
  // expiry boundary.
  const unsafeNow = process.env.UNSAFE_CHECK === "time" ? Date.now() - 50 : undefined;
  return immediate(() => {
    const now = unsafeNow ?? Date.now();
    const hold = ownLiveHold(userId, holdId, now);
    const db = getDb();
    db.prepare("UPDATE holds SET status = 'purchased' WHERE id = ?").run(hold.id);
    const insert = db.prepare(`INSERT INTO tickets (event_id, hold_id, user_id) VALUES (?, ?, ?) RETURNING ${TICKET_COLUMNS}`);
    return Array.from({ length: hold.quantity }, () => insert.get(hold.eventId, hold.id, userId) as Ticket);
  });
}

export function release(userId: number, holdId: number): Hold {
  return immediate(() => {
    const now = Date.now();
    const hold = ownLiveHold(userId, holdId, now);
    return getDb()
      .prepare(`UPDATE holds SET status = 'released', expires_at = ? WHERE id = ? RETURNING ${HOLD_COLUMNS}`)
      .get(now, hold.id) as Hold;
  });
}

// The user's live hold for an event, if any: drives the hold panel on the event page.
export function liveHoldFor(userId: number, eventId: number): Hold | undefined {
  return getDb()
    .prepare(`SELECT ${HOLD_COLUMNS} FROM holds WHERE event_id = @eventId AND user_id = @userId AND ${LIVE}`)
    .get({ eventId, userId, now: Date.now() }) as Hold | undefined;
}

export type MyTicket = Ticket & { eventName: string; startsAt: string; purchasedAt: number };

export function myTickets(userId: number): MyTicket[] {
  return getDb()
    .prepare(
      `SELECT t.id, t.event_id AS eventId, t.hold_id AS holdId, t.user_id AS userId, t.created_at AS purchasedAt,
              e.name AS eventName, e.starts_at AS startsAt
         FROM tickets t JOIN events e ON e.id = t.event_id
        WHERE t.user_id = ?
        ORDER BY e.starts_at, t.id`,
    )
    .all(userId) as MyTicket[];
}
