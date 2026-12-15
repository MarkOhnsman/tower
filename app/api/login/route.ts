import { readJson, respond } from "@/server/errors";
import { login } from "@/server/services/users";
import { setUserId } from "@/server/session";

export async function POST(request: Request) {
  return respond(async () => {
    const { username } = await readJson(request);
    const user = login(username);
    await setUserId(user.id);
    return { user };
  });
}
