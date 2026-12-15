"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { describeError } from "@/server/errors";
import { createEvent as createEventRecord } from "@/server/services/events";
import { hold, purchase, release } from "@/server/services/holds";
import { login as loginUser } from "@/server/services/users";
import { requireUserId, setUserId } from "@/server/session";

export type ActionState = { error?: string };

// Runs a service call and returns its error as { error } for the form to show. Returning matters:
// in production Next replaces the message of a thrown error with a generic one.
async function attempt(fn: () => unknown): Promise<ActionState | undefined> {
  try {
    await fn();
  } catch (err) {
    return { error: describeError(err).error };
  }
}

export async function login(_prev: ActionState, form: FormData): Promise<ActionState> {
  const failed = await attempt(async () => setUserId(loginUser(form.get("username")).id));
  if (failed) return failed;
  redirect("/");
}

export async function createEvent(_prev: ActionState, form: FormData): Promise<ActionState> {
  const failed = await attempt(() =>
    createEventRecord({
      name: form.get("name"),
      startsAt: form.get("startsAt"),
      totalTickets: Number(form.get("totalTickets")),
    }),
  );
  revalidatePath("/");
  return failed ?? {};
}

// The ids are bound in the client component. A server action is a public endpoint, so they could be
// tampered with; the services check the hold belongs to the logged-in user regardless.
export async function holdTickets(eventId: number, _prev: ActionState, form: FormData): Promise<ActionState> {
  const failed = await attempt(async () => hold(await requireUserId(), eventId, Number(form.get("quantity"))));
  refreshEvent(eventId); // also on failure: "Only 2 tickets left" should come with fresh numbers
  return failed ?? {};
}

export async function releaseHold(holdId: number, eventId: number): Promise<ActionState> {
  const failed = await attempt(async () => release(await requireUserId(), holdId));
  refreshEvent(eventId);
  return failed ?? {};
}

export async function purchaseHold(holdId: number, eventId: number): Promise<ActionState> {
  const failed = await attempt(async () => purchase(await requireUserId(), holdId));
  refreshEvent(eventId);
  if (failed) return failed;
  redirect("/tickets");
}

function refreshEvent(eventId: number) {
  revalidatePath(`/events/${eventId}`);
  revalidatePath("/");
}
