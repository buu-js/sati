import type { Compilable, Kysely } from "kysely"
import { z } from "zod"

// ---------------------------------------------------------------------------
// Schema definition (single source of truth: zod columns + relations)
// ---------------------------------------------------------------------------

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
  columnsMeta?: Record<string, ColumnMeta>
  /** Composite primary key over multiple columns. Keys must be columns. */
  primaryKey?: readonly string[]
  /** Composite or multi-column indexes, including expression and partial indexes. */
  indexes?: readonly IndexDef[]
  /** Table-level CHECK constraints. */
  checks?: readonly CheckDef[]
  /** Columns the database fills on insert (serial PKs, defaults). Omitted from create input. */
  defaults?: readonly string[]
  /** Soft delete is on by default (injects a `deletedAt` column); set `false` to disable. */
  softDelete?: boolean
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

// ---------------------------------------------------------------------------
// Where filters (Prisma-like)
// ---------------------------------------------------------------------------

export type FilterOps<V> = {
  equals?: V
  in?: readonly V[]
  notIn?: readonly V[]
  not?: V | FilterOps<V>
  gt?: V
  gte?: V
  lt?: V
  lte?: V
} & (V extends string
  ? { contains?: string; startsWith?: string; endsWith?: string }
  : {}) &
  (V extends readonly (infer E)[]
    ? { has?: E; hasEvery?: readonly E[]; hasSome?: readonly E[] }
    : {})

export type RelationFilter<
  S extends OrmSchema,
  T extends TableName<S>,
  R extends RelationKey<S, T>
> = {
  some?: WhereArg<S, ChildOf<S, T, R>>
  every?: WhereArg<S, ChildOf<S, T, R>>
  none?: WhereArg<S, ChildOf<S, T, R>>
}

export type WhereArg<S extends OrmSchema, T extends TableName<S>> = {
  [K in ColumnKey<S, T>]?: Row<S, T>[K] | FilterOps<Row<S, T>[K]>
} & {
  [R in RelationKey<S, T>]?: RelationFilter<S, T, R>
} & {
  AND?: WhereArg<S, T>[] | WhereArg<S, T>
  OR?: WhereArg<S, T>[] | WhereArg<S, T>
  NOT?: WhereArg<S, T>[] | WhereArg<S, T>
}

export type OrderByEntry<S extends OrmSchema, T extends TableName<S>> = {
  [K in ColumnKey<S, T>]?: "asc" | "desc"
}

/** A single sort object or an array of them (later entries break ties). */
export type OrderByArg<S extends OrmSchema, T extends TableName<S>> =
  | OrderByEntry<S, T>
  | ReadonlyArray<OrderByEntry<S, T>>

export type DistinctArg<S extends OrmSchema, T extends TableName<S>> =
  | ColumnKey<S, T>[]
  | ColumnKey<S, T>

/** Keyset pagination cursor; the field must also appear in `orderBy`. */
export type CursorArg<S extends OrmSchema, T extends TableName<S>> = {
  [K in ColumnKey<S, T>]?: Row<S, T>[K]
}

// ---------------------------------------------------------------------------
// Write input types
// ---------------------------------------------------------------------------

export type InputOf<S extends OrmSchema, T extends TableName<S>> = {
  [K in ColumnKey<S, T>]: z.input<ColumnsOf<S, T>[K]>
}

export type DefaultsOf<S extends OrmSchema, T extends TableName<S>> = S[T] extends {
  defaults: readonly (infer D)[]
}
  ? Extract<D, ColumnKey<S, T>>
  : never

/** Columns the caller provides on insert: everything except database defaults. */
export type CreateInput<S extends OrmSchema, T extends TableName<S>> = Omit<
  InputOf<S, T>,
  DefaultsOf<S, T>
>

// the child foreign key is filled from the parent; omit it from child input.
type ChildForeignKey<
  S extends OrmSchema,
  T extends TableName<S>,
  R extends RelationKey<S, T>
> = RelationsOf<S, T>[R] extends { to: infer To } ? Extract<To, string> : never

// a flat child in `createMany` (no nested relations), FK omitted
type FlatChild<
  S extends OrmSchema,
  T extends TableName<S>,
  R extends RelationKey<S, T>
> = Omit<CreateInput<S, ChildOf<S, T, R>>, ChildForeignKey<S, T, R>>

// a child in `create`; recursive: it may itself nest children to any depth
type NestedChild<
  S extends OrmSchema,
  T extends TableName<S>,
  R extends RelationKey<S, T>
> = Omit<NestedCreateInput<S, ChildOf<S, T, R>>, ChildForeignKey<S, T, R>>

/** Nested relation writes: `create` children in the same operation, any depth. */
export type NestedCreateInput<
  S extends OrmSchema,
  T extends TableName<S>
> = CreateInput<S, T> & {
  [R in RelationKey<S, T>]?: RelationsOf<S, T>[R] extends { type: "many" }
    ? {
        create?: readonly NestedChild<S, T, R>[]
        createMany?: { data: readonly FlatChild<S, T, R>[] }
        connect?: readonly WhereArg<S, ChildOf<S, T, R>>[]
        disconnect?: readonly WhereArg<S, ChildOf<S, T, R>>[]
        disconnectAll?: boolean
      }
    : {
        create?: NestedChild<S, T, R>
        connect?: WhereArg<S, ChildOf<S, T, R>>
        disconnect?: boolean
      }
}

export type AtomicOps<V> = {
  increment?: V
  decrement?: V
  multiply?: V
  divide?: V
}

export type UpdateField<V> = V | AtomicOps<V>

/** Partial column set for update: plain values or atomic operators. */
export type UpdateInput<S extends OrmSchema, T extends TableName<S>> = {
  [K in ColumnKey<S, T>]?: UpdateField<InputOf<S, T>[K]>
}

export type CreateArgs<S extends OrmSchema, T extends TableName<S>> = {
  data: NestedCreateInput<S, T>
}

export type CreateManyArgs<S extends OrmSchema, T extends TableName<S>> = {
  data: readonly CreateInput<S, T>[]
}

export type UpdateArgs<S extends OrmSchema, T extends TableName<S>> = {
  where: WhereArg<S, T>
  data: UpdateInput<S, T>
}

export type DeleteArgs<S extends OrmSchema, T extends TableName<S>> = {
  where: WhereArg<S, T>
}

export type CountArgs<S extends OrmSchema, T extends TableName<S>> = {
  where?: WhereArg<S, T>
  includeDeleted?: boolean
}

export type UpsertArgs<S extends OrmSchema, T extends TableName<S>> = {
  /** Unique-constrained columns to conflict on (must be provided in `data`). */
  on: ColumnKey<S, T>[] | ColumnKey<S, T>
  data: CreateInput<S, T>
  /** Columns to update on conflict; defaults to the whole `data`. */
  update?: UpdateInput<S, T>
}

// ---------------------------------------------------------------------------
// Aggregates (aggregate + groupBy)
// ---------------------------------------------------------------------------

export type AggregateColumnSpec<S extends OrmSchema, T extends TableName<S>> = {
  [K in ColumnKey<S, T>]?: true
}

export type AggregateArgs<S extends OrmSchema, T extends TableName<S>> = {
  where?: WhereArg<S, T>
  _count?: { _all?: true } & AggregateColumnSpec<S, T>
  _sum?: AggregateColumnSpec<S, T>
  _avg?: AggregateColumnSpec<S, T>
  _min?: AggregateColumnSpec<S, T>
  _max?: AggregateColumnSpec<S, T>
  /** Include soft-deleted rows; ignored when no softDelete column is configured. */
  includeDeleted?: boolean
}

type AggColumns<S extends OrmSchema, T extends TableName<S>, Spec> = Extract<
  keyof Spec,
  ColumnKey<S, T>
>

type CountAggResult<S extends OrmSchema, T extends TableName<S>, Spec> = {
  [C in AggColumns<S, T, Spec>]: number
} & (Spec extends { _all: true } ? { _all: number } : {})

type NumAggResult<S extends OrmSchema, T extends TableName<S>, Spec> = {
  [C in AggColumns<S, T, Spec>]: number | null
}

type MinMaxAggResult<S extends OrmSchema, T extends TableName<S>, Spec> = {
  [C in AggColumns<S, T, Spec>]: Row<S, T>[C] | null
}

export type AggregateResult<
  S extends OrmSchema,
  T extends TableName<S>,
  A extends AggregateArgs<S, T>
> = (A extends { _count: infer C } ? { _count: CountAggResult<S, T, C> } : {}) &
  (A extends { _sum: infer C } ? { _sum: NumAggResult<S, T, C> } : {}) &
  (A extends { _avg: infer C } ? { _avg: NumAggResult<S, T, C> } : {}) &
  (A extends { _min: infer C } ? { _min: MinMaxAggResult<S, T, C> } : {}) &
  (A extends { _max: infer C } ? { _max: MinMaxAggResult<S, T, C> } : {})

export type GroupByArgs<S extends OrmSchema, T extends TableName<S>> = AggregateArgs<
  S,
  T
> & {
  by: ColumnKey<S, T>[] | ColumnKey<S, T>
  orderBy?: OrderByArg<S, T>
}

export type GroupByResult<
  S extends OrmSchema,
  T extends TableName<S>,
  A extends GroupByArgs<S, T>
> = Array<
  {
    [C in Extract<
      A["by"] extends readonly (infer C)[] ? C : A["by"],
      ColumnKey<S, T>
    >]: Row<S, T>[C]
  } & AggregateResult<S, T, A>
>

// ---------------------------------------------------------------------------
// select / include args
// ---------------------------------------------------------------------------

type RelationFilters<S extends OrmSchema, T extends TableName<S>> = {
  where?: WhereArg<S, T>
  orderBy?: OrderByArg<S, T>
}

export type RelationArg<S extends OrmSchema, T extends TableName<S>> =
  | true
  | RelationFilters<S, T>
  | ({ select: SelectArg<S, T> } & RelationFilters<S, T>)
  | ({ include: IncludeArg<S, T> } & RelationFilters<S, T>)
  | ({ select: SelectArg<S, T>; include: IncludeArg<S, T> } & RelationFilters<S, T>)

export type SelectArg<S extends OrmSchema, T extends TableName<S>> = {
  [K in ColumnKey<S, T>]?: true
} & {
  [R in RelationKey<S, T>]?: RelationArg<S, ChildOf<S, T, R>>
}

export type IncludeArg<S extends OrmSchema, T extends TableName<S>> = {
  [R in RelationKey<S, T>]?: RelationArg<S, ChildOf<S, T, R>>
}

// ---------------------------------------------------------------------------
// Result types
// ---------------------------------------------------------------------------

export type SelectedColumns<S extends OrmSchema, T extends TableName<S>, Sel> = {
  [K in ColumnKey<S, T>]: K extends keyof Sel
    ? Sel[K] extends true
      ? K
      : never
    : never
}[ColumnKey<S, T>]

export type PickColumns<S extends OrmSchema, T extends TableName<S>, Sel> = [
  Sel
] extends [undefined]
  ? Row<S, T>
  : [keyof Sel] extends [never]
    ? Row<S, T>
    : Pick<Row<S, T>, Extract<SelectedColumns<S, T, Sel>, keyof Row<S, T>>>

export type ChildResult<
  S extends OrmSchema,
  T extends TableName<S>,
  Arg
> = Arg extends true
  ? Row<S, T>
  : RowResult<
      S,
      T,
      Arg extends { select: infer CS } ? CS : undefined,
      Arg extends { include: infer CI } ? CI : undefined
    >

export type RelResult<
  S extends OrmSchema,
  T extends TableName<S>,
  R extends RelationKey<S, T>,
  Arg
> = RelationsOf<S, T>[R] extends { type: "many" }
  ? Array<ChildResult<S, ChildOf<S, T, R>, Arg>>
  : ChildResult<S, ChildOf<S, T, R>, Arg> | null

export type RelationResultsFromSelect<
  S extends OrmSchema,
  T extends TableName<S>,
  Sel
> = [Sel] extends [undefined]
  ? {}
  : { [R in Extract<RelationKey<S, T>, keyof Sel>]: RelResult<S, T, R, Sel[R]> }

export type RelationResultsFromInclude<
  S extends OrmSchema,
  T extends TableName<S>,
  Inc
> = [Inc] extends [undefined]
  ? {}
  : { [R in Extract<RelationKey<S, T>, keyof Inc>]: RelResult<S, T, R, Inc[R]> }

export type RowResult<
  S extends OrmSchema,
  T extends TableName<S>,
  Sel,
  Inc
> = PickColumns<S, T, Sel> &
  RelationResultsFromSelect<S, T, Sel> &
  RelationResultsFromInclude<S, T, Inc>

// ---------------------------------------------------------------------------
// Query args + results
// ---------------------------------------------------------------------------

export type FindManyArgs<S extends OrmSchema, T extends TableName<S>> = {
  select?: SelectArg<S, T>
  where?: WhereArg<S, T>
  include?: IncludeArg<S, T>
  orderBy?: OrderByArg<S, T>
  distinct?: DistinctArg<S, T>
  cursor?: CursorArg<S, T>
  /** Include soft-deleted rows; ignored when no softDelete column is configured. */
  includeDeleted?: boolean
  limit?: number
  offset?: number
}

// distinct acts as an implicit select of the distinct columns
type SelectOf<
  S extends OrmSchema,
  T extends TableName<S>,
  Args
> = "select" extends keyof Args
  ? Args["select"]
  : "distinct" extends keyof Args
    ? {
        [K in Extract<
          Args["distinct"] extends readonly (infer C)[] ? C : Args["distinct"],
          ColumnKey<S, T>
        >]: true
      }
    : undefined

export type FindManyResult<
  S extends OrmSchema,
  T extends TableName<S>,
  Args extends FindManyArgs<S, T>
> = Array<
  RowResult<
    S,
    T,
    SelectOf<S, T, Args>,
    "include" extends keyof Args ? Args["include"] : undefined
  >
>

export type FindOneResult<
  S extends OrmSchema,
  T extends TableName<S>,
  Args extends FindManyArgs<S, T>
> = RowResult<
  S,
  T,
  SelectOf<S, T, Args>,
  "include" extends keyof Args ? Args["include"] : undefined
> | null

export interface Model<S extends OrmSchema, T extends TableName<S>> {
  findMany(): Promise<Array<Row<S, T>>>
  findMany<Args extends FindManyArgs<S, T>>(
    args: Args
  ): Promise<FindManyResult<S, T, Args>>
  findOne(): Promise<Row<S, T> | null>
  findOne<Args extends FindManyArgs<S, T>>(
    args: Args
  ): Promise<FindOneResult<S, T, Args>>
  count(args?: CountArgs<S, T>): Promise<number>
  aggregate<A extends AggregateArgs<S, T>>(args: A): Promise<AggregateResult<S, T, A>>
  groupBy<A extends GroupByArgs<S, T>>(args: A): Promise<GroupByResult<S, T, A>>
  upsert(args: UpsertArgs<S, T>): Promise<Row<S, T>>
  create(args: CreateArgs<S, T>): Promise<Row<S, T>>
  createMany(args: CreateManyArgs<S, T>): Promise<Array<Row<S, T>>>
  update(args: UpdateArgs<S, T>): Promise<Array<Row<S, T>>>
  /** Soft delete: marks rows with the schema's softDelete flag. Requires `softDelete` config. */
  remove(args: DeleteArgs<S, T>): Promise<Array<Row<S, T>>>
  /** Undoes a soft delete by clearing the flag. Requires `softDelete` config. */
  restore(args: DeleteArgs<S, T>): Promise<Array<Row<S, T>>>
  /** Hard delete: removes rows permanently, regardless of softDelete. */
  destroy(args: DeleteArgs<S, T>): Promise<Array<Row<S, T>>>
}

// Recursive output shape of a zod model: scalar columns plus loaded relations.
// Kept as an explicit type so `z.output` returns it directly instead of
// recursing through zod's conditional output computation (which collapses
// relation fields to `{}` on cyclic schemas).
type ZodOutput<S extends OrmSchema, T extends TableName<S>> = Row<S, T> & {
  [R in RelationKey<S, T>]?: RelationsOf<S, T>[R] extends {
    table: infer C extends TableName<S>
    type: infer Ty
  }
    ? Ty extends "many"
      ? Array<ZodOutput<S, C>>
      : ZodOutput<S, C> | null
    : never
}

export type ZodOf<S extends OrmSchema> = {
  [T in TableName<S>]: z.ZodType<ZodOutput<S, T>>
}

/** Structural view of a Cloudflare D1 binding, so `batch` needs no workers-types dependency. */
export interface D1Binding {
  prepare(sql: string): { bind(...parameters: unknown[]): unknown }
  batch(statements: readonly unknown[]): Promise<unknown[]>
}

export interface Orm<S extends OrmSchema> {
  db: Kysely<InferDatabase<S>>
  transaction: <R>(fn: (tx: OrmWithModels<S>) => Promise<R>) => Promise<R>
  /** Runs Kysely queries atomically: `D1.batch` on D1, one transaction elsewhere. */
  batch: (queries: readonly Compilable[]) => Promise<unknown[]>
  zod: ZodOf<S>
}

export type OrmWithModels<S extends OrmSchema> = Orm<S> & {
  [T in TableName<S>]: Model<S, T>
}

// ---------------------------------------------------------------------------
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

