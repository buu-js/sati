import { sql } from "kysely"
import { runAggregate, runGroupBy } from "./aggregate"
import { toSnakeCase, serializeRow, serializeValueForColumn, deserializeRowFull, isSqliteLike } from "../../column"
import { SOFT_DELETE_COLUMN } from "../../schema"
import { loadRows } from "./include"
import { applyWhere } from "./where"
import type { ModelCtx, OrmSchema, TableName } from "../../schema"
import type {
  AggregateArgs,
  AggregateResult,
  CountArgs,
  CreateArgs,
  CreateManyArgs,
  DeleteArgs,
  FindManyArgs,
  GroupByArgs,
  GroupByResult,
  Model,
  UpdateArgs,
  UpsertArgs
} from "../../types"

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
  parentKey?: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const { db, schema, table } = ctx
  const relations = schema[table]?.relations
  const nested = relationKeysIn(data, relations)
  const scalars: Record<string, unknown> = { ...parentKey }
  for (const [k, v] of Object.entries(data)) {
    if (!nested.has(k)) scalars[k] = v
  }

  const inserted = await db
    .insertInto(table)
    .values(serializeRow(schema[table].columns as Record<string, unknown>, ctx.dialect, scalars) as never)
    .returningAll()
    .execute()
  const row = deserializeRowFull(schema[table].columns as Record<string, unknown>, ctx.dialect, inserted[0])

  for (const relName of nested) {
    const rel = relations![relName]
    const arg = data[relName]
    const fk = { [toSnakeCase(rel.to)]: row[rel.from] }
    const childCtx = { ...ctx, table: rel.table }

    if (arg.create !== undefined) {
      const children = (Array.isArray(arg.create) ? arg.create : [arg.create]) as any[]
      for (const child of children) {
        await insertNested(childCtx, child, fk)
      }
    }

    if (arg.createMany?.data !== undefined) {
      const rows = (arg.createMany.data as any[]).map((c) => ({ ...c, ...fk }))
      await db
        .insertInto(rel.table)
        .values(rows as never)
        .execute()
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
  const writeInput = (data: Record<string, unknown>) =>
    serializeRow(schema[table].columns as Record<string, unknown>, ctx.dialect, data)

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
    create: async ({ data }: CreateArgs<S, T>) => {
      const nested = relationKeysIn(data, schema[table]?.relations)
      if (nested.size === 0) {
        const rows = await db
          .insertInto(table)
          .values(writeInput(data as Record<string, unknown>) as never)
          .returningAll()
          .execute()
        return deserializeRowFull(
          schema[table].columns as Record<string, unknown>,
          ctx.dialect,
          rows[0]
        ) as never
      }

      // D1 has no interactive transactions; nested writes run without one.
      if (ctx.dialect === "d1") {
        return (await insertNested(ctx, data as Record<string, any>)) as never
      }

      return (await db.transaction().execute(async (trx) => {
        return insertNested({ ...ctx, db: trx }, data as Record<string, any>)
      })) as never
    },
    createMany: async ({ data }: CreateManyArgs<S, T>) => {
      const rows = await db
        .insertInto(table)
        .values(data.map((d) => writeInput(d as Record<string, unknown>)) as never)
        .returningAll()
        .execute()
      return rows.map((r: Record<string, unknown>) =>
        deserializeRowFull(schema[table].columns as Record<string, unknown>, ctx.dialect, r)
      ) as never
    },
    update: async ({ where, data }: UpdateArgs<S, T>) => {
      let qb: any = db.updateTable(table).set(buildUpdateSet(ctx, data as Record<string, unknown>))
      qb = applyWhere(qb, where as never, ctx)
      qb = filterActive(qb)
      const rows = await qb.returningAll().execute()
      return rows.map((r: Record<string, unknown>) =>
        deserializeRowFull(schema[table].columns as Record<string, unknown>, ctx.dialect, r)
      ) as never
    },
    upsert: async ({ on, data, update }: UpsertArgs<S, T>) => {
      const onCols = (Array.isArray(on) ? on : [on]).map(toSnakeCase) as string[]
      const updateSet = update
        ? buildUpdateSet(ctx, update as Record<string, unknown>)
        : buildUpdateSet(ctx, data as Record<string, unknown>)
      const rows = await db
        .insertInto(table)
        .values(writeInput(data as Record<string, unknown>) as never)
        .onConflict((oc: any) => oc.columns(onCols).doUpdateSet(updateSet))
        .returningAll()
        .execute()
      return deserializeRowFull(
        schema[table].columns as Record<string, unknown>,
        ctx.dialect,
        rows[0]
      ) as never
    },
    remove: async ({ where }: DeleteArgs<S, T>) => {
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
      const rows = await qb.returningAll().execute()
      return rows.map((r: Record<string, unknown>) =>
        deserializeRowFull(schema[table].columns as Record<string, unknown>, ctx.dialect, r)
      ) as never
    },
    restore: async ({ where }: DeleteArgs<S, T>) => {
      if (!softDelete) {
        throw new Error(
          `restore() requires soft delete: defineTable({ ..., softDelete: false }) disabled it`
        )
      }
      let qb: any = db.updateTable(table).set({ [toSnakeCase(SOFT_DELETE_COLUMN)]: null } as never)
      qb = applyWhere(qb, where as never, ctx)
      qb = qb.where(toSnakeCase(SOFT_DELETE_COLUMN), "is not", null)
      const rows = await qb.returningAll().execute()
      return rows.map((r: Record<string, unknown>) =>
        deserializeRowFull(schema[table].columns as Record<string, unknown>, ctx.dialect, r)
      ) as never
    },
    destroy: async ({ where }: DeleteArgs<S, T>) => {
      let qb: any = db.deleteFrom(table)
      qb = applyWhere(qb, where as never, ctx)
      const rows = await qb.returningAll().execute()
      return rows.map((r: Record<string, unknown>) =>
        deserializeRowFull(schema[table].columns as Record<string, unknown>, ctx.dialect, r)
      ) as never
    }
  } as Model<S, T>
}
