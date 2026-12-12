import type { ExpressionBuilder } from "kysely"
import type { WhereArg } from "./types"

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
  "endsWith"
])

function isFilterOps(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0 &&
    Object.keys(value).every((k) => FILTER_OPS.has(k))
  )
}

// shortcut: internal runtime is loosely typed (`any`); column/operator validity is
// enforced by the typed `WhereArg` at the public boundary.
type Eb = ExpressionBuilder<any, any>

function applyOp(eb: Eb, column: string, op: string, value: unknown): any {
  switch (op) {
    case "equals":
      return eb(column, "=", value)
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
    default:
      return eb(column, "=", value)
  }
}

function whereExpr(eb: Eb, where: Record<string, unknown>): any {
  const parts: any[] = []
  for (const [key, value] of Object.entries(where)) {
    if (key === "AND") {
      const list = (Array.isArray(value) ? value : [value]) as Record<string, unknown>[]
      parts.push(eb.and(list.map((w) => whereExpr(eb, w))))
    } else if (key === "OR") {
      const list = (Array.isArray(value) ? value : [value]) as Record<string, unknown>[]
      parts.push(eb.or(list.map((w) => whereExpr(eb, w))))
    } else if (key === "NOT") {
      parts.push(eb.not(whereExpr(eb, value as Record<string, unknown>)))
    } else if (isFilterOps(value)) {
      for (const [op, val] of Object.entries(value)) {
        if (op === "not" && isFilterOps(val)) {
          parts.push(eb.not(whereExpr(eb, val)))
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

export function applyWhere(qb: any, where?: WhereArg<never, never>): any {
  if (!where || Object.keys(where).length === 0) return qb
  return qb.where((eb: Eb) => whereExpr(eb, where as Record<string, unknown>))
}
