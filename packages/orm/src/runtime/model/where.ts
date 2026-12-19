import { sql } from "kysely"
import type { ExpressionBuilder } from "kysely"
import { columnSqlType, isSqliteLike, serializeValueForColumn, toSnakeCase } from "../../column"
import { SOFT_DELETE_COLUMN, type ModelCtx } from "../../schema"
import type { WhereArg } from "../../types"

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
  "like",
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
  const zodType = ctx.schema[ctx.table]?.columns?.[column]
  const dialect = ctx.dialect
  const physical = toSnakeCase(column)
  const sqliteLike = isSqliteLike(dialect)
  const serialize = (v: unknown): unknown =>
    sqliteLike && zodType ? serializeValueForColumn(zodType, v) : v
  // an array op serializes each element, not the array itself
  const serializeEach = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(serialize) : serialize(v)
  switch (op) {
    case "equals":
      // `= null` never matches in SQL; a null filter means IS NULL.
      return value === null ? eb(physical, "is", null) : eb(physical, "=", serialize(value))
    case "not":
      return value === null ? eb(physical, "is not", null) : eb(physical, "!=", serialize(value))
    case "in":
      return eb(physical, "in", serializeEach(value))
    case "notIn":
      return eb(physical, "not in", serializeEach(value))
    case "gt":
      return eb(physical, ">", serialize(value))
    case "gte":
      return eb(physical, ">=", serialize(value))
    case "lt":
      return eb(physical, "<", serialize(value))
    case "lte":
      return eb(physical, "<=", serialize(value))
    case "contains":
      return like(eb, physical, `%${escapeLike(String(value))}%`)
    case "startsWith":
      return like(eb, physical, `${escapeLike(String(value))}%`)
    case "endsWith":
      return like(eb, physical, `%${escapeLike(String(value))}`)
    case "like":
      // A raw SQL LIKE pattern the caller built itself; no escaping.
      return eb(physical, "like", String(value))
    case "has":
      return dialect === "postgres"
        ? sql`${sql.val(value)} = ANY(${eb.ref(physical)})`
        : // sqlite: the column is a JSON array; check element membership
          sql`exists (select 1 from json_each(${eb.ref(physical)}) where json_each.value = ${sql.val(value)})`
    case "hasEvery":
      return dialect === "postgres"
        ? eb(physical, "@>", sql`${sql.val(value)}::${sql.raw(columnSqlType(zodType, "postgres"))}`)
        : // sqlite: every value in the list must be in the column's array
          sql`not exists (select 1 from json_each(${sql.val(JSON.stringify(value))}) je where not exists (select 1 from json_each(${eb.ref(physical)}) where json_each.value = je.value))`
    case "hasSome":
      return dialect === "postgres"
        ? eb(physical, "&&", sql`${sql.val(value)}::${sql.raw(columnSqlType(zodType, "postgres"))}`)
        : // sqlite: any value in the list is in the column's array
          sql`exists (select 1 from json_each(${sql.val(JSON.stringify(value))}) je where exists (select 1 from json_each(${eb.ref(physical)}) where json_each.value = je.value))`
    default:
      return eb(physical, "=", serialize(value))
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
      .whereRef(`${child}.${toSnakeCase(rel.to)}`, "=", `${ctx.table}.${toSnakeCase(rel.from)}`)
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
      // an array negates the conjunction, the same shape as an explicit AND
      const list = (Array.isArray(value) ? value : [value]) as Record<string, unknown>[]
      parts.push(eb.not(eb.and(list.map((w) => whereExpr(eb, w, ctx)))))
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

function filterScope(
  scope: Record<string, unknown>,
  columns: Record<string, unknown>
): Record<string, unknown> | null {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(scope)) {
    if (columns[key] !== undefined) out[key] = value
  }
  return Object.keys(out).length > 0 ? out : null
}

// The answer only depends on (scope, schema, table), and insert paths ask for
// it once per row, so cache it instead of rebuilding the object each time.
const scopeCache = new WeakMap<
  object,
  WeakMap<object, Map<string, Record<string, unknown> | null>>
>()

/**
 * Scope entries whose keys the table declares; the rest are ignored. The
 * returned object is shared and must be treated as read-only.
 */
export function scopeOf(ctx: ModelCtx): Record<string, unknown> | undefined {
  const scope = ctx.scope
  if (!scope) return undefined
  const columns = ctx.schema[ctx.table]?.columns as Record<string, unknown> | undefined
  if (!columns) return undefined

  let bySchema = scopeCache.get(scope)
  if (!bySchema) {
    bySchema = new WeakMap()
    scopeCache.set(scope, bySchema)
  }
  let byTable = bySchema.get(ctx.schema)
  if (!byTable) {
    byTable = new Map()
    bySchema.set(ctx.schema, byTable)
  }
  let filtered = byTable.get(ctx.table)
  if (filtered === undefined) {
    filtered = filterScope(scope, columns)
    byTable.set(ctx.table, filtered)
  }
  return filtered ?? undefined
}

/** The scope as a SQL predicate, for guards that need a raw expression. */
export function scopePredicate(eb: Eb, ctx: ModelCtx): any {
  const scope = scopeOf(ctx)
  if (!scope) return undefined
  return whereExpr(eb, scope, ctx)
}

export function applyWhere(
  qb: any,
  where: WhereArg<never, never> | undefined,
  ctx: ModelCtx
): any {
  const scope = scopeOf(ctx)
  if (scope) {
    where = { AND: [scope, ...(where ? [where] : [])] }
  }
  if (!where || Object.keys(where).length === 0) return qb
  return qb.where((eb: Eb) => whereExpr(eb, where as Record<string, unknown>, ctx))
}

/** Hides soft-deleted rows on reads and writes unless the table disabled soft delete. */
export function filterActive(ctx: ModelCtx, qb: any): any {
  return ctx.softDelete ? qb.where(toSnakeCase(SOFT_DELETE_COLUMN), "is", null) : qb
}
