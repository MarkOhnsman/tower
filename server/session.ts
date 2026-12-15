import { cookies } from "next/headers";
import { AppError } from "./errors";
import { getUser, type User } from "./services/users";

const COOKIE = "userId";

export async function setUserId(id: number): Promise<void> {
  (await cookies()).set(COOKIE, String(id), { httpOnly: true, sameSite: "lax", path: "/" });
}

// The logged-in user, or undefined if the cookie is missing or names no user.
export async function currentUser(): Promise<User | undefined> {
  const id = Number((await cookies()).get(COOKIE)?.value);
  return Number.isSafeInteger(id) ? getUser(id) : undefined;
}

export async function requireUserId(): Promise<number> {
  const user = await currentUser();
  if (!user) throw new AppError(401, "Log in first");
  return user.id;
}
