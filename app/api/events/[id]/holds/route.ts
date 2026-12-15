import { parseId, readJson, respond } from "@/server/errors";
import { hold } from "@/server/services/holds";
import { requireUserId } from "@/server/session";

export async function POST(request: Request, ctx: RouteContext<"/api/events/[id]/holds">) {
  return respond(async () => {
    const userId = await requireUserId();
    const eventId = parseId((await ctx.params).id);
    const { quantity } = await readJson(request);
    return { hold: hold(userId, eventId, quantity) };
  }, 201);
}
