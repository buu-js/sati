import type { Kysely } from "kysely"
import type { z } from "zod"

// ---------------------------------------------------------------------------
// Schema definition (single source of truth: zod columns + relations)
// ---------------------------------------------------------------------------

export type RelationType = "one" | "many"

export interface RelationDef {
  table: string
  type: RelationType
  from: string
  to: string
}

export interface ModelDef {
  columns: z.ZodRawShape
  relations?: Record<string, RelationDef>
  /** Columns the database fills on insert (serial PKs, defaults). Omitted from create input. */
  defaults?: readonly string[]
}

export type OrmSchema = Record<string, ModelDef>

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

export interface Orm<S extends OrmSchema> {
  db: Kysely<InferDatabase<S>>
  transaction: <R>(fn: (tx: OrmWithModels<S>) => Promise<R>) => Promise<R>
  zod: ZodOf<S>
}

export type OrmWithModels<S extends OrmSchema> = Orm<S> & {
  [T in TableName<S>]: Model<S, T>
}

// ---------------------------------------------------------------------------
// Schema validation helper
// ---------------------------------------------------------------------------

type ValidateRelation<S extends OrmSchema, T extends TableName<S>, R> = R extends {
  table: infer C
  type: infer Ty
  from: infer F
  to: infer To
}
  ? C extends TableName<S>
    ? F extends ColumnKey<S, T>
      ? To extends ColumnKey<S, C>
        ? Ty extends RelationType
          ? R
          : R & { error: `relation type must be 'one' | 'many'` }
        : R & { error: `'${string & To}' is not a column of model '${string & C}'` }
      : R & { error: `'${string & F}' is not a column of model '${string & T}'` }
    : R & { error: `'${string & C}' is not a model in the schema` }
  : R & { error: `relation must define table, type, from and to` }

type ValidateSchema<S extends OrmSchema> = {
  [T in TableName<S>]: S[T] extends { relations: infer Rels }
    ? {
        columns: ColumnsOf<S, T>
        relations: {
          [R in Extract<keyof Rels, string>]: ValidateRelation<S, T, Rels[R]>
        }
      }
    : { columns: ColumnsOf<S, T> }
}

export interface SchemaConfig {
  /**
   * Column name used as the soft-delete marker. When set, reads filter out
   * soft-deleted rows, `remove` sets this column, `restore` clears it.
   * The column must be a nullable timestamp (`Date | null` or `string | null`).
   */
  softDelete?: string
}

const softDeleteRegistry = new WeakMap<object, string>()

export function getSoftDelete(schema: object): string | undefined {
  return softDeleteRegistry.get(schema)
}

export function defineSchema<const S extends OrmSchema>(
  schema: S & ValidateSchema<S>,
  config?: SchemaConfig
): S {
  if (config?.softDelete) softDeleteRegistry.set(schema, config.softDelete)
  return schema
}
