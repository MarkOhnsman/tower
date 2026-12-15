import Image from "next/image";
import { notFound } from "next/navigation";
import { formatDate, ticketsLeft } from "@/components/EventCard";
import HoldPanel from "@/components/HoldPanel";
import { AppError, parseId } from "@/server/errors";
import { getEvent, type EventWithAvailability } from "@/server/services/events";
import { liveHoldFor } from "@/server/services/holds";
import { currentUser } from "@/server/session";

export default async function EventPage({ params }: PageProps<"/events/[id]">) {
  const { id } = await params;
  let event: EventWithAvailability;
  try {
    event = getEvent(parseId(id));
  } catch (err) {
    if (err instanceof AppError && err.status === 404) notFound();
    throw err;
  }
  const user = await currentUser();
  const hold = user ? liveHoldFor(user.id, event.id) : undefined;

  return (
    <main className="container py-4">
      <div className="row g-4">
        <div className="col-md-6">
          <div className="event-banner position-relative rounded overflow-hidden">
            <Image src="/default-event.png" alt="" fill sizes="(min-width: 768px) 50vw, 100vw" className="event-image" />
          </div>
        </div>
        <div className="col-md-6">
          <h1>{event.name}</h1>
          <p className="lead">{formatDate(event.startsAt)}</p>
          <p className="fs-5 fw-bold">{ticketsLeft(event.available)}</p>
          <HoldPanel
            eventId={event.id}
            available={event.available}
            loggedIn={Boolean(user)}
            hold={hold && { id: hold.id, quantity: hold.quantity, expiresAt: hold.expiresAt }}
          />
        </div>
      </div>
    </main>
  );
}
