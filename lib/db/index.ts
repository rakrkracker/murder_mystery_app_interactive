import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as schema from "./schema";

export type DB = BetterSQLite3Database<typeof schema>;

// Singleton across Next.js hot reloads and route handlers.
const globalForDb = globalThis as unknown as { __mmDb?: DB };

function createDb(): DB {
  const path = resolve(process.cwd(), process.env.DATABASE_PATH ?? "./data/app.db");
  mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  return drizzle(sqlite, { schema });
}

export function db(): DB {
  if (!globalForDb.__mmDb) globalForDb.__mmDb = createDb();
  return globalForDb.__mmDb;
}

export * as tables from "./schema";
