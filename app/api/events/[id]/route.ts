import { parseId, respond } from "@/server/errors";
import { getEvent } from "@/server/services/events";

export async function GET(_request: Request, ctx: RouteContext<"/api/events/[id]">) {
  return respond(async () => ({ event: getEvent(parseId((await ctx.params).id)) }));
}
