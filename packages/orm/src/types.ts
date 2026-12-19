import type { Compilable, Kysely } from "kysely"

/** A statement a D1 caller already prepared (`env.DB.prepare(...).bind(...)`). */
export interface PreparedStatement {
  bind(...values: unknown[]): unknown
}

/** A Kysely query to compile, or (on D1) a statement the caller already prepared. */
export type BatchItem = Compilable | PreparedStatement
import { z } from "zod"
import type {
  ChildOf,
  ColumnKey,
  ColumnsOf,
  InferDatabase,
  OrmSchema,
  RelationKey,
  RelationsOf,
  Row,
  TableName
} from "./schema"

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
  ? { contains?: string; startsWith?: string; endsWith?: string; like?: string }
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
export type CreateInput<
  S extends OrmSchema,
  T extends TableName<S>,
  Scoped extends string = never
> = Omit<InputOf<S, T>, DefaultsOf<S, T> | Scoped>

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
  R extends RelationKey<S, T>,
  Scoped extends string
> = Omit<CreateInput<S, ChildOf<S, T, R>, Scoped>, ChildForeignKey<S, T, R>>

// a child in `create`; recursive: it may itself nest children to any depth
type NestedChild<
  S extends OrmSchema,
  T extends TableName<S>,
  R extends RelationKey<S, T>,
  Scoped extends string
> = Omit<NestedCreateInput<S, ChildOf<S, T, R>, Scoped>, ChildForeignKey<S, T, R>>

/** Nested relation writes: `create` children in the same operation, any depth. */
export type NestedCreateInput<
  S extends OrmSchema,
  T extends TableName<S>,
  Scoped extends string = never
> = CreateInput<S, T, Scoped> & {
  [R in RelationKey<S, T>]?: RelationsOf<S, T>[R] extends { type: "many" }
    ? {
        create?: readonly NestedChild<S, T, R, Scoped>[]
        createMany?: { data: readonly FlatChild<S, T, R, Scoped>[] }
        connect?: readonly WhereArg<S, ChildOf<S, T, R>>[]
        disconnect?: readonly WhereArg<S, ChildOf<S, T, R>>[]
        disconnectAll?: boolean
      }
    : {
        create?: NestedChild<S, T, R, Scoped>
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

export type CreateArgs<
  S extends OrmSchema,
  T extends TableName<S>,
  Scoped extends string = never
> = {
  data: NestedCreateInput<S, T, Scoped>
  /** Per-call metadata forwarded to write hooks. */
  meta?: Record<string, unknown>
}

export type CreateManyArgs<
  S extends OrmSchema,
  T extends TableName<S>,
  Scoped extends string = never
> = {
  data: readonly CreateInput<S, T, Scoped>[]
  meta?: Record<string, unknown>
}

export type UpdateArgs<S extends OrmSchema, T extends TableName<S>> = {
  where: WhereArg<S, T>
  data: UpdateInput<S, T>
  meta?: Record<string, unknown>
}

export type DeleteArgs<S extends OrmSchema, T extends TableName<S>> = {
  where: WhereArg<S, T>
  meta?: Record<string, unknown>
}

export type CountArgs<S extends OrmSchema, T extends TableName<S>> = {
  where?: WhereArg<S, T>
  includeDeleted?: boolean
}

export type UpsertArgs<
  S extends OrmSchema,
  T extends TableName<S>,
  Scoped extends string = never
> = {
  /** Unique-constrained columns to conflict on (must be provided in `data`). */
  on: ColumnKey<S, T>[] | ColumnKey<S, T>
  data: CreateInput<S, T, Scoped>
  /** Columns to update on conflict; defaults to the whole `data`. */
  update?: UpdateInput<S, T>
  meta?: Record<string, unknown>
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

export interface Model<
  S extends OrmSchema,
  T extends TableName<S>,
  Scoped extends string = never
> {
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
  upsert(args: UpsertArgs<S, T, Scoped>): Promise<Row<S, T> | undefined>
  create(args: CreateArgs<S, T, Scoped>): Promise<Row<S, T>>
  createMany(args: CreateManyArgs<S, T, Scoped>): Promise<Array<Row<S, T>>>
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

/**
 * Immutable per-request values injected into every read and write on the orm
 * instance: each key becomes a read filter and a write stamp. Keys a table does
 * not declare are ignored.
 */
export type Scope = Record<string, unknown>

/** A Kysely query to compile, or (on D1) a statement the caller already prepared. */
export type WriteOperation =
  | "create"
  | "createMany"
  | "update"
  | "upsert"
  | "remove"
  | "restore"
  | "destroy"

export interface WriteContext {
  readonly table: string
  readonly operation: WriteOperation
  /** The caller's payload, camelCase and unserialized. */
  readonly data: unknown
  /** The where clause the caller passed, for update/remove/restore/destroy. */
  readonly where: unknown
  /** Caller-supplied per-call metadata (outbox id, batch id, ...), forwarded to hooks. */
  readonly meta: Record<string, unknown> | undefined
  readonly scope: Scope | undefined
}

/** Statements a hook contributes around the write, run in the same atomic unit. */
export interface WriteExtras {
  /** Statements that run before the main write (e.g. an audit row for a hard delete). */
  readonly before?: BatchItem | readonly BatchItem[]
  /** Statements that run after the main write (e.g. an audit row for a create or update). */
  readonly after?: BatchItem | readonly BatchItem[]
}

/**
 * Write pipeline. `beforeWrite` returns statements that join the write's atomic
 * unit, ordered around it by `WriteExtras`; a bare statement or array is treated
 * as `after`. `afterWrite` runs after the unit commits, for side effects only.
 */
export interface WriteHooks {
  beforeWrite?(
    context: WriteContext
  ):
    | WriteExtras
    | BatchItem
    | readonly BatchItem[]
    | undefined
    | void
    | Promise<WriteExtras | BatchItem | readonly BatchItem[] | undefined | void>
  afterWrite?(context: WriteContext & { readonly rows: unknown[] }): unknown | Promise<unknown>
}

/**
 * A queued `unit()` create. Nested relations are deliberately absent: unit
 * writes are deferred until `commit()`, so a parent id cannot feed its child
 * writes. Use `orm.model.create(...)` for nested creates.
 */
export type UnitCreateArgs<
  S extends OrmSchema,
  T extends TableName<S>,
  Scoped extends string = never
> = {
  data: CreateInput<S, T, Scoped>
  meta?: Record<string, unknown>
}

export type UnitWrite<
  S extends OrmSchema,
  T extends TableName<S>,
  Scoped extends string = never
> = {
  create(args: UnitCreateArgs<S, T, Scoped>): void
  createMany(args: CreateManyArgs<S, T, Scoped>): void
  upsert(args: UpsertArgs<S, T, Scoped>): void
  update(args: UpdateArgs<S, T>): void
  remove(args: DeleteArgs<S, T>): void
  restore(args: DeleteArgs<S, T>): void
  destroy(args: DeleteArgs<S, T>): void
}

/** Collects model writes and runs them all in one atomic unit on `commit()`. */
export type Unit<S extends OrmSchema, Scoped extends string = never> = {
  [T in TableName<S>]: UnitWrite<S, T, Scoped>
} & {
  /** Runs every queued write in one atomic unit; returns each write's returned rows, in queue order. */
  commit(): Promise<Array<Array<Record<string, unknown>>>>
}

export interface Orm<S extends OrmSchema, Scoped extends string = never> {
  db: Kysely<InferDatabase<S>>
  transaction: <R>(fn: (tx: OrmWithModels<S, Scoped>) => Promise<R>) => Promise<R>
  /**
   * Runs Kysely queries atomically: `D1.batch` on D1, one transaction elsewhere.
   * On D1 an already-prepared statement may be passed as is.
   */
  batch: (queries: readonly BatchItem[]) => Promise<unknown[]>
  /**
   * Collects model writes and runs them in one atomic unit on `commit()`.
   * Writes are deferred: no query runs until `commit()`, and results from one
   * write cannot feed another.
   */
  unit(): Unit<S, Scoped>
  /**
   * Returns a new orm that shares this instance's database and hooks but binds
   * a fresh scope. Scope values are read when this is called, so the same base
   * orm can serve any number of requests without leaking tenants across them.
   * Scope keys become optional on write inputs.
   */
  withScope<Scoped2 extends string>(scope: Record<Scoped2, unknown>): OrmWithModels<S, Scoped | Scoped2>
  zod: ZodOf<S>
}

export type OrmWithModels<S extends OrmSchema, Scoped extends string = never> = Orm<
  S,
  Scoped
> & {
  [T in TableName<S>]: Model<S, T, Scoped>
}

// ---------------------------------------------------------------------------
