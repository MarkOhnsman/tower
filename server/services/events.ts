import { getDb } from "../db";
import { AppError, positiveInt } from "../errors";
import { checkAvailability } from "./holds";

export type Event = { id: number; name: string; startsAt: string; totalTickets: number };
export type EventWithAvailability = Event & { available: number };

const COLUMNS = "id, name, starts_at AS startsAt, total_tickets AS totalTickets";

export function createEvent(input: { name?: unknown; startsAt?: unknown; totalTickets?: unknown }): Event {
  const { name, startsAt } = input;
  if (typeof name !== "string" || !name.trim()) throw new AppError(400, "Name is required");
  const date = typeof startsAt === "string" ? new Date(startsAt) : null;
  if (!date || isNaN(date.getTime())) throw new AppError(400, "startsAt must be a date");
  const totalTickets = positiveInt(input.totalTickets, "totalTickets");
  return getDb()
    .prepare(`INSERT INTO events (name, starts_at, total_tickets) VALUES (?, ?, ?) RETURNING ${COLUMNS}`)
    .get(name.trim(), date.toISOString(), totalTickets) as Event;
}

export function listEvents(): EventWithAvailability[] {
  const now = Date.now();
  const events = getDb().prepare(`SELECT ${COLUMNS} FROM events ORDER BY starts_at`).all() as Event[];
  return events.map((event) => ({ ...event, available: checkAvailability(event.id, now) }));
}

export function getEvent(id: number): EventWithAvailability {
  const event = getDb().prepare(`SELECT ${COLUMNS} FROM events WHERE id = ?`).get(id) as Event | undefined;
  if (!event) throw new AppError(404, "Event not found");
  return { ...event, available: checkAvailability(id, Date.now()) };
}
