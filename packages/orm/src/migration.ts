import { promises as fs } from "node:fs"
import path from "node:path"
import { FileMigrationProvider, Migrator } from "kysely/migration"
import type { Kysely } from "kysely"
import type { OrmSchema } from "./types"
import { diffSql, schemaSnapshot, splitStatements, type GenerateSqlOptions, type SchemaSnapshot } from "./sql"

// ---------------------------------------------------------------------------
// Plain `.sql` migration bridge (drizzle-kit replacement).
//
// Writes a folder of ordered `.sql` files, one per schema change, plus a JSON
// snapshot beside each. A `.sql`-applying tool (wrangler d1, node-pg-migrate,
// a CI step) reads the files in name order, splits each on `;`, and records
// applied file names itself. None of them needs drizzle-kit's
// `meta/_journal.json` or `*_snapshot.json`, and none needs
// `--> statement-breakpoint`. Those exist only so drizzle-kit can diff schema
// versions; sati-orm keeps that state in one JSON snapshot per `.sql` file.
//
// The bridge is therefore small and dialect-agnostic: the SQL comes from
// `diffSql`, which already emits postgres, sqlite, or d1 syntax.
// ---------------------------------------------------------------------------

/** A migration file plus the schema snapshot it brings the database to. */
export interface MigrationFile {
  /** File name, e.g. `0001_create_user.sql`, ordered lexically. */
  name: string
  /** Statements joined by `;\n\n`; the applier splits on `;`. */
  sql: string
  /** `schemaSnapshot` after this migration, persisted beside the `.sql`. */
  snapshot: SchemaSnapshot
}

/** Current migration state of an on-disk folder. */
export interface MigrationFolder {
  /** Ordered `.sql` file names, as an applying tool records them. */
  names: string[]
  /** Schema the latest file built, or `{}` for a fresh database. */
  snapshot: SchemaSnapshot
}

/**
 * Reads the applied-migration state from `dir`. Missing folder or snapshot
 * resolves to `{ names: [], snapshot: {} }`, so the next diff is a full create.
 */
export async function readMigrationFolder(dir: string): Promise<MigrationFolder> {
  let names: string[] = []
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    names = entries
      .filter((e) => e.isFile() && e.name.endsWith(".sql"))
      .map((e) => e.name)
      .sort()
  } catch {
    // folder absent = fresh database
  }

  let snapshot: SchemaSnapshot = {}
  try {
    const latest = names[names.length - 1]
    if (latest) {
      snapshot = JSON.parse(
        await fs.readFile(path.join(dir, latest.replace(/\.sql$/, ".json")), "utf8")
      ) as SchemaSnapshot
    }
  } catch {
    // no snapshot yet; diff from empty
  }

  return { names, snapshot }
}

/**
 * Computes the next migration for `schema` against the folder's current state.
 * Returns `null` when the schema already matches, so the caller skips writing.
 */
export async function nextMigrationFile(
  dir: string,
  schema: OrmSchema,
  options?: GenerateSqlOptions
): Promise<MigrationFile | null> {
  const { names, snapshot } = await readMigrationFolder(dir)
  const sql = diffSql(snapshot, schema, options)
  if (splitStatements(sql).length === 0) return null

  const idx = names.length
  const suffix = options?.dialect ?? "postgres"
  const name = `${String(idx).padStart(4, "0")}_${suffix}.sql`
  return { name, sql, snapshot: schemaSnapshot(schema, options) }
}

/** Writes a migration file plus its sidecar snapshot into `dir`. */
export async function writeMigrationFile(dir: string, file: MigrationFile): Promise<void> {
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, file.name), `${file.sql}\n`, "utf8")
  await fs.writeFile(
    path.join(dir, file.name.replace(/\.sql$/, ".json")),
    JSON.stringify(file.snapshot, null, 2) + "\n",
    "utf8"
  )
}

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