"use client";

import { useActionState } from "react";
import { createEvent } from "@/app/actions";

export default function CreateEventForm() {
  const [state, action, pending] = useActionState(createEvent, {});
  return (
    <form action={action} className="row g-3 align-items-end">
      <div className="col-md-5">
        <label htmlFor="name" className="form-label">Name</label>
        <input id="name" name="name" className="form-control" placeholder=" " required />
      </div>
      <div className="col-md-3">
        <label htmlFor="startsAt" className="form-label">Date and time</label>
        <input id="startsAt" name="startsAt" type="datetime-local" className="form-control" required />
      </div>
      <div className="col-md-2">
        <label htmlFor="totalTickets" className="form-label">Tickets</label>
        <input id="totalTickets" name="totalTickets" type="number" min={1} className="form-control" placeholder=" " required />
      </div>
      <div className="col-md-2">
        <button type="submit" className="btn btn-primary w-100" disabled={pending}>
          {pending ? "Creating…" : "Create event"}
        </button>
      </div>
      {state.error && <div className="col-12"><div className="alert alert-danger mb-0">{state.error}</div></div>}
    </form>
  );
}
