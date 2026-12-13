import type { Kysely } from "kysely"
import { applyOrderBy } from "./include"
import { applyWhere } from "./where"
import { toSnakeCase } from "../../column"
import { SOFT_DELETE_COLUMN } from "../../schema"
import type { ModelCtx } from "../../schema"
import type { AggregateArgs, GroupByArgs } from "../../types"

type RowRecord = Record<string, unknown>

const NON_COLUMN_KEYS = new Set(["_all"])

function specColumns(spec: Record<string, unknown> | undefined): string[] {
  if (!spec) return []
  return Object.keys(spec).filter((k) => !NON_COLUMN_KEYS.has(k))
}

// Builds the SQL selects plus the reader that folds raw aliased columns back
// into the nested `{ _count: {...}, _sum: {...} }` result shape.
function buildAggregate(
  db: Kysely<any>,
  args: AggregateArgs<never, never>
): {
  selects: any[]
  shape: (row: RowRecord | undefined) => Record<string, unknown>
} {
  const selects: any[] = []
  const fn = db.fn as any

  if (args._count) {
    if (args._count._all) selects.push(fn.countAll().as("__c_all"))
    for (const col of specColumns(args._count))
      selects.push(fn.count(toSnakeCase(col)).as(`__c_${col}`))
  }
  for (const [op, spec] of [
    ["_sum", args._sum],
    ["_avg", args._avg],
    ["_min", args._min],
    ["_max", args._max]
  ] as const) {
    if (!spec) continue
    for (const col of specColumns(spec)) {
      selects.push(fn[op.slice(1)](toSnakeCase(col)).as(`__${op}_${col}`))
    }
  }

  return {
    selects,
    shape: (row) => {
      const result: Record<string, unknown> = {}
      if (!row) return result
      if (args._count) {
        const out: Record<string, unknown> = {}
        if (args._count._all) out._all = Number(row.__c_all ?? 0)
        for (const col of specColumns(args._count))
          out[col] = Number(row[`__c_${col}`] ?? 0)
        result._count = out
      }
      for (const op of ["_sum", "_avg", "_min", "_max"] as const) {
        const spec = args[op]
        if (!spec) continue
        const out: Record<string, unknown> = {}
        for (const col of specColumns(spec)) out[col] = row[`__${op}_${col}`] ?? null
        result[op] = out
      }
      return result
    }
  }
}

export async function runAggregate(
  ctx: ModelCtx,
  args: AggregateArgs<never, never>
): Promise<Record<string, unknown>> {
  const { selects, shape } = buildAggregate(ctx.db, args)
  let qb: any = ctx.db.selectFrom(ctx.table)
  qb = qb.select(selects)
  qb = applyWhere(qb, args.where ?? {}, ctx)
  if (ctx.softDelete && !args.includeDeleted)
    qb = qb.where(toSnakeCase(SOFT_DELETE_COLUMN), "is", null)
  const row = await qb.executeTakeFirst()
  return shape(row)
}

export async function runGroupBy(
  ctx: ModelCtx,
  args: GroupByArgs<never, never>
): Promise<Array<Record<string, unknown>>> {
  const { selects, shape } = buildAggregate(ctx.db, args)
  const by = (Array.isArray(args.by) ? args.by : [args.by]) as string[]
  const byPhysical = by.map(toSnakeCase)

  let qb: any = ctx.db.selectFrom(ctx.table)
  qb = qb.select([...byPhysical, ...selects])
  qb = qb.groupBy(byPhysical)
  qb = applyWhere(qb, args.where ?? {}, ctx)
  if (ctx.softDelete && !args.includeDeleted)
    qb = qb.where(toSnakeCase(SOFT_DELETE_COLUMN), "is", null)
  if (args.orderBy) qb = applyOrderBy(qb, args.orderBy)

  const rows: RowRecord[] = await qb.execute()
  return rows.map((row) => {
    const out: Record<string, unknown> = {}
    for (const col of by) out[col] = row[toSnakeCase(col)]
    return { ...out, ...shape(row) }
  })
}
