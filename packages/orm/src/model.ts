import { sql } from "kysely"
import type { Kysely } from "kysely"
import { runAggregate, runGroupBy } from "./aggregate"
import { applyOrderBy } from "./include"
import { loadRows } from "./include"
import { applyWhere } from "./where"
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
  OrmSchema,
  TableName,
  UpdateArgs,
  UpsertArgs
} from "./types"

const ATOMIC_KEYS = ["increment", "decrement", "multiply", "divide"] as const

function relationNames(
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

// Inlined numeric literals (not bound params): pg-mem mishandles bound params
// inside arithmetic. Values are numbers, so inlining is injection-safe.
function atomicExpr(column: string, ops: Record<string, unknown>): any {
  const quoted = `"${column.replaceAll('"', '""')}"`
  const n = (v: unknown) => Number(v)
  let expr = quoted
  if (ops.increment !== undefined) expr += ` + ${n(ops.increment)}`
  if (ops.decrement !== undefined) expr += ` - ${n(ops.decrement)}`
  if (ops.multiply !== undefined) expr += ` * ${n(ops.multiply)}`
  if (ops.divide !== undefined) expr += ` / ${n(ops.divide)}`
  return sql.raw(expr)
}

// Translates update data with atomic operators into a Kysely set object.
function buildUpdateSet(data: Record<string, unknown>): any {
  const set: Record<string, unknown> = {}
  for (const [column, value] of Object.entries(data)) {
    set[column] = isAtomicOps(value) ? atomicExpr(column, value) : value
  }
  return set
}

export function createModel<const S extends OrmSchema, T extends TableName<S>>(
  db: Kysely<any>,
  schema: S,
  table: T,
  softDelete?: string
): Model<S, T> {
  const filterActive = (qb: any) => (softDelete ? qb.where(softDelete, "is", null) : qb)

  return {
    findMany: async (args?: FindManyArgs<S, T>) => {
      return (await loadRows(
        db,
        schema,
        table,
        (args ?? {}) as never,
        softDelete
      )) as never
    },
    findOne: async (args?: FindManyArgs<S, T>) => {
      const rows = await loadRows(
        db,
        schema,
        table,
        { ...(args ?? {}), limit: 1 } as never,
        softDelete
      )
      return (rows[0] ?? null) as never
    },
    count: async (args?: CountArgs<S, T>) => {
      let qb: any = db.selectFrom(table)
      qb = qb.select(db.fn.countAll().as("count"))
      qb = applyWhere(qb, (args?.where ?? {}) as never, schema, table)
      if (!args?.includeDeleted) qb = filterActive(qb)
      const rows = await qb.execute()
      return Number(rows[0]?.count ?? 0)
    },
    aggregate: async (args: AggregateArgs<S, T>) => {
      return (await runAggregate(
        db,
        table,
        args as never,
        (qb: any, where: unknown) =>
          applyWhere(qb, where as never, schema, table) as never,
        filterActive as never
      )) as AggregateResult<S, T, never> as never
    },
    groupBy: async (args: GroupByArgs<S, T>) => {
      return (await runGroupBy(
        db,
        table,
        args as never,
        (qb: any, where: unknown) =>
          applyWhere(qb, where as never, schema, table) as never,
        filterActive as never,
        applyOrderBy as never
      )) as GroupByResult<S, T, never> as never
    },
    create: async ({ data }: CreateArgs<S, T>) => {
      const relations = schema[table]?.relations
      const nested = relationNames(data, relations)
      const scalars: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
        if (!nested.has(k)) scalars[k] = v
      }

      if (nested.size === 0) {
        const rows = await db
          .insertInto(table)
          .values(scalars as never)
          .returningAll()
          .execute()
        return rows[0] as never
      }

      return (await db.transaction().execute(async (trx) => {
        const parentRows = await trx
          .insertInto(table)
          .values(scalars as never)
          .returningAll()
          .execute()
        const parent = parentRows[0]
        for (const relName of nested) {
          const rel = relations![relName]
          const arg = (data as Record<string, any>)[relName]
          const children = (
            Array.isArray(arg.create) ? arg.create : [arg.create]
          ) as any[]
          for (const child of children) {
            await trx
              .insertInto(rel.table)
              .values({ ...child, [rel.to]: parent[rel.from] })
              .returningAll()
              .execute()
          }
        }
        return parent
      })) as never
    },
    createMany: async ({ data }: CreateManyArgs<S, T>) => {
      return (await db
        .insertInto(table)
        .values(data as never)
        .returningAll()
        .execute()) as never
    },
    update: async ({ where, data }: UpdateArgs<S, T>) => {
      let qb: any = db.updateTable(table).set(buildUpdateSet(data as never))
      qb = applyWhere(qb, where as never, schema, table)
      qb = filterActive(qb)
      return (await qb.returningAll().execute()) as never
    },
    upsert: async ({ on, data, update }: UpsertArgs<S, T>) => {
      const onCols = (Array.isArray(on) ? on : [on]) as string[]
      const updateSet = update
        ? buildUpdateSet(update as never)
        : buildUpdateSet(data as never)
      const rows = await db
        .insertInto(table)
        .values(data as never)
        .onConflict((oc: any) => oc.columns(onCols).doUpdateSet(updateSet))
        .returningAll()
        .execute()
      return rows[0] as never
    },
    remove: async ({ where }: DeleteArgs<S, T>) => {
      if (!softDelete) {
        throw new Error(
          `remove() requires softDelete config: defineSchema(schema, { softDelete: "deletedAt" })`
        )
      }
      let qb: any = db.updateTable(table).set({ [softDelete]: new Date() } as never)
      qb = applyWhere(qb, where as never, schema, table)
      qb = qb.where(softDelete, "is", null)
      return (await qb.returningAll().execute()) as never
    },
    restore: async ({ where }: DeleteArgs<S, T>) => {
      if (!softDelete) {
        throw new Error(
          `restore() requires softDelete config: defineSchema(schema, { softDelete: "deletedAt" })`
        )
      }
      let qb: any = db.updateTable(table).set({ [softDelete]: null } as never)
      qb = applyWhere(qb, where as never, schema, table)
      qb = qb.where(softDelete, "is not", null)
      return (await qb.returningAll().execute()) as never
    },
    destroy: async ({ where }: DeleteArgs<S, T>) => {
      let qb: any = db.deleteFrom(table)
      qb = applyWhere(qb, where as never, schema, table)
      return (await qb.returningAll().execute()) as never
    }
  } as Model<S, T>
}
