import type { Kysely } from "kysely"
import type { D1Binding, Scope, WriteHooks } from "./types"
import { z } from "zod"


// Schema definition (single source of truth: zod columns + relations)

export type RelationType = "one" | "many"

/** SQL dialect the generator emits and the runtime array operators target. */
export type SqlDialect = "postgres" | "sqlite" | "d1"

/** Referential action for foreign keys generated from relations. */
export type ReferentialAction =
  | "cascade"
  | "set null"
  | "restrict"
  | "no action"
  | "set default"

/**
 * Database-level metadata for one column, expressed explicitly because zod
 * types cannot describe it (Jalur B). Only the SQL generator consumes this.
 */
export interface ColumnMeta {
  /** Marks the column as PRIMARY KEY. */
  primaryKey?: boolean
  /** Adds a UNIQUE constraint. */
  unique?: boolean
  /** Auto-incrementing integer (serial / AUTOINCREMENT). */
  autoIncrement?: boolean
  /** Explicit SQL column type, overriding the zod-derived type. */
  type?: string
  /** SQL DEFAULT expression, e.g. "now()", "gen_random_uuid()". */
  default?: string
  /** Override nullability derived from zod optional/nullable. */
  notNull?: boolean
  /** Create an index on this column. A string names it, true derives a name. */
  index?: boolean | string
}

export interface RelationDef {
  table: string
  type: RelationType
  from: string
  to: string
  /** FK action when the referenced row is deleted. */
  onDelete?: ReferentialAction
  /** FK action when the referenced row's key is updated. */
  onUpdate?: ReferentialAction
}

/** A composite (or multi-column) index declared at the model level. */
export interface IndexDef {
  /** Columns the index spans, in order. Keys must be columns. */
  columns: readonly string[]
  /** Raw SQL appended to the column list, e.g. `"lower(code)"` for an expression index. */
  expression?: string
  /** Raw predicate for a partial index, e.g. `"deleted_at IS NULL"`. */
  where?: string
  /** Marks a UNIQUE index. */
  unique?: boolean
  /** Index name. Defaults to `<table>_<col1>_<col2>_idx`; set it for expression-only indexes. */
  name?: string
}

/** A table-level CHECK constraint. The expression is raw SQL and must be portable across dialects. */
export interface CheckDef {
  /** Constraint name. Optional; Postgres auto-names, SQLite accepts unnamed. */
  name?: string
  /** Raw boolean expression, e.g. `"amount > 0"` or `"kind IN ('item','service')"`. */
  expr: string
}

/** A table definition returned by `defineTable`, before relations are attached. */
export interface TableDef<Cols extends z.ZodRawShape = z.ZodRawShape> {
  columns: Cols
  /** Database-level column metadata for SQL generation. Keys must be columns. */
  columnsMeta?: Record<string, ColumnMeta> | undefined
  /** Composite primary key over multiple columns. Keys must be columns. */
  primaryKey?: readonly string[] | undefined
  /** Composite or multi-column indexes, including expression and partial indexes. */
  indexes?: readonly IndexDef[] | undefined
  /** Table-level CHECK constraints. */
  checks?: readonly CheckDef[] | undefined
  /** Columns the database fills on insert (serial PKs, defaults). Omitted from create input. */
  defaults?: readonly string[] | undefined
  /** Soft delete is on by default (injects a `deletedAt` column); set `false` to disable. */
  softDelete?: boolean | undefined
}

/**
 * A relation that references another table by its `defineTable` object, before
 * `combine` resolves the object to a table name. `many` and `one` build these.
 */
export interface RelationRef<T extends TableDef = TableDef> {
  table: T
  type: RelationType
  from: string
  to: string
  onDelete?: ReferentialAction
  onUpdate?: ReferentialAction
}

/** A schema entry: a table plus its name-resolved relations (what `combine` emits). */
export interface ModelDef extends TableDef {
  relations?: Record<string, RelationDef>
}

export type OrmSchema = Record<string, ModelDef>

/**
 * Fully-resolved context for one model: everything a query or write needs to
 * target a table. The single "adapter" threaded through the runtime so callers
 * never pass `db`, `schema`, `softDelete` and `dialect` as separate arguments.
 */
export interface ModelCtx<
  S extends OrmSchema = OrmSchema,
  T extends TableName<S> = TableName<S>
> {
  db: Kysely<any>
  schema: S
  table: T
  softDelete: boolean
  dialect: SqlDialect
  /** Immutable per-request values injected into reads and writes. Optional. */
  scope?: Scope | undefined
  /** Write pipeline hooks. Optional. */
  hooks?: WriteHooks | undefined
  /** Raw D1 binding, present when `dialect` is "d1". */
  d1?: D1Binding | undefined
  /** Internal: true when already inside a transaction (nested create). */
  inTransaction?: boolean | undefined
}

export type TableName<S extends OrmSchema> = Extract<keyof S, string>

export type ColumnsOf<S extends OrmSchema, T extends TableName<S>> = S[T]["columns"]

export type Row<S extends OrmSchema, T extends TableName<S>> = {
  [K in keyof ColumnsOf<S, T>]: z.output<ColumnsOf<S, T>[K]>
}

export type InferDatabase<S extends OrmSchema> = { [T in TableName<S>]: Row<S, T> }

export type ColumnKey<S extends OrmSchema, T extends TableName<S>> = Extract<
  keyof Row<S, T>,
  string
>

export type RelationsOf<S extends OrmSchema, T extends TableName<S>> = S[T] extends {
  relations: infer R
}
  ? R
  : {}

export type RelationKey<S extends OrmSchema, T extends TableName<S>> = Extract<
  keyof RelationsOf<S, T>,
  string
>

export type ChildOf<
  S extends OrmSchema,
  T extends TableName<S>,
  R extends RelationKey<S, T>
> = RelationsOf<S, T>[R] extends { table: infer C } ? Extract<C, TableName<S>> : never

// Table definition + schema assembly
// ---------------------------------------------------------------------------

/** Column the ORM injects for soft delete. Always present unless a table disables it. */
export const SOFT_DELETE_COLUMN = "deletedAt"

const softDeleteZod = z.date().nullable()

type SoftDeleteColumns<D extends TableDef> = D extends { softDelete: false }
  ? D["columns"]
  : D["columns"] & { [SOFT_DELETE_COLUMN]: typeof softDeleteZod }

type SoftDeleteDefaults<D extends TableDef> = D extends { softDelete: false }
  ? D extends { defaults: readonly (infer G)[] }
    ? readonly G[]
    : undefined
  : readonly [
      ...(D extends { defaults: readonly (infer G)[] } ? G[] : []),
      typeof SOFT_DELETE_COLUMN
    ]

/** A `TableDef` with `softDelete` normalized and `deletedAt` injected. */
type DefinedTable<D extends TableDef> = Omit<D, "columns" | "defaults" | "softDelete"> & {
  columns: SoftDeleteColumns<D>
  defaults: SoftDeleteDefaults<D>
  softDelete: boolean
}

/**
 * Defines one table. Columns are zod schemas; `softDelete` defaults to on and
 * injects a nullable `deletedAt` column (omitted from create input). Set
 * `softDelete: false` to disable. Attach relations with `relations`.
 */
export function defineTable<const D extends TableDef>(def: D): DefinedTable<D> {
  if (def.softDelete === false) {
    return { ...def, softDelete: false } as unknown as DefinedTable<D>
  }
  return {
    ...def,
    softDelete: true,
    columns: { ...def.columns, [SOFT_DELETE_COLUMN]: softDeleteZod },
    defaults: [...(def.defaults ?? []), SOFT_DELETE_COLUMN]
  } as unknown as DefinedTable<D>
}

interface RelationOpts<F extends string = string, To extends string = string> {
  from: F
  to: To
  onDelete?: ReferentialAction
  onUpdate?: ReferentialAction
}

/** Declares a to-many relation to the given table; `to` must be a column of that table. */
export function many<
  T extends TableDef,
  const F extends string,
  const To extends string
>(table: T, opts: RelationOpts<F, To>): RelationRef<T> & { type: "many"; from: F; to: To } {
  return { table, type: "many", ...opts } as RelationRef<T> & { type: "many"; from: F; to: To }
}

/** Declares a to-one relation to the given table; `to` must be a column of that table. */
export function one<
  T extends TableDef,
  const F extends string,
  const To extends string
>(table: T, opts: RelationOpts<F, To>): RelationRef<T> & { type: "one"; from: F; to: To } {
  return { table, type: "one", ...opts } as RelationRef<T> & { type: "one"; from: F; to: To }
}

/** Attaches relations to a table; pass the result into `combine`. */
export function relations<
  T extends TableDef,
  const R extends Record<string, RelationRef>
>(table: T, rels: R): { table: T; relations: R } {
  return { table, relations: rels }
}

// ---------------------------------------------------------------------------
// Validation (relations reference table objects; resolved to names by `combine`)
// ---------------------------------------------------------------------------

type CombineValue = TableDef | { table: TableDef; relations: Record<string, RelationRef> }

type SchemaKey<S> = Extract<keyof S, string>

type TableOfValue<V> = V extends { table: infer T } ? T : V
type RelsOfValue<V> = V extends { relations: infer R } ? R : {}

// The key whose table type is `T`. Unique unless two tables share an identical
// column shape, in which case the name resolves to a union.
type TableNameOf<S extends Record<string, CombineValue>, T> = {
  [K in keyof S]: [TableOfValue<S[K]>] extends [T] ? K : never
}[keyof S]

type ColOfTable<T extends { columns: z.ZodRawShape }> = Extract<keyof T["columns"], string>

type ValidateRelation<
  S extends Record<string, CombineValue>,
  T extends SchemaKey<S>,
  R
> = R extends {
  table: infer C
  type: infer Ty
  from: infer F
  to: infer To
}
  ? C extends { columns: z.ZodRawShape }
    ? F extends ColOfTable<TableOfValue<S[T]>>
      ? To extends ColOfTable<C>
        ? Ty extends RelationType
          ? R
          : R & { error: `relation type must be 'one' | 'many'` }
        : R & { error: `'${string & To}' is not a column of the referenced table` }
      : R & { error: `'${string & F}' is not a column of model '${string & T}'` }
    : R & { error: `relation must reference a defineTable result` }
  : R & { error: `relation must define table, type, from and to` }

type ValidateColumnsMeta<
  S extends Record<string, CombineValue>,
  T extends SchemaKey<S>,
  M
> = {
  [K in Extract<keyof M, string>]: K extends ColOfTable<TableOfValue<S[T]>>
    ? ColumnMeta
    : ColumnMeta & { error: `'${K}' is not a column of model '${string & T}'` }
}

// Every column named in a composite primary key or index must exist.
type ValidateColumnList<
  S extends Record<string, CombineValue>,
  T extends SchemaKey<S>,
  C extends readonly string[]
> = {
  [I in keyof C]: C[I] extends ColOfTable<TableOfValue<S[T]>>
    ? C[I]
    : C[I] & { error: `'${C[I]}' is not a column of model '${string & T}'` }
}

type ValidateIndex<
  S extends Record<string, CombineValue>,
  T extends SchemaKey<S>,
  I extends IndexDef
> = {
  columns: ValidateColumnList<S, T, Extract<I["columns"], readonly string[]>>
} & Omit<I, "columns">

type ValidateTableDef<
  S extends Record<string, CombineValue>,
  T extends SchemaKey<S>
> = {
  columnsMeta?: TableOfValue<S[T]> extends { columnsMeta: infer M }
    ? ValidateColumnsMeta<S, T, M>
    : never
  primaryKey?: TableOfValue<S[T]> extends { primaryKey: infer P extends readonly string[] }
    ? ValidateColumnList<S, T, P>
    : never
  indexes?: TableOfValue<S[T]> extends { indexes: infer I extends readonly IndexDef[] }
    ? { [K in keyof I]: ValidateIndex<S, T, I[K]> }
    : never
  checks?: TableOfValue<S[T]> extends { checks: infer C extends readonly CheckDef[] }
    ? C
    : never
  relations?: {
    [R in Extract<keyof RelsOfValue<S[T]>, string>]: ValidateRelation<S, T, RelsOfValue<S[T]>[R]>
  }
}

type ValidateSchema<S extends Record<string, CombineValue>> = {
  [T in SchemaKey<S>]: ValidateTableDef<S, T>
}

// ---------------------------------------------------------------------------
// Resolution (object references -> string table names)
// ---------------------------------------------------------------------------

type ResolveRelation<S extends Record<string, CombineValue>, R> = R extends RelationRef<infer C>
  ? Omit<R, "table"> & { table: TableNameOf<S, C> }
  : R

type ResolveModel<S extends Record<string, CombineValue>, T extends SchemaKey<S>> =
  TableOfValue<S[T]> & {
    relations: { [R in keyof RelsOfValue<S[T]>]: ResolveRelation<S, RelsOfValue<S[T]>[R]> }
  }

type ResolveSchema<S extends Record<string, CombineValue>> = {
  [T in SchemaKey<S>]: ResolveModel<S, T>
}

function splitCombine(value: CombineValue): {
  table: TableDef
  relations: Record<string, RelationRef> | undefined
} {
  if ("table" in value) return { table: value.table, relations: value.relations }
  return { table: value, relations: undefined }
}

/**
 * Assembles per-table definitions into a schema: object keys become the table
 * names, and relation references are resolved to those names. Cross-table
 * relations are type-checked here.
 */
export function combine<const S extends Record<string, CombineValue>>(
  schema: S & ValidateSchema<S>
): ResolveSchema<S> {
  const nameByTable = new Map<TableDef, string>()
  for (const [name, value] of Object.entries(schema)) {
    nameByTable.set(splitCombine(value as CombineValue).table, name)
  }
  const out: Record<string, ModelDef> = {}
  for (const [name, value] of Object.entries(schema)) {
    const { table, relations } = splitCombine(value as CombineValue)
    const resolved: Record<string, RelationDef> = {}
    if (relations) {
      for (const [relName, rel] of Object.entries(relations)) {
        resolved[relName] = { ...rel, table: nameByTable.get(rel.table)! }
      }
    }
    out[name] = { ...table, ...(relations ? { relations: resolved } : {}) }
  }
  return out as unknown as ResolveSchema<S>
}

