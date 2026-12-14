import { sql } from "kysely"
import type { CompiledQuery, Compilable } from "kysely"
import { runAggregate, runGroupBy } from "./aggregate"
import { toSnakeCase, serializeRow, serializeValueForColumn, deserializeRowFull, isSqliteLike } from "../../column"
import { SOFT_DELETE_COLUMN } from "../../schema"
import { loadRows } from "./include"
import { applyWhere, scopeOf, scopePredicate } from "./where"
import { mapUniqueError } from "../../errors"
import type { ModelCtx, OrmSchema, TableName } from "../../schema"
import type {
  AggregateArgs,
  AggregateResult,
  BatchItem,
  CountArgs,
  CreateArgs,
  CreateManyArgs,
  DeleteArgs,
  FindManyArgs,
  GroupByArgs,
  GroupByResult,
  Model,
  UpdateArgs,
  UpsertArgs,
  WriteContext,
  WriteExtras
} from "../../types"

function isCompilable(item: BatchItem): item is Compilable {
  return (
    typeof item === "object" &&
    item !== null &&
    "compile" in item &&
    typeof item.compile === "function"
  )
}

/** D1 batch returns engine-shaped results; this reads the rows field safely. */
function rowsOf(result: unknown): unknown[] {
  if (typeof result !== "object" || result === null || !("results" in result)) return []
  const rows = result.results
  return Array.isArray(rows) ? rows : []
}

/** Returns each statement's returned rows, in order, from one atomic unit. */
async function runUnit(
  ctx: ModelCtx,
  statements: readonly BatchItem[]
): Promise<unknown[][]> {
  const compiled = statements.map((s) => (isCompilable(s) ? s.compile() : undefined))
  try {
    if (ctx.dialect === "d1") {
      const d1 = ctx.d1
      if (!d1) {
        throw new Error(
          "orm write on D1 needs the raw binding: createOrm(db, schema, { dialect: \"d1\", d1: env.DB })"
        )
      }
      const prepared = statements.map((s, i) => {
        const c = compiled[i]
        return c ? d1.prepare(c.sql).bind(...c.parameters) : s
      })
      const results = await d1.batch(prepared)
      return results.map(rowsOf)
    }
    // Already inside a transaction (nested create): run sequentially, still atomic.
    if (ctx.inTransaction) {
      const out: unknown[][] = []
      for (const c of compiled) {
        if (!c) throw new Error("orm write outside D1 only accepts Kysely queries")
        out.push((await ctx.db.executeQuery(c)).rows as unknown[])
      }
      return out
    }
    const mustCompile: CompiledQuery[] = []
    for (const c of compiled) {
      if (!c) throw new Error("orm write outside D1 only accepts Kysely queries")
      mustCompile.push(c)
    }
    return ctx.db.transaction().execute(async (trx) => {
      const out: unknown[][] = []
      for (const c of mustCompile) {
        out.push((await trx.executeQuery(c)).rows as unknown[])
      }
      return out
    })
  } catch (err) {
    throw mapUniqueError(err)
  }
}

interface Extras {
  before: BatchItem[]
  after: BatchItem[]
}

function toItems(value: BatchItem | readonly BatchItem[] | undefined): BatchItem[] {
  if (!value) return []
  return Array.isArray(value) ? [...value] : [value as BatchItem]
}

/** An object with `before`/`after` keys is extras; a query builder is a plain statement. */
function isExtras(value: unknown): value is WriteExtras {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    ("before" in value || "after" in value) &&
    !("compile" in value) &&
    !("bind" in value) &&
    !("execute" in value)
  )
}

async function collectOnWrite(ctx: ModelCtx, context: WriteContext): Promise<Extras> {
  const hook = ctx.hooks?.beforeWrite
  if (!hook) return { before: [], after: [] }
  const out = await hook(context)
  if (!out) return { before: [], after: [] }
  if (isExtras(out)) return { before: toItems(out.before), after: toItems(out.after) }
  return { before: [], after: toItems(out as BatchItem | readonly BatchItem[]) }
}

async function finishWrite(
  ctx: ModelCtx,
  operation: WriteContext["operation"],
  data: unknown,
  main: BatchItem,
  where?: unknown,
  meta?: Record<string, unknown>
): Promise<Record<string, unknown>[]> {
  const context: WriteContext = { table: ctx.table, operation, data, where, meta, scope: ctx.scope }
  const { before, after } = await collectOnWrite(ctx, context)
  const statements = [...before, main, ...after]
  // A single write with nothing to join is already atomic on every engine;
  // run it straight through Kysely so no D1 binding is required.
  const mainRows =
    statements.length === 1
      ? await executeRows(main)
      : ((await runUnit(ctx, statements))[before.length] ?? [])
  if (ctx.hooks?.afterWrite) {
    await ctx.hooks.afterWrite({ ...context, rows: mainRows })
  }
  return mainRows.map((row) =>
    deserializeRowFull(
      ctx.schema[ctx.table].columns as Record<string, unknown>,
      ctx.dialect,
      row as Record<string, unknown>
    )
  )
}

interface ExecutableWrite extends Compilable {
  execute(): Promise<unknown[]>
}

function isExecutable(item: BatchItem): item is ExecutableWrite {
  return (
    isCompilable(item) &&
    "execute" in item &&
    typeof (item as { execute?: unknown }).execute === "function"
  )
}

/** Runs one compilable statement and returns the rows it returned. */
async function executeRows(statement: BatchItem): Promise<unknown[]> {
  if (!isExecutable(statement)) {
    throw new Error("orm write outside D1 only accepts Kysely queries")
  }
  try {
    const rows = await statement.execute()
    return Array.isArray(rows) ? rows : []
  } catch (err) {
    throw mapUniqueError(err)
  }
}

/** Overlays the scope onto scalar values, so tenant columns are always stamped. */
function scopedScalars(ctx: ModelCtx, scalars: Record<string, unknown>): Record<string, unknown> {
  const scope = scopeOf(ctx)
  return scope ? { ...scalars, ...scope } : scalars
}

/** Inserts one row through the write pipeline; returns its deserialized row. */
async function insertRow(
  ctx: ModelCtx,
  scalars: Record<string, unknown>,
  meta?: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const cols = ctx.schema[ctx.table].columns as Record<string, unknown>
  const builder = ctx.db
    .insertInto(ctx.table)
    .values(serializeRow(cols, ctx.dialect, scopedScalars(ctx, scalars)) as never)
    .returningAll()
  const [row] = await finishWrite(ctx, "create", scalars, builder, undefined, meta)
  return row
}

/** Inserts several rows through the write pipeline (nested `createMany`). */
async function insertRows(
  ctx: ModelCtx,
  rows: Record<string, unknown>[],
  meta?: Record<string, unknown>
): Promise<Record<string, unknown>[]> {
  if (rows.length === 0) return []
  const cols = ctx.schema[ctx.table].columns as Record<string, unknown>
  const builder = ctx.db
    .insertInto(ctx.table)
    .values(rows.map((r) => serializeRow(cols, ctx.dialect, scopedScalars(ctx, r))) as never)
    .returningAll()
  return finishWrite(ctx, "createMany", rows, builder, undefined, meta)
}

const ATOMIC_KEYS = ["increment", "decrement", "multiply", "divide"] as const

// The relation names that appear as keys in a write payload (nested create).
function relationKeysIn(
  data: unknown,
  relations: Record<string, unknown> | undefined
): Set<string> {
  if (!relations || !data || typeof data !== "object") return new Set()
  const out = new Set<string>()
  for (const k of Object.keys(data)) {
    if (relations[k] !== undefined) out.add(k)
  }
  return out
}

function isAtomicOps(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0 &&
    Object.keys(value).every((k) => (ATOMIC_KEYS as readonly string[]).includes(k))
  )
}

// Atomic arithmetic via bound params (injection-safe for any value type).
function atomicExpr(column: string, ops: Record<string, unknown>): any {
  let expr: any = sql.ref(toSnakeCase(column))
  if (ops.increment !== undefined) expr = sql`${expr} + ${ops.increment}`
  if (ops.decrement !== undefined) expr = sql`${expr} - ${ops.decrement}`
  if (ops.multiply !== undefined) expr = sql`${expr} * ${ops.multiply}`
  if (ops.divide !== undefined) expr = sql`${expr} / ${ops.divide}`
  return expr
}

// Translates update data with atomic operators into a Kysely set object.
function buildUpdateSet(ctx: ModelCtx, data: Record<string, unknown>): any {
  const set: Record<string, unknown> = {}
  for (const [column, value] of Object.entries(data)) {
    set[toSnakeCase(column)] = isAtomicOps(value)
      ? atomicExpr(column, value)
      : isSqliteLike(ctx.dialect)
        ? serializeValueForColumn(ctx.schema[ctx.table]?.columns?.[column], value)
        : value
  }
  return set
}

// Inserts one row and recurses into nested relation children. `parentKey` is
// filled onto each child's `to` column before insertion.
async function insertNested(
  ctx: ModelCtx,
  data: Record<string, any>,
  parentKey?: Record<string, unknown>,
  meta?: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const { db, schema, table } = ctx
  const relations = schema[table]?.relations
  const nested = relationKeysIn(data, relations)
  const scalars: Record<string, unknown> = { ...parentKey }
  for (const [k, v] of Object.entries(data)) {
    if (!nested.has(k)) scalars[k] = v
  }

  // Through the pipeline so scope is stamped and hooks fire for nested rows too.
  const row = await insertRow(ctx, scalars, meta)

  for (const relName of nested) {
    const rel = relations![relName]
    const arg = data[relName]
    const fk = { [toSnakeCase(rel.to)]: row[rel.from] }
    const childCtx = { ...ctx, table: rel.table }

    if (arg.create !== undefined) {
      const children = (Array.isArray(arg.create) ? arg.create : [arg.create]) as any[]
      for (const child of children) {
        await insertNested(childCtx, child, fk, meta)
      }
    }

    if (arg.createMany?.data !== undefined) {
      const rows = (arg.createMany.data as any[]).map((c) => ({ ...c, ...fk }))
      await insertRows(childCtx, rows, meta)
    }

    if (arg.connect !== undefined) {
      const connects = (
        Array.isArray(arg.connect) ? arg.connect : [arg.connect]
      ) as any[]
      for (const where of connects) {
        let qb: any = db.updateTable(rel.table).set(fk as never)
        qb = applyWhere(qb, where as never, childCtx)
        await qb.execute()
      }
    }

    const physicalTo = toSnakeCase(rel.to)
    if (arg.disconnectAll === true) {
      await db
        .updateTable(rel.table)
        .set({ [physicalTo]: null } as never)
        .where(physicalTo, "=", row[rel.from])
        .execute()
    } else if (arg.disconnect !== undefined) {
      if (typeof arg.disconnect === "boolean") {
        // to-one: clear the single connected child
        await db
          .updateTable(rel.table)
          .set({ [physicalTo]: null } as never)
          .where(physicalTo, "=", row[rel.from])
          .execute()
      } else {
        const disconnects = (
          Array.isArray(arg.disconnect) ? arg.disconnect : [arg.disconnect]
        ) as any[]
        for (const where of disconnects) {
          let qb: any = db.updateTable(rel.table).set({ [physicalTo]: null } as never)
          qb = applyWhere(qb, where as never, childCtx)
          await qb.execute()
        }
      }
    }
  }
  return row
}

export function createModel<const S extends OrmSchema, T extends TableName<S>>(
  ctx: ModelCtx<S, T>
): Model<S, T> {
  const { db, schema, table, softDelete } = ctx
  const filterActive = (qb: any) =>
    softDelete ? qb.where(toSnakeCase(SOFT_DELETE_COLUMN), "is", null) : qb
  const columns = schema[table].columns as Record<string, unknown>
  // Scope stamps the tenant columns; scope wins over whatever the caller passed.
  const scopedValues = (data: Record<string, unknown>): Record<string, unknown> => {
    const scope = scopeOf(ctx)
    return scope ? { ...data, ...scope } : data
  }
  const writeInput = (data: Record<string, unknown>) =>
    serializeRow(columns, ctx.dialect, scopedValues(data))

  return {
    findMany: async (args?: FindManyArgs<S, T>) => {
      return (await loadRows(ctx, (args ?? {}) as never)) as never
    },
    findOne: async (args?: FindManyArgs<S, T>) => {
      const rows = await loadRows(ctx, { ...(args ?? {}), limit: 1 } as never)
      return (rows[0] ?? null) as never
    },
    count: async (args?: CountArgs<S, T>) => {
      let qb: any = db.selectFrom(table)
      qb = qb.select(db.fn.countAll().as("count"))
      qb = applyWhere(qb, (args?.where ?? {}) as never, ctx)
      if (!args?.includeDeleted) qb = filterActive(qb)
      const rows = await qb.execute()
      return Number(rows[0]?.count ?? 0)
    },
    aggregate: async (args: AggregateArgs<S, T>) => {
      return (await runAggregate(ctx, args as never)) as AggregateResult<
        S,
        T,
        never
      > as never
    },
    groupBy: async (args: GroupByArgs<S, T>) => {
      return (await runGroupBy(ctx, args as never)) as GroupByResult<
        S,
        T,
        never
      > as never
    },
    create: async ({ data, meta }: CreateArgs<S, T>) => {
      const nested = relationKeysIn(data, schema[table]?.relations)
      if (nested.size === 0) {
        const builder = db
          .insertInto(table)
          .values(writeInput(data as Record<string, unknown>) as never)
          .returningAll()
        const [row] = await finishWrite(ctx, "create", data, builder, undefined, meta)
        return row as never
      }

      // D1 has no interactive transactions; nested writes run without one.
      if (ctx.dialect === "d1") {
        return (await insertNested(ctx, data as Record<string, any>, undefined, meta)) as never
      }

      return (await db.transaction().execute(async (trx) => {
        return insertNested(
          { ...ctx, db: trx, inTransaction: true },
          data as Record<string, any>,
          undefined,
          meta
        )
      })) as never
    },
    createMany: async ({ data, meta }: CreateManyArgs<S, T>) => {
      const builder = db
        .insertInto(table)
        .values(data.map((d) => writeInput(d as Record<string, unknown>)) as never)
        .returningAll()
      return (await finishWrite(ctx, "createMany", data, builder, undefined, meta)) as never
    },
    update: async ({ where, data, meta }: UpdateArgs<S, T>) => {
      let qb: any = db.updateTable(table).set(buildUpdateSet(ctx, data as Record<string, unknown>))
      qb = applyWhere(qb, where as never, ctx)
      qb = filterActive(qb)
      const rows = await finishWrite(ctx, "update", data, qb.returningAll(), where, meta)
      return rows as never
    },
    upsert: async ({ on, data, update, meta }: UpsertArgs<S, T>) => {
      const onCols = (Array.isArray(on) ? on : [on]).map(toSnakeCase) as string[]
      const updateSet = update
        ? buildUpdateSet(ctx, update as Record<string, unknown>)
        : buildUpdateSet(ctx, data as Record<string, unknown>)
      const scope = scopeOf(ctx)
      const builder = db
        .insertInto(table)
        .values(writeInput(data as Record<string, unknown>) as never)
        .onConflict((oc: any) => {
          const apply = oc.columns(onCols).doUpdateSet(updateSet)
          return scope ? apply.where((eb: any) => scopePredicate(eb, ctx)) : apply
        })
        .returningAll()
      const [row] = await finishWrite(ctx, "upsert", data, builder, undefined, meta)
      return row as never
    },
    remove: async ({ where, meta }: DeleteArgs<S, T>) => {
      if (!softDelete) {
        throw new Error(
          `remove() requires soft delete: defineTable({ ..., softDelete: false }) disabled it`
        )
      }
      let qb: any = db.updateTable(table).set({
        [toSnakeCase(SOFT_DELETE_COLUMN)]: isSqliteLike(ctx.dialect)
          ? serializeValueForColumn(schema[table].columns[SOFT_DELETE_COLUMN], new Date())
          : new Date()
      } as never)
      qb = applyWhere(qb, where as never, ctx)
      qb = qb.where(toSnakeCase(SOFT_DELETE_COLUMN), "is", null)
      const rows = await finishWrite(ctx, "remove", where, qb.returningAll(), where, meta)
      return rows as never
    },
    restore: async ({ where, meta }: DeleteArgs<S, T>) => {
      if (!softDelete) {
        throw new Error(
          `restore() requires soft delete: defineTable({ ..., softDelete: false }) disabled it`
        )
      }
      let qb: any = db.updateTable(table).set({ [toSnakeCase(SOFT_DELETE_COLUMN)]: null } as never)
      qb = applyWhere(qb, where as never, ctx)
      qb = qb.where(toSnakeCase(SOFT_DELETE_COLUMN), "is not", null)
      const rows = await finishWrite(ctx, "restore", where, qb.returningAll(), where, meta)
      return rows as never
    },
    destroy: async ({ where, meta }: DeleteArgs<S, T>) => {
      let qb: any = db.deleteFrom(table)
      qb = applyWhere(qb, where as never, ctx)
      const rows = await finishWrite(ctx, "destroy", where, qb.returningAll(), where, meta)
      return rows as never
    }
  } as Model<S, T>
}
