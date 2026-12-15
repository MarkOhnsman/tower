import { respond } from "@/server/errors";
import { myTickets } from "@/server/services/holds";
import { requireUserId } from "@/server/session";

export async function GET() {
  return respond(async () => ({ tickets: myTickets(await requireUserId()) }));
}
