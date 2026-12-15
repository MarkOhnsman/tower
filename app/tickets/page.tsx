import Link from "next/link";
import { redirect } from "next/navigation";
import { formatDate } from "@/components/EventCard";
import { myTickets, type MyTicket } from "@/server/services/holds";
import { currentUser } from "@/server/session";

export default async function TicketsPage() {
  const user = await currentUser();
  if (!user) redirect("/login");

  const byEvent = new Map<number, MyTicket[]>();
  for (const ticket of myTickets(user.id)) byEvent.set(ticket.eventId, [...(byEvent.get(ticket.eventId) ?? []), ticket]);

  return (
    <main className="container py-4">
      <h1 className="mb-4">My tickets</h1>
      {byEvent.size === 0 && <p className="text-secondary">No tickets yet. <Link href="/">Find an event</Link>.</p>}
      <div className="row row-cols-1 row-cols-md-2 g-3">
        {[...byEvent.values()].map((tickets) => (
          <div className="col" key={tickets[0].eventId}>
            <div className="card h-100">
              <div className="card-body">
                <h2 className="h5"><Link href={`/events/${tickets[0].eventId}`}>{tickets[0].eventName}</Link></h2>
                <p className="mb-2">{formatDate(tickets[0].startsAt)}</p>
                <p className="mb-0">
                  {tickets.length} ticket{tickets.length === 1 ? "" : "s"}:{" "}
                  <span className="text-secondary">{tickets.map((t) => `#${t.id}`).join(", ")}</span>
                </p>
              </div>
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
