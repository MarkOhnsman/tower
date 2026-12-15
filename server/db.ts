import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import path from "node:path";

// Cached on globalThis so dev hot reloads reuse one connection instead of opening a new one per reload.
const cache = globalThis as unknown as { towerDb?: Database.Database };

function open(): Database.Database {
  const db = new Database(process.env.DATABASE_PATH ?? "./tower.db");
  // busy_timeout first: several processes may open the file at once, and the steps below need the lock.
  db.pragma("busy_timeout = 5000");
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(readFileSync(path.join(process.cwd(), "server", "schema.sql"), "utf8"));
  return db;
}

export function getDb(): Database.Database {
  return (cache.towerDb ??= open());
}

// Runs fn inside BEGIN IMMEDIATE: the write lock is taken before fn reads anything,
// so no other process can change the data between fn's check and its write.
// Commits if fn returns, rolls back if it throws.
export function immediate<T>(fn: () => T): T {
  return getDb().transaction(fn).immediate();
}
