import { parseId, respond } from "@/server/errors";
import { release } from "@/server/services/holds";
import { requireUserId } from "@/server/session";

export async function DELETE(_request: Request, ctx: RouteContext<"/api/holds/[id]">) {
  return respond(async () => {
    const userId = await requireUserId();
    return { hold: release(userId, parseId((await ctx.params).id)) };
  });
}
