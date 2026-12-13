import { promises as fs } from "node:fs"
import path from "node:path"
import type { OrmSchema } from "./types"
import { diffSql, schemaSnapshot, splitStatements, type GenerateSqlOptions, type SchemaSnapshot } from "./sql"

// ---------------------------------------------------------------------------
// Plain `.sql` migration bridge (drizzle-kit replacement).
//
// Verified against wrangler 4.157 `d1 migrations apply`: it reads a folder of
// ordered `.sql` files, splits each on `;` itself, and tracks what was applied
// by file name in the `d1_migrations` table. It never reads drizzle-kit's
// `meta/_journal.json` or `*_snapshot.json` and it ignores
// `--> statement-breakpoint`. Those exist only so drizzle-kit can diff schema
// versions; sati-orm keeps that state in one JSON snapshot per `.sql` file.
//
// The bridge is therefore small: one `.sql` file per change, named in order,
// plus one JSON snapshot the next diff builds from. Dialect-agnostic: the SQL
// comes from `diffSql`, which already emits postgres, sqlite, or d1 syntax.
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
  /** Ordered `.sql` file names, matching wrangler's `name` field. */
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