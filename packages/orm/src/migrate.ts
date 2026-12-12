import { promises as fs } from "node:fs"
import path from "node:path"
import { FileMigrationProvider, Migrator } from "kysely/migration"
import type { Kysely } from "kysely"

/**
 * Builds a Kysely {@link Migrator} that reads migration files from `folder`.
 *
 * Migration files are plain modules exporting `{ up(db), down?(db) }` (see
 * Kysely's `Migration` type). Kysely's own migrator tracks applied migrations
 * in a `kysely_migration` table, runs each in a transaction where the dialect
 * supports it, and returns a `MigrationResultSet` instead of throwing.
 *
 * For TypeScript migrations, run your app with a TS loader (`tsx`, `ts-node`).
 */
export function createMigrator(db: Kysely<any>, migrationFolder: string): Migrator {
  return new Migrator({
    db,
    provider: new FileMigrationProvider({ fs, path, migrationFolder })
  })
}
