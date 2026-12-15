"use client";

import Link from "next/link";
import { useActionState } from "react";
import { holdTickets, purchaseHold, releaseHold } from "@/app/actions";
import Countdown from "./Countdown";

type Hold = { id: number; quantity: number; expiresAt: number };
type Props = { eventId: number; available: number; loggedIn: boolean; hold?: Hold };

export default function HoldPanel({ eventId, available, loggedIn, hold }: Props) {
  if (!loggedIn) return <p><Link href="/login">Log in</Link> to hold tickets.</p>;
  if (hold) return <Basket eventId={eventId} hold={hold} />;
  return <HoldForm eventId={eventId} available={available} />;
}

function HoldForm({ eventId, available }: { eventId: number; available: number }) {
  const [state, action, pending] = useActionState(holdTickets.bind(null, eventId), {});
  if (available === 0) {
    return <p className="text-warning">Sold out. Tickets held by others come back if they aren&apos;t bought in time.</p>;
  }
  return (
    <>
      <form action={action} className="d-flex gap-2">
        <input name="quantity" type="number" min={1} max={available} defaultValue={1} required
          className="form-control" style={{ maxWidth: "6rem" }} aria-label="Number of tickets" />
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Holding…" : "Hold tickets"}
        </button>
      </form>
      {state.error && <div className="alert alert-danger mt-3">{state.error}</div>}
    </>
  );
}

function Basket({ eventId, hold }: { eventId: number; hold: Hold }) {
  const [buyState, buy, buying] = useActionState(purchaseHold.bind(null, hold.id, eventId), {});
  const [releaseState, releaseAction, releasing] = useActionState(releaseHold.bind(null, hold.id, eventId), {});
  const error = buyState.error ?? releaseState.error;
  return (
    <div className="card">
      <div className="card-body">
        <p>
          You&apos;re holding {hold.quantity} ticket{hold.quantity === 1 ? "" : "s"}.
          Time left: <Countdown expiresAt={hold.expiresAt} />
        </p>
        <div className="d-flex gap-2">
          <form action={buy}>
            <button type="submit" className="btn btn-success" disabled={buying || releasing}>
              {buying ? "Buying…" : "Buy"}
            </button>
          </form>
          <form action={releaseAction}>
            <button type="submit" className="btn btn-outline-danger" disabled={buying || releasing}>
              {releasing ? "Releasing…" : "Release"}
            </button>
          </form>
        </div>
        {error && <div className="alert alert-danger mt-3 mb-0">{error}</div>}
      </div>
    </div>
  );
}
