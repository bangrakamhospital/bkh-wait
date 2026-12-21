// PGlite (in-process PostgreSQL) with every migration of db/ applied, as
// scripts/db-migrate.mjs does (schema wait, one file after the other).
// Test helper only: no connection to any real database.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PGlite } from "@electric-sql/pglite";

const DB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "db");

/** A fresh database with db/001.. up to `upTo` (inclusive, "025" = all so far) applied. */
export async function migratedDb(upTo = "999") {
  const db = new PGlite();
  await db.exec("CREATE SCHEMA wait; SET search_path = wait, public;");
  const files = readdirSync(DB_DIR)
    .filter((n) => /^\d{3}_[a-z0-9_]+\.sql$/.test(n) && n.slice(0, 3) <= upTo)
    .sort();
  for (const f of files) {
    try {
      await db.exec(readFileSync(path.join(DB_DIR, f), "utf8"));
    } catch (err) {
      throw new Error(`${f}: ${err.message}`);
    }
  }
  return db;
}

/** The { query } shape of pg's client (rows in .rows) for scripts/lib/opd-write.mjs. */
export const pgClient = (db) => ({ query: (sql, params) => db.query(sql, params) });

/** The Queryable of src/lib/db/pg.ts (rows directly) for src/lib/opd/*.ts. */
export const queryable = (db) => ({ query: async (sql, params) => (await db.query(sql, params)).rows });
