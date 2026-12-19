import { sql } from "kysely"
import type { Kysely } from "kysely"
import { toSnakeCase } from "../column"
import { columnSqlType, zodInfo } from "../column"
import type {
  ColumnMeta,
  ModelDef,
  OrmSchema,
  ReferentialAction,
  SqlDialect
} from "../schema"

// ---------------------------------------------------------------------------
// SQL generation from defineSchema (drizzle-kit-style DDL).
//
// The schema's `columns` (zod) give the value shape, `columnsMeta` and
// `relations` give the database-level facts zod cannot express. Only this
// module reads `columnsMeta`; the runtime query layer never sees it.
// ---------------------------------------------------------------------------

export interface GenerateSqlOptions {
  /** SQL dialect to emit. Defaults to "postgres". */
  dialect?: SqlDialect
}


function quote(identifier: string): string {
  return `"${identifier}"`
}

interface Fk {
  table: string
  column: string
  refTable: string
  refColumn: string
  onDelete?: ReferentialAction
  onUpdate?: ReferentialAction
}

// A relation declared on the parent ("posts" on "user", from "id" to "user_id")
// is a foreign key on the child table: post.user_id REFERENCES user(id).
function collectFks(schema: OrmSchema): Fk[] {
  const fks: Fk[] = []
  for (const [table, model] of Object.entries(schema)) {
    for (const rel of Object.values(model.relations ?? {})) {
      fks.push({
        table: rel.table,
        column: toSnakeCase(rel.to),
        refTable: table,
        refColumn: toSnakeCase(rel.from),
        onDelete: rel.onDelete,
        onUpdate: rel.onUpdate
      })
    }
  }
  return fks
}

// Orders tables so referenced tables are created before referencing ones.
// Inline FK constraints require that order. A cycle leaves its tables in
// schema order (shortcut: cyclic FKs need ALTER TABLE, not handled here).
function topologicalOrder(tables: string[], fks: Fk[]): string[] {
  const order: string[] = []
  const remaining = new Set(tables)
  const deps = new Map<string, Set<string>>()
  for (const t of tables) deps.set(t, new Set())
  for (const fk of fks) deps.get(fk.table)?.add(fk.refTable)

  let progress = true
  while (progress && remaining.size > 0) {
    progress = false
    for (const t of tables) {
      if (!remaining.has(t)) continue
      const unmet = [...(deps.get(t) ?? [])].filter((d) => remaining.has(d))
      if (unmet.length === 0) {
        order.push(t)
        remaining.delete(t)
        progress = true
      }
    }
  }
  // leftover tables are part of a cycle; append in schema order
  return [...order, ...tables.filter((t) => remaining.has(t))]
}

// One resolved shape serves both the DDL generator and the schema snapshot, so
// the two can never drift.
function columnSnapshot(zodType: unknown, meta: ColumnMeta | undefined, dialect: SqlDialect): ColumnSnapshot {
  const info = zodInfo(zodType)
  const autoIncrement = meta?.autoIncrement === true
  // autoIncrement implies an integer type; serial/bigserial are rendered later.
  const type = autoIncrement
    ? info.kind === "bigint" ? "bigint" : "integer"
    : columnSqlType(zodType, dialect, meta?.type)
  return {
    type,
    autoIncrement,
    nullable: meta?.notNull !== undefined ? !meta.notNull : info.nullable,
    default: meta?.default,
    unique: meta?.unique === true,
    // sqlite autoincrement is itself the primary key
    primaryKey: meta?.primaryKey === true || (dialect !== "postgres" && autoIncrement)
  }
}

function columnType(shape: ColumnSnapshot, dialect: SqlDialect): string {
  if (!shape.autoIncrement) return shape.type
  return dialect !== "postgres" ? "integer" : shape.type === "bigint" ? "bigserial" : "serial"
}

function renderColumn(
  name: string,
  shape: ColumnSnapshot,
  dialect: SqlDialect,
  hasCompositePk: boolean
): string {
  const parts: string[] = [`${quote(name)} ${columnType(shape, dialect)}`]
  if (!shape.nullable) parts.push("not null")
  if (shape.primaryKey && !hasCompositePk) parts.push("primary key")
  if (shape.unique) parts.push("unique")
  if (shape.default !== undefined) parts.push(`default ${shape.default}`)
  if (dialect !== "postgres" && shape.autoIncrement) parts.push("autoincrement")
  return parts.join(" ")
}

function fkAction(onDelete?: ReferentialAction, onUpdate?: ReferentialAction): string {
  const del = onDelete ? ` on delete ${onDelete}` : ""
  const upd = onUpdate ? ` on update ${onUpdate}` : ""
  return `${del}${upd}`
}

/** Postgres/SQLite implicit name for a FK constraint. */
function fkConstraintName(table: string, column: string): string {
  return `${table}_${column}_fkey`
}

/** The `foreign key ... references ...` clause shared by inline and ALTER forms. */
function fkClause(fk: FkSnapshot): string {
  return (
    `foreign key (${quote(fk.column)}) references ` +
    `${quote(fk.refTable)} (${quote(fk.refColumn)})${fkAction(fk.onDelete, fk.onUpdate)}`
  )
}

/** A CHECK constraint clause: `check (expr)`, optionally named. */
function checkClause(check: CheckSnapshot): string {
  const expr = `check (${check.expr})`
  return check.name ? `constraint ${quote(check.name)} ${expr}` : expr
}

function createIndex(table: string, idx: IndexSnapshot): string {
  const name = idx.name ?? indexName(table, idx.columns, idx.expression)
  const cols = idx.columns.map(toSnakeCase).map(quote)
  if (idx.expression) cols.push(idx.expression)
  const parts = [
    `create ${idx.unique ? "unique " : ""}index ${quote(name)} on ${quote(table)} (${cols.join(", ")})`
  ]
  if (idx.where) parts.push(`where ${idx.where}`)
  return parts.join(" ")
}

// Postgres cannot inline a FK that references a table created later. Emit those
// (cyclic FKs) as ALTER TABLE after every CREATE TABLE. SQLite accepts forward
// references, so it inlines them all.
function alterAddFk(fk: Fk): string {
  const name = fkConstraintName(fk.table, fk.column)
  return `alter table ${quote(fk.table)} add constraint ${quote(name)} ${fkClause(fk)}`
}

/**
 * Generates CREATE TABLE DDL (plus indexes) from a `defineSchema` result, the
 * way drizzle-kit generates migrations from its schema. Feed the output to
 * Kysely's migrator or run it directly.
 *
 * `columnsMeta` and `relations` supply the database facts: primary key, unique,
 * auto-increment, index, type/default overrides, and foreign keys. `primaryKey`
 * and `indexes` add composite constraints.
 */
export function generateSql<const S extends OrmSchema>(
  schema: S,
  options?: GenerateSqlOptions
): string {
  // Full DDL is the diff from an empty schema.
  return diffSql({}, schema, options)
}

// ---------------------------------------------------------------------------
// Schema evolution (drizzle-kit-style diff + push).
//
// A schema is normalized into a plain JSON snapshot; two snapshots are diffed
// into CREATE/ALTER/DROP statements. `push` keeps the last-applied snapshot in
// a meta table and applies the diff. This is journal-based (not introspection),
// because DB introspection is lossy (pg-mem reports no constraints/defaults).
// ---------------------------------------------------------------------------

export interface ColumnSnapshot {
  type: string
  autoIncrement: boolean
  nullable: boolean
  default?: string
  unique: boolean
  primaryKey: boolean
}

export interface IndexSnapshot {
  name: string
  columns: string[]
  expression?: string
  where?: string
  unique: boolean
}

export interface CheckSnapshot {
  name?: string
  expr: string
}

export interface FkSnapshot {
  column: string
  refTable: string
  refColumn: string
  onDelete?: ReferentialAction
  onUpdate?: ReferentialAction
}

export interface TableSnapshot {
  columns: Record<string, ColumnSnapshot>
  /** Composite primary-key columns (empty = none). */
  primaryKey: string[]
  indexes: IndexSnapshot[]
  checks: CheckSnapshot[]
  fks: FkSnapshot[]
}

export type SchemaSnapshot = Record<string, TableSnapshot>

/** Resolves the index name the same way `createIndex` does, so snapshots match. */
function indexName(table: string, columns: readonly string[], expression?: string): string {
  const base = columns.length > 0 ? columns.map(toSnakeCase).join("_") : expression?.replace(/[^a-zA-Z0-9_]/g, "_") ?? "expr"
  return `${table}_${base}_idx`
}

function resolveIndexes(model: ModelDef, table: string): IndexSnapshot[] {
  const out: IndexSnapshot[] = []
  if (model.columnsMeta) {
    for (const [column, meta] of Object.entries(model.columnsMeta)) {
      if (meta.index) {
        out.push({
          name: typeof meta.index === "string" ? meta.index : indexName(table, [column]),
          columns: [toSnakeCase(column)],
          unique: false
        })
      }
    }
  }
  for (const idx of model.indexes ?? []) {
    out.push({
      name: idx.name ?? indexName(table, idx.columns, idx.expression),
      columns: idx.columns.map(toSnakeCase),
      expression: idx.expression,
      where: idx.where,
      unique: idx.unique === true
    })
  }
  return out
}

/**
 * Normalizes a `defineSchema` result into a plain, JSON-serializable snapshot.
 * This is the journal state `push` persists and the input `diffSql` compares.
 */
export function schemaSnapshot<const S extends OrmSchema>(
  schema: S,
  options?: GenerateSqlOptions
): SchemaSnapshot {
  const dialect = options?.dialect ?? "postgres"
  const fks = collectFks(schema)
  const out: SchemaSnapshot = {}
  for (const [table, model] of Object.entries(schema)) {
    const columns: Record<string, ColumnSnapshot> = {}
    for (const [name, zodType] of Object.entries(model.columns)) {
      columns[toSnakeCase(name)] = columnSnapshot(zodType, model.columnsMeta?.[name], dialect)
    }
    out[table] = {
      columns,
      primaryKey: model.primaryKey ? model.primaryKey.map(toSnakeCase) : [],
      indexes: resolveIndexes(model, table),
      checks: (model.checks ?? []).map((c) => ({ name: c.name, expr: c.expr })),
      // a snapshot table carries the FKs declared on it, as the child
      fks: fks
        .filter((f) => f.table === table)
        .map(({ table: _t, ...fk }) => fk)
    }
  }
  return out
}


function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

// SQLite cannot ALTER a column's type, nullability, or default in place.
function requirePostgres(
  dialect: SqlDialect,
  table: string,
  column: string,
  what: string
): void {
  if (dialect === "postgres") return
  throw new Error(
    `${what} of "${table}"."${column}" requires a table rebuild on ${dialect}; not auto-generated`
  )
}

// ALTER a column whose resolved shape changed.
function alterColumnStatements(
  table: string,
  column: string,
  prev: ColumnSnapshot,
  next: ColumnSnapshot,
  dialect: SqlDialect
): string[] {
  const out: string[] = []
  const name = quote(column)
  const t = quote(table)

  if (prev.type !== next.type || prev.autoIncrement !== next.autoIncrement) {
    requirePostgres(dialect, table, column, "altering the type")
    out.push(`alter table ${t} alter column ${name} type ${columnType(next, dialect)}`)
  }

  if (prev.nullable !== next.nullable) {
    requirePostgres(dialect, table, column, "changing nullability")
    out.push(
      `alter table ${t} alter column ${name} ${next.nullable ? "drop not null" : "set not null"}`
    )
  }

  if (prev.default !== next.default) {
    requirePostgres(dialect, table, column, "changing the default")
    out.push(
      next.default === undefined
        ? `alter table ${t} alter column ${name} drop default`
        : `alter table ${t} alter column ${name} set default ${next.default}`
    )
  }

  if (prev.unique !== next.unique) {
    const constraint = quote(`${table}_${column}_key`)
    out.push(
      next.unique
        ? `alter table ${t} add constraint ${constraint} unique (${name})`
        : `alter table ${t} drop constraint ${constraint}`
    )
  }

  return out
}

function diffTable(
  table: string,
  prev: TableSnapshot,
  next: TableSnapshot,
  dialect: SqlDialect
): string[] {
  const out: string[] = []
  const t = quote(table)

  // primary key change (composite set)
  if (!same(prev.primaryKey, next.primaryKey)) {
    if (prev.primaryKey.length > 0) {
      out.push(`alter table ${t} drop constraint ${quote(`${table}_pkey`)}`)
    }
    if (next.primaryKey.length > 0) {
      out.push(
        `alter table ${t} add primary key (${next.primaryKey.map(quote).join(", ")})`
      )
    }
  }

  // columns: added, removed, altered
  for (const [column, shape] of Object.entries(next.columns)) {
    if (!(column in prev.columns)) {
      out.push(
        `alter table ${t} add column ${renderColumn(column, shape, dialect, next.primaryKey.length > 0)}`
      )
    }
  }
  for (const column of Object.keys(prev.columns)) {
    if (!(column in next.columns)) {
      out.push(`alter table ${t} drop column ${quote(column)}`)
    }
  }
  for (const column of Object.keys(next.columns)) {
    const p = prev.columns[column]
    const n = next.columns[column]
    if (p && !same(p, n)) {
      out.push(...alterColumnStatements(table, column, p, n, dialect))
    }
  }

  // indexes: added, removed, or changed
  for (const idx of next.indexes) {
    const p = prev.indexes.find((i) => i.name === idx.name)
    if (!p) {
      out.push(createIndex(table, idx))
    } else if (!same(p, idx)) {
      out.push(`drop index ${quote(idx.name)}`)
      out.push(createIndex(table, idx))
    }
  }
  for (const idx of prev.indexes) {
    if (!next.indexes.some((i) => i.name === idx.name)) {
      out.push(`drop index ${quote(idx.name)}`)
    }
  }

  // checks: added, removed (Postgres only — SQLite cannot ALTER constraints)
  const checkAdded = next.checks.some((c) => !prev.checks.some((p) => same(p, c)))
  const checkDropped = prev.checks.some((c) => !next.checks.some((n) => same(n, c)))
  if ((checkAdded || checkDropped) && dialect !== "postgres") {
    throw new Error(
      `changing CHECK constraints on "${table}" requires a table rebuild on ${dialect}; not auto-generated`
    )
  }
  for (const check of next.checks) {
    if (!prev.checks.some((c) => same(c, check))) {
      out.push(`alter table ${t} add ${checkClause(check)}`)
    }
  }
  for (const check of prev.checks) {
    if (!next.checks.some((c) => same(c, check))) {
      out.push(`alter table ${t} drop constraint ${quote(check.name ?? `${table}_check`)}`)
    }
  }

  // foreign keys: added, removed
  for (const fk of next.fks) {
    if (!prev.fks.some((f) => same(f, fk))) {
      out.push(alterAddFk({ ...fk, table }))
    }
  }
  for (const fk of prev.fks) {
    if (!next.fks.some((f) => same(f, fk))) {
      out.push(`alter table ${t} drop constraint ${quote(fkConstraintName(table, fk.column))}`)
    }
  }

  return out
}

/** Renders CREATE TABLE (+ its indexes) from a resolved snapshot. */
function createTableFromSnapshot(table: string, snap: TableSnapshot, dialect: SqlDialect): string[] {
  const composite = snap.primaryKey
  const lines: string[] = Object.entries(snap.columns).map(([name, shape]) =>
    renderColumn(name, shape, dialect, composite.length > 0)
  )
  if (composite.length > 0) {
    lines.push(`primary key (${composite.map(quote).join(", ")})`)
  }
  for (const fk of snap.fks) {
    lines.push(fkClause(fk))
  }
  for (const check of snap.checks) {
    lines.push(checkClause(check))
  }
  const out = [`create table ${quote(table)} (\n${lines.map((l) => `  ${l}`).join(",\n")}\n)`]
  for (const idx of snap.indexes) {
    out.push(createIndex(table, idx))
  }
  return out
}

// Foreign keys collected from a snapshot, for ordering new tables by dependency.
function snapshotFks(snap: SchemaSnapshot): Fk[] {
  const out: Fk[] = []
  for (const [table, t] of Object.entries(snap)) {
    for (const fk of t.fks) {
      out.push({ table, column: fk.column, refTable: fk.refTable, refColumn: fk.refColumn, onDelete: fk.onDelete, onUpdate: fk.onUpdate })
    }
  }
  return out
}

function toSnapshot(input: SchemaSnapshot | OrmSchema, options?: GenerateSqlOptions): SchemaSnapshot {
  // a snapshot table carries `fks`; a model carries `relations`.
  const first = Object.values(input)[0] as Record<string, unknown> | undefined
  return first && "fks" in first ? (input as SchemaSnapshot) : schemaSnapshot(input as OrmSchema, options)
}

/**
 * Diffs two schema snapshots (or two `defineSchema` results) and emits the
 * CREATE/ALTER/DROP statements that turn `prev` into `next`. New tables are
 * created in foreign-key dependency order. Cyclic FKs among new tables are
 * inlined and may need manual reordering on Postgres (same limit as generateSql).
 */
export function diffSql(
  prev: SchemaSnapshot | OrmSchema,
  next: SchemaSnapshot | OrmSchema,
  options?: GenerateSqlOptions
): string {
  const dialect = options?.dialect ?? "postgres"
  const p = toSnapshot(prev, options)
  const n = toSnapshot(next, options)

  const statements: string[] = []

  // dropped tables first
  for (const table of Object.keys(p)) {
    if (!(table in n)) statements.push(`drop table ${quote(table)}`)
  }

  // new tables, dependency-ordered
  const newTables = Object.keys(n).filter((t) => !(t in p))
  const ordered = topologicalOrder(newTables, snapshotFks(n))
  const pos = new Map(ordered.map((t, i) => [t, i] as const))
  // postgres inlines only FKs to tables that already exist (prev) or were
  // created earlier in this batch; sqlite inlines all (forward refs allowed).
  const inlines = (table: string, fk: FkSnapshot): boolean =>
    dialect !== "postgres" ||
    fk.refTable in p ||
    (pos.get(fk.refTable) ?? Infinity) < (pos.get(table) ?? Infinity)

  for (const table of ordered) {
    const snap = n[table]
    const inlineFks = snap.fks.filter((fk) => inlines(table, fk))
    statements.push(...createTableFromSnapshot(table, { ...snap, fks: inlineFks }, dialect))
  }

  // the rest cannot be inlined: the referenced table does not exist yet, so
  // postgres must add them after every CREATE TABLE.
  for (const table of ordered) {
    for (const fk of n[table].fks) {
      if (!inlines(table, fk)) statements.push(alterAddFk({ ...fk, table }))
    }
  }

  // altered tables
  for (const table of Object.keys(n)) {
    if (table in p) statements.push(...diffTable(table, p[table], n[table], dialect))
  }

  return statements.map((s) => `${s};`).join("\n\n")
}

/**
 * Splits a `diffSql`/`generateSql` string into ordered statements.
 *
 * `diffSql` joins statements with `;`. Wrangler and the Cloudflare test
 * harness split migration files the same way, so this is the shared bridge
 * between sati-orm's dialect-correct SQL and any `.sql`-based apply step.
 */
export function splitStatements(sql: string): string[] {
  return sql
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

/** Name of the meta table `push` uses to journal the applied snapshot. */
const SNAPSHOT_TABLE = "_sati_schema"

/**
 * Applies the difference between the last journaled schema and `schema`
 * directly to the database, then journals the new snapshot. Idempotent: when
 * nothing changed, it executes nothing.
 *
 * The journal lives in a single-row table named `_sati_schema`. On first run
 * it creates that table and applies the full schema. On later runs it diffs.
 */
export async function push<const S extends OrmSchema>(
  db: Kysely<any>,
  schema: S,
  options?: GenerateSqlOptions
): Promise<string[]> {
  // create the journal if absent; tolerate an existing one (pg-mem lacks
  // IF NOT EXISTS, so this is the portable path)
  try {
    await db.schema
      .createTable(SNAPSHOT_TABLE)
      .addColumn("id", "integer", (c) => c.primaryKey())
      .addColumn("snapshot", "text", (c) => c.notNull())
      .execute()
  } catch {
    // already exists
  }

  const row = await db
    .selectFrom(SNAPSHOT_TABLE)
    .select("snapshot")
    .where("id", "=", 1)
    .executeTakeFirst()

  const prev: SchemaSnapshot = row?.snapshot ? (JSON.parse(row.snapshot) as SchemaSnapshot) : {}
  const next = schemaSnapshot(schema, options)

  const sqlString = diffSql(prev, next, options)
  const statements = splitStatements(sqlString)
  const snapshot = JSON.stringify(next)

  // DDL and the journal row commit together, so a failure half-way leaves the
  // database at the previous schema instead of a partial one.
  const apply = async (executor: Kysely<any>) => {
    for (const stmt of statements) {
      await sql.raw(stmt).execute(executor)
    }
    await executor
      .insertInto(SNAPSHOT_TABLE)
      .values({ id: 1, snapshot })
      .onConflict((oc) => oc.columns(["id"]).doUpdateSet({ snapshot }))
      .execute()
  }

  // shortcut: D1 has no DDL transaction; each statement commits on its own.
  if ((options?.dialect ?? "postgres") === "d1") await apply(db)
  else await db.transaction().execute(apply)

  return statements
}
