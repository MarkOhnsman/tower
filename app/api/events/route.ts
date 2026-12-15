import { readJson, respond } from "@/server/errors";
import { createEvent, listEvents } from "@/server/services/events";

export async function GET() {
  return respond(() => ({ events: listEvents() }));
}

export async function POST(request: Request) {
  return respond(async () => ({ event: createEvent(await readJson(request)) }), 201);
}
