import Image from "next/image";
import Link from "next/link";
import type { EventWithAvailability } from "@/server/services/events";

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function ticketsLeft(available: number): string {
  return available === 0 ? "Sold out" : `${available} ticket${available === 1 ? "" : "s"} left`;
}

export default function EventCard({ event }: { event: EventWithAvailability }) {
  return (
    <Link href={`/events/${event.id}`} className="event-card d-block position-relative rounded overflow-hidden text-white">
      <Image src="/default-event.png" alt="" fill sizes="(min-width: 992px) 25vw, (min-width: 576px) 50vw, 100vw" className="event-image" />
      <div className="event-card-text position-absolute bottom-0 w-100 p-3">
        <h3 className="h5 mb-1">{event.name}</h3>
        <div className="small">{formatDate(event.startsAt)}</div>
        <div className="small fw-bold">{ticketsLeft(event.available)}</div>
      </div>
    </Link>
  );
}
