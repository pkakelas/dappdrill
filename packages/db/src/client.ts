import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema/index.js";

export type Db = ReturnType<typeof createDb>;

/**
 * TLS for a database on another machine (the web app on Vercel reaching Postgres on the engine's server): the
 * server's own certificate, which DATABASE_CA holds, so it is checked against that and nothing else. Unset, no TLS.
 */
export function databaseTls(): { ca: string; rejectUnauthorized: true } | undefined {
  const ca = process.env.DATABASE_CA?.replace(/\\n/g, "\n").trim();
  return ca ? { ca, rejectUnauthorized: true } : undefined;
}

export function createDb(url = process.env.DATABASE_URL) {
  if (!url) throw new Error("DATABASE_URL is not set");
  const client = postgres(url, { max: 10, idle_timeout: 60, onnotice: () => {}, ssl: databaseTls() });
  return drizzle(client, { schema, casing: "snake_case" });
}

// Kept on globalThis so bundlers that load this module more than once (Next.js dev layers, HMR) share one pool.
const holder = globalThis as { __dappdrillDb?: Db };
/** Process-wide connection pool. */
export function db(): Db {
  holder.__dappdrillDb ??= createDb();
  return holder.__dappdrillDb;
}
