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

// Atomic arithmetic via bound params (injection-safe for any value type).
function atomicExpr(column: string, ops: Record<string, unknown>): any {
  let expr: any = sql.ref(column)
  if (ops.increment !== undefined) expr = sql`${expr} + ${ops.increment}`
  if (ops.decrement !== undefined) expr = sql`${expr} - ${ops.decrement}`
  if (ops.multiply !== undefined) expr = sql`${expr} * ${ops.multiply}`
  if (ops.divide !== undefined) expr = sql`${expr} / ${ops.divide}`
  return expr
}

// Translates update data with atomic operators into a Kysely set object.
function buildUpdateSet(data: Record<string, unknown>): any {
  const set: Record<string, unknown> = {}
  for (const [column, value] of Object.entries(data)) {
    set[column] = isAtomicOps(value) ? atomicExpr(column, value) : value
  }
  return set
}

// Inserts one row and recurses into nested relation children. `parentKey` is
// filled onto each child's `to` column before insertion.
async function insertNested(
  trx: Kysely<any>,
  schema: OrmSchema,
  table: string,
  data: Record<string, any>,
  parentKey?: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const relations = schema[table]?.relations
  const nested = relationNames(data, relations)
  const scalars: Record<string, unknown> = { ...parentKey }
  for (const [k, v] of Object.entries(data)) {
    if (!nested.has(k)) scalars[k] = v
  }

  const inserted = await trx
    .insertInto(table)
    .values(scalars as never)
    .returningAll()
    .execute()
  const row = inserted[0]

  for (const relName of nested) {
    const rel = relations![relName]
    const arg = data[relName]
    const fk = { [rel.to]: row[rel.from] }

    if (arg.create !== undefined) {
      const children = (Array.isArray(arg.create) ? arg.create : [arg.create]) as any[]
      for (const child of children) {
        await insertNested(trx, schema, rel.table, child, fk)
      }
    }

    if (arg.createMany?.data !== undefined) {
      const rows = (arg.createMany.data as any[]).map((c) => ({ ...c, ...fk }))
      await trx
        .insertInto(rel.table)
        .values(rows as never)
        .execute()
    }

    if (arg.connect !== undefined) {
      const connects = (
        Array.isArray(arg.connect) ? arg.connect : [arg.connect]
      ) as any[]
      for (const where of connects) {
        let qb: any = trx.updateTable(rel.table).set(fk as never)
        qb = applyWhere(qb, where as never, schema, rel.table)
        await qb.execute()
      }
    }

    if (arg.disconnectAll === true) {
      await trx
        .updateTable(rel.table)
        .set({ [rel.to]: null } as never)
        .where(rel.to, "=", row[rel.from])
        .execute()
    } else if (arg.disconnect !== undefined) {
      if (typeof arg.disconnect === "boolean") {
        // to-one: clear the single connected child
        await trx
          .updateTable(rel.table)
          .set({ [rel.to]: null } as never)
          .where(rel.to, "=", row[rel.from])
          .execute()
      } else {
        const disconnects = (
          Array.isArray(arg.disconnect) ? arg.disconnect : [arg.disconnect]
        ) as any[]
        for (const where of disconnects) {
          let qb: any = trx.updateTable(rel.table).set({ [rel.to]: null } as never)
          qb = applyWhere(qb, where as never, schema, rel.table)
          await qb.execute()
        }
      }
    }
  }
  return row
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
        ((qb: any) => (args.includeDeleted ? qb : filterActive(qb))) as never
      )) as AggregateResult<S, T, never> as never
    },
    groupBy: async (args: GroupByArgs<S, T>) => {
      return (await runGroupBy(
        db,
        table,
        args as never,
        (qb: any, where: unknown) =>
          applyWhere(qb, where as never, schema, table) as never,
        ((qb: any) => (args.includeDeleted ? qb : filterActive(qb))) as never,
        applyOrderBy as never
      )) as GroupByResult<S, T, never> as never
    },
    create: async ({ data }: CreateArgs<S, T>) => {
      const nested = relationNames(data, schema[table]?.relations)
      if (nested.size === 0) {
        const rows = await db
          .insertInto(table)
          .values(data as never)
          .returningAll()
          .execute()
        return rows[0] as never
      }

      return (await db.transaction().execute(async (trx) => {
        return insertNested(trx, schema, table, data as Record<string, any>)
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
