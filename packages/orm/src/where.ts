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

// Derives the Postgres array cast from the zod column type (z.array(...)), so
// @> / && params become a concrete array type (pg otherwise sees `record`).
function arrayType(columnType: unknown): string {
  // unwrap optional/nullable/default wrappers down to the array schema
  let s: any = columnType
  for (let i = 0; i < 8 && s; i++) {
    const t = s._zod?.def?.type
    if (t === "array") break
    if (
      t === "optional" ||
      t === "nullable" ||
      t === "default" ||
      t === "effects" ||
      t === "pipe" ||
      t === "readonly"
    ) {
      s = typeof s.unwrap === "function" ? s.unwrap() : s._def?.innerType
      continue
    }
    return "text[]"
  }
  const el = s?._zod?.def?.element
  const defType = el?.def?.type
  const format = el?.def?.format
  const checks = el?.def?.checks as Array<{ format?: string }> | undefined
  const isUuid = format === "uuid" || checks?.some((c) => c.format === "uuid") === true
  if (defType === "string" && isUuid) return "uuid[]"
  switch (defType) {
    case "number":
      return "numeric[]"
    case "bigint":
      return "bigint[]"
    case "boolean":
      return "boolean[]"
    case "date":
      return "timestamptz[]"
    case "object":
    case "record":
    case "any":
    case "unknown":
      return "jsonb[]"
    default:
      return "text[]"
  }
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

// Escapes LIKE metacharacters so `contains`/`startsWith`/`endsWith` match
// literally (Prisma semantics) instead of treating % and _ as wildcards.
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`)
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

function applyOp(
  eb: Eb,
  column: string,
  op: string,
  value: unknown,
  columnType?: unknown
): any {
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
    case "contains": {
      const v = String(value)
      const pattern = `%${escapeLike(v)}%`
      return pattern.includes("\\")
        ? sql`${eb.ref(column)} like ${sql.val(pattern)} escape '\\'`
        : eb(column, "like", pattern)
    }
    case "startsWith": {
      const v = String(value)
      const pattern = `${escapeLike(v)}%`
      return pattern.includes("\\")
        ? sql`${eb.ref(column)} like ${sql.val(pattern)} escape '\\'`
        : eb(column, "like", pattern)
    }
    case "endsWith": {
      const v = String(value)
      const pattern = `%${escapeLike(v)}`
      return pattern.includes("\\")
        ? sql`${eb.ref(column)} like ${sql.val(pattern)} escape '\\'`
        : eb(column, "like", pattern)
    }
    case "has":
      return sql`${sql.val(value)} = ANY(${eb.ref(column)})`
    case "hasEvery":
      return eb(column, "@>", sql`${sql.val(value)}::${sql.raw(arrayType(columnType))}`)
    case "hasSome":
      return eb(column, "&&", sql`${sql.val(value)}::${sql.raw(arrayType(columnType))}`)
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
      .select(sql<number>`1`.as("_exists"))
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
          parts.push(applyOp(eb, key, op, val, schema?.[table ?? ""]?.columns?.[key]))
        }
      }
    } else {
      parts.push(
        applyOp(eb, key, "equals", value, schema?.[table ?? ""]?.columns?.[key])
      )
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
