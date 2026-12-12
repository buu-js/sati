import { sql } from "kysely"
import type { ExpressionBuilder } from "kysely"
import type { OrmSchema, WhereArg } from "./types"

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

// Infers a Postgres array element type from the operand values, for the ::cast
// that makes @> / && params a concrete array type (pg otherwise sees `record`).
function arrayType(values: unknown): string {
  const list = Array.isArray(values) ? values : [values]
  const sample = list.find((v) => v !== null && v !== undefined)
  if (typeof sample === "number") return "numeric[]"
  if (typeof sample === "bigint") return "bigint[]"
  return "text[]"
}

function isFilterOps(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0 &&
    Object.keys(value).every((k) => FILTER_OPS.has(k))
  )
}

function isRelationFilter(
  schema: OrmSchema | undefined,
  table: string,
  key: string,
  value: unknown
): value is Record<string, unknown> {
  if (!schema || !value || typeof value !== "object" || Array.isArray(value))
    return false
  if (schema[table]?.relations?.[key] === undefined) return false
  return Object.keys(value).every((k) => RELATION_FILTERS.has(k))
}

// shortcut: internal runtime is loosely typed (`any`); column/operator validity is
// enforced by the typed `WhereArg` at the public boundary.
type Eb = ExpressionBuilder<any, any>

function applyOp(eb: Eb, column: string, op: string, value: unknown): any {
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
      return eb(column, "like", `%${value}%`)
    case "startsWith":
      return eb(column, "like", `${value}%`)
    case "endsWith":
      return eb(column, "like", `%${value}`)
    case "has":
      return sql`${sql.val(value)} = ANY(${eb.ref(column)})`
    case "hasEvery":
      return eb(column, "@>", sql`${sql.val(value)}::${sql.raw(arrayType(value))}`)
    case "hasSome":
      return eb(column, "&&", sql`${sql.val(value)}::${sql.raw(arrayType(value))}`)
    default:
      return eb(column, "=", value)
  }
}

// EXISTS subquery that correlates a child row to the current parent row and
// applies a child where clause. `negateChild` inverts the child condition (for `every`).
function existsForRelation(
  eb: Eb,
  schema: OrmSchema,
  table: string,
  relationName: string,
  childWhere: Record<string, unknown>,
  negateChild: boolean
): any {
  const rel = schema[table].relations![relationName]
  const child = rel.table
  return eb.exists(
    eb
      .selectFrom(child)
      .select("id")
      .whereRef(`${child}.${rel.to}`, "=", `${table}.${rel.from}`)
      .where((ceb: Eb) => {
        const cond = whereExpr(ceb, childWhere, schema, child)
        return negateChild ? ceb.not(cond) : cond
      })
  )
}

function relationFilterExpr(
  eb: Eb,
  schema: OrmSchema,
  table: string,
  relationName: string,
  filter: Record<string, unknown>
): any {
  const parts: any[] = []
  if (filter.some) {
    parts.push(
      existsForRelation(eb, schema, table, relationName, filter.some as never, false)
    )
  }
  if (filter.every) {
    parts.push(
      eb.not(
        existsForRelation(eb, schema, table, relationName, filter.every as never, true)
      )
    )
  }
  if (filter.none) {
    parts.push(
      eb.not(
        existsForRelation(eb, schema, table, relationName, filter.none as never, false)
      )
    )
  }
  return eb.and(parts)
}

function whereExpr(
  eb: Eb,
  where: Record<string, unknown>,
  schema?: OrmSchema,
  table?: string
): any {
  const parts: any[] = []
  for (const [key, value] of Object.entries(where)) {
    if (key === "AND") {
      const list = (Array.isArray(value) ? value : [value]) as Record<string, unknown>[]
      parts.push(eb.and(list.map((w) => whereExpr(eb, w, schema, table))))
    } else if (key === "OR") {
      const list = (Array.isArray(value) ? value : [value]) as Record<string, unknown>[]
      parts.push(eb.or(list.map((w) => whereExpr(eb, w, schema, table))))
    } else if (key === "NOT") {
      parts.push(eb.not(whereExpr(eb, value as Record<string, unknown>, schema, table)))
    } else if (isRelationFilter(schema, table ?? "", key, value)) {
      parts.push(relationFilterExpr(eb, schema!, table!, key, value))
    } else if (isFilterOps(value)) {
      for (const [op, val] of Object.entries(value)) {
        if (op === "not" && isFilterOps(val)) {
          parts.push(eb.not(whereExpr(eb, val, schema, table)))
        } else {
          parts.push(applyOp(eb, key, op, val))
        }
      }
    } else {
      parts.push(applyOp(eb, key, "equals", value))
    }
  }
  return eb.and(parts)
}

export function applyWhere(
  qb: any,
  where?: WhereArg<never, never>,
  schema?: OrmSchema,
  table?: string
): any {
  if (!where || Object.keys(where).length === 0) return qb
  return qb.where((eb: Eb) =>
    whereExpr(eb, where as Record<string, unknown>, schema, table)
  )
}
