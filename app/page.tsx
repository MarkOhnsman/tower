import Image from "next/image";
import { connection } from "next/server";
import CreateEventForm from "@/components/CreateEventForm";
import EventCard from "@/components/EventCard";
import { listEvents } from "@/server/services/events";

export default async function HomePage() {
  await connection(); // render on every request, never at build time: availability changes constantly
  const events = listEvents();
  return (
    <>
      <div className="banner position-relative">
        <Image src="/default-event.png" alt="" fill sizes="100vw" className="event-image" />
        <div className="position-absolute top-50 start-50 translate-middle text-center text-white">
          <h1 className="display-3 fw-bold">TOWER</h1>
        </div>
      </div>
      <main className="container py-4">
        <h2 className="mb-3">Events</h2>
        {events.length === 0 ? (
          <p className="text-secondary">No events yet. Create one below.</p>
        ) : (
          <div className="row row-cols-1 row-cols-sm-2 row-cols-lg-4 g-3">
            {events.map((event) => (
              <div className="col" key={event.id}>
                <EventCard event={event} />
              </div>
            ))}
          </div>
        )}
        <h2 className="mt-5 mb-3">Create an event</h2>
        <CreateEventForm />
      </main>
    </>
  );
}
