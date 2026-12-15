import { parseId, respond } from "@/server/errors";
import { purchase } from "@/server/services/holds";
import { requireUserId } from "@/server/session";

export async function POST(_request: Request, ctx: RouteContext<"/api/holds/[id]/purchase">) {
  return respond(async () => {
    const userId = await requireUserId();
    return { tickets: purchase(userId, parseId((await ctx.params).id)) };
  });
}
