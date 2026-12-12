import { sql } from "kysely"
import type { ExpressionBuilder } from "kysely"
import { columnSqlType } from "./sqltype"
import type { ModelCtx, WhereArg } from "./types"

const FILTER_OPS = new Set([
  "equals",
  "in",
  "notIn",
  "not",
  "gt",
  "gte",
  "lt",
  "lte",
  "contains",
  "startsWith",
  "endsWith",
  "has",
  "hasEvery",
  "hasSome"
])

const RELATION_FILTERS = new Set(["some", "every", "none"])

function isFilterOps(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0 &&
    Object.keys(value).every((k) => FILTER_OPS.has(k))
  )
}

// Escapes LIKE metacharacters so `contains`/`startsWith`/`endsWith` match
// literally (Prisma semantics) instead of treating % and _ as wildcards.
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`)
}

function isRelationFilter(
  ctx: ModelCtx,
  key: string,
  value: unknown
): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  if (ctx.schema[ctx.table]?.relations?.[key] === undefined) return false
  return Object.keys(value).every((k) => RELATION_FILTERS.has(k))
}

// shortcut: internal runtime is loosely typed (`any`); column/operator validity is
// enforced by the typed `WhereArg` at the public boundary.
type Eb = ExpressionBuilder<any, any>

function like(eb: Eb, column: string, pattern: string): any {
  return pattern.includes("\\")
    ? sql`${eb.ref(column)} like ${sql.val(pattern)} escape '\\'`
    : eb(column, "like", pattern)
}

function applyOp(
  eb: Eb,
  column: string,
  op: string,
  value: unknown,
  ctx: ModelCtx
): any {
  const columnType = ctx.schema[ctx.table]?.columns?.[column]
  const dialect = ctx.dialect
  switch (op) {
    case "equals":
      return eb(column, "=", value)
    case "not":
      return eb(column, "!=", value)
    case "in":
      return eb(column, "in", value)
    case "notIn":
      return eb(column, "not in", value)
    case "gt":
      return eb(column, ">", value)
    case "gte":
      return eb(column, ">=", value)
    case "lt":
      return eb(column, "<", value)
    case "lte":
      return eb(column, "<=", value)
    case "contains":
      return like(eb, column, `%${escapeLike(String(value))}%`)
    case "startsWith":
      return like(eb, column, `${escapeLike(String(value))}%`)
    case "endsWith":
      return like(eb, column, `%${escapeLike(String(value))}`)
    case "has":
      return dialect === "postgres"
        ? sql`${sql.val(value)} = ANY(${eb.ref(column)})`
        : // sqlite: the column is a JSON array; check element membership
          sql`exists (select 1 from json_each(${eb.ref(column)}) where json_each.value = ${sql.val(value)})`
    case "hasEvery":
      return dialect === "postgres"
        ? eb(column, "@>", sql`${sql.val(value)}::${sql.raw(columnSqlType(columnType, "postgres"))}`)
        : // sqlite: every value in the list must be in the column's array
          sql`not exists (select 1 from json_each(${sql.val(JSON.stringify(value))}) je where not exists (select 1 from json_each(${eb.ref(column)}) where json_each.value = je.value))`
    case "hasSome":
      return dialect === "postgres"
        ? eb(column, "&&", sql`${sql.val(value)}::${sql.raw(columnSqlType(columnType, "postgres"))}`)
        : // sqlite: any value in the list is in the column's array
          sql`exists (select 1 from json_each(${sql.val(JSON.stringify(value))}) je where exists (select 1 from json_each(${eb.ref(column)}) where json_each.value = je.value))`
    default:
      return eb(column, "=", value)
  }
}

// EXISTS subquery that correlates a child row to the current parent row and
// applies a child where clause. `negateChild` inverts the child condition (for `every`).
function existsForRelation(
  eb: Eb,
  ctx: ModelCtx,
  relationName: string,
  childWhere: Record<string, unknown>,
  negateChild: boolean
): any {
  const rel = ctx.schema[ctx.table].relations![relationName]
  const child = rel.table
  return eb.exists(
    eb
      .selectFrom(child)
      .select(sql<number>`1`.as("_exists"))
      .whereRef(`${child}.${rel.to}`, "=", `${ctx.table}.${rel.from}`)
      .where((ceb: Eb) => {
        const cond = whereExpr(ceb, childWhere, { ...ctx, table: child })
        return negateChild ? ceb.not(cond) : cond
      })
  )
}

function relationFilterExpr(
  eb: Eb,
  ctx: ModelCtx,
  relationName: string,
  filter: Record<string, unknown>
): any {
  const parts: any[] = []
  if (filter.some) {
    parts.push(existsForRelation(eb, ctx, relationName, filter.some as never, false))
  }
  if (filter.every) {
    parts.push(eb.not(existsForRelation(eb, ctx, relationName, filter.every as never, true)))
  }
  if (filter.none) {
    parts.push(eb.not(existsForRelation(eb, ctx, relationName, filter.none as never, false)))
  }
  return eb.and(parts)
}

function whereExpr(
  eb: Eb,
  where: Record<string, unknown>,
  ctx: ModelCtx
): any {
  const parts: any[] = []
  for (const [key, value] of Object.entries(where)) {
    if (key === "AND") {
      const list = (Array.isArray(value) ? value : [value]) as Record<string, unknown>[]
      parts.push(eb.and(list.map((w) => whereExpr(eb, w, ctx))))
    } else if (key === "OR") {
      const list = (Array.isArray(value) ? value : [value]) as Record<string, unknown>[]
      parts.push(eb.or(list.map((w) => whereExpr(eb, w, ctx))))
    } else if (key === "NOT") {
      parts.push(eb.not(whereExpr(eb, value as Record<string, unknown>, ctx)))
    } else if (isRelationFilter(ctx, key, value)) {
      parts.push(relationFilterExpr(eb, ctx, key, value))
    } else if (isFilterOps(value)) {
      for (const [op, val] of Object.entries(value)) {
        if (op === "not" && isFilterOps(val)) {
          parts.push(eb.not(whereExpr(eb, val, ctx)))
        } else {
          parts.push(applyOp(eb, key, op, val, ctx))
        }
      }
    } else {
      parts.push(applyOp(eb, key, "equals", value, ctx))
    }
  }
  return eb.and(parts)
}

export function applyWhere(
  qb: any,
  where: WhereArg<never, never> | undefined,
  ctx: ModelCtx
): any {
  if (!where || Object.keys(where).length === 0) return qb
  return qb.where((eb: Eb) => whereExpr(eb, where as Record<string, unknown>, ctx))
}
