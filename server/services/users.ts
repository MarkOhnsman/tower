import { getDb } from "../db";
import { AppError } from "../errors";

export type User = { id: number; username: string };

// Creates the user if the name is new, otherwise returns the existing one.
export function login(username: unknown): User {
  if (typeof username !== "string" || !username.trim()) throw new AppError(400, "Username is required");
  const db = getDb();
  db.prepare("INSERT INTO users (username) VALUES (?) ON CONFLICT (username) DO NOTHING").run(username.trim());
  return db.prepare("SELECT id, username FROM users WHERE username = ?").get(username.trim()) as User;
}

export function getUser(id: number): User | undefined {
  return getDb().prepare("SELECT id, username FROM users WHERE id = ?").get(id) as User | undefined;
}
