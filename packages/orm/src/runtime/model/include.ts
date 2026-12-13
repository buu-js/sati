import type { SelectQueryBuilder } from "kysely"
import { toSnakeCase, deserializeRowFull } from "../../column"
import { applyWhere } from "./where"
import { SOFT_DELETE_COLUMN } from "../../schema"
import type { ModelCtx } from "../../schema"

// shortcut: internal runtime is loosely typed (`any`); shape correctness is
// enforced by the typed `SelectArg` / `IncludeArg` at the public boundary.
type RowRecord = Record<string, unknown>
type AnySelect = Record<string, unknown>
type AnyInclude = Record<string, unknown>
type AnyRelationArg =
  | true
  | {
      select?: AnySelect
      include?: AnyInclude
      where?: unknown
      orderBy?: unknown
    }

export interface LoadOptions {
  select?: AnySelect
  include?: AnyInclude
  where?: unknown
  orderBy?: unknown
  distinct?: unknown
  cursor?: unknown
  includeDeleted?: boolean
  limit?: number
  offset?: number
}

export function applyOrderBy(qb: any, orderBy: unknown): any {
  if (!orderBy) return qb
  const entries = Array.isArray(orderBy) ? orderBy : [orderBy]
  for (const entry of entries as Array<Record<string, "asc" | "desc">>) {
    for (const [column, direction] of Object.entries(entry)) {
      qb = qb.orderBy(toSnakeCase(column), direction)
    }
  }
  return qb
}

function relationNames(ctx: ModelCtx): Set<string> {
  const relations = ctx.schema[ctx.table]?.relations
  return relations ? new Set(Object.keys(relations)) : new Set()
}

function requestedRelations(
  ctx: ModelCtx,
  select?: AnySelect,
  include?: AnyInclude
): string[] {
  const rels = relationNames(ctx)
  const out: string[] = []
  for (const name of rels) {
    if (
      (select && select[name] !== undefined) ||
      (include && include[name] !== undefined)
    ) {
      out.push(name)
    }
  }
  return out
}

function scalarColumns(ctx: ModelCtx, select?: AnySelect): string[] {
  if (!select) return []
  const rels = relationNames(ctx)
  return Object.keys(select).filter((k) => select[k] === true && !rels.has(k))
}

// columns the SQL must return so the final shape (and any included relation)
// can be assembled: requested scalars plus the parent keys of included relations
function requiredColumns(
  ctx: ModelCtx,
  select?: AnySelect,
  include?: AnyInclude
): string[] | undefined {
  if (!select || Object.keys(select).length === 0) return undefined
  const cols = new Set(scalarColumns(ctx, select))
  for (const name of requestedRelations(ctx, select, include)) {
    const rel = ctx.schema[ctx.table].relations![name]
    cols.add(rel.from)
  }
  return [...cols]
}

function shapeRow(
  ctx: ModelCtx,
  row: RowRecord,
  select?: AnySelect
): RowRecord {
  if (!select) return row
  const out: RowRecord = {}
  for (const col of scalarColumns(ctx, select)) out[col] = row[col]
  for (const name of relationNames(ctx)) {
    if (row[name] !== undefined) out[name] = row[name]
  }
  return out
}

function shapeRows(
  ctx: ModelCtx,
  rows: RowRecord[],
  select?: AnySelect
): RowRecord[] {
  return rows.map((row) => shapeRow(ctx, row, select))
}

function groupByKey(rows: RowRecord[], key: string): Map<unknown, RowRecord[]> {
  const map = new Map<unknown, RowRecord[]>()
  for (const row of rows) {
    const k = row[key]
    const bucket = map.get(k)
    if (bucket) bucket.push(row)
    else map.set(k, [row])
  }
  return map
}

interface RelationSelection {
  select?: AnySelect
  include?: AnyInclude
  includeDeleted?: boolean
}

async function attachRelations(
  ctx: ModelCtx,
  rows: RowRecord[],
  selection: RelationSelection
): Promise<void> {
  const { db, schema, table, softDelete } = ctx
  const { select, include, includeDeleted } = selection
  const relations = schema[table]?.relations
  if (!relations) return

  for (const name of requestedRelations(ctx, select, include)) {
    const rel = relations[name]
    const arg = (
      select && select[name] !== undefined ? select[name] : include && include[name]
    ) as AnyRelationArg | undefined
    const childSel = arg === true || arg === undefined ? undefined : arg.select
    const childInc = arg === true || arg === undefined ? undefined : arg.include
    const childWhere = arg === true || arg === undefined ? undefined : arg.where
    const childOrderBy = arg === true || arg === undefined ? undefined : arg.orderBy
    const childCtx = { ...ctx, table: rel.table }

    const keys = [
      ...new Set(
        rows.map((r) => r[rel.from]).filter((v) => v !== null && v !== undefined)
      )
    ]
    if (keys.length === 0) {
      for (const row of rows) row[name] = rel.type === "many" ? [] : null
      continue
    }

    const childCols = requiredColumns(childCtx, childSel, childInc)
    const physicalTo = toSnakeCase(rel.to)
    // the FK column (rel.to) is needed to group children back to parents
    const cols = childCols ? Array.from(new Set([...childCols.map(toSnakeCase), physicalTo])) : undefined
    let qb: SelectQueryBuilder<any, any, unknown> = db.selectFrom(rel.table)
    qb = cols ? qb.select(cols) : qb.selectAll()
    qb = qb.where(physicalTo, "in", keys)
    if (childWhere) qb = applyWhere(qb, childWhere as never, childCtx)
    if (childOrderBy) qb = applyOrderBy(qb, childOrderBy)
    if (softDelete && !includeDeleted) qb = qb.where(toSnakeCase(SOFT_DELETE_COLUMN), "is", null)
    const children: RowRecord[] = (await qb.execute()).map((r) =>
      deserializeRowFull(childCtx.schema[rel.table].columns as Record<string, unknown>, childCtx.dialect, r as Record<string, unknown>)
    ) as RowRecord[]

    await attachRelations(childCtx, children, {
      select: childSel,
      include: childInc,
      includeDeleted
    })

    const byKey = groupByKey(children, rel.to)
    for (const row of rows) {
      const matches = shapeRows(childCtx, byKey.get(row[rel.from]) ?? [], childSel)
      row[name] = rel.type === "many" ? matches : (matches[0] ?? null)
    }
  }
}

function distinctAsSelect(distinct: unknown): AnySelect | undefined {
  if (!distinct) return undefined
  const cols = (Array.isArray(distinct) ? distinct : [distinct]) as string[]
  return Object.fromEntries(cols.map((c) => [c, true]))
}

function orderDirection(orderBy: unknown, field: string): "asc" | "desc" {
  const orders = (Array.isArray(orderBy) ? orderBy : [orderBy]) as Array<
    Record<string, "asc" | "desc"> | undefined
  >
  for (const o of orders) {
    if (o && o[field] !== undefined) return o[field]
  }
  return "asc"
}

// Keyset cursor: cursor fields are ordered by `orderBy`, producing
// (c1 > v1) OR (c1 = v1 AND c2 > v2) OR ... for asc, flipping > to < for desc.
function applyCursor(qb: any, cursor: unknown, orderBy: unknown): any {
  if (!cursor || typeof cursor !== "object") return qb
  const keys = Object.keys(cursor as Record<string, unknown>)
  if (keys.length === 0) return qb

  const dirs = keys.map((k) => orderDirection(orderBy, k))

  return qb.where((eb: any) => {
    const ors: any[] = []
    for (let i = 0; i < keys.length; i++) {
      const physical = toSnakeCase(keys[i])
      const ands: any[] = []
      for (let j = 0; j < i; j++) {
        ands.push(eb(toSnakeCase(keys[j]), "=", (cursor as any)[keys[j]]))
      }
      ands.push(
        eb(physical, dirs[i] === "desc" ? "<" : ">", (cursor as any)[keys[i]])
      )
      ors.push(eb.and(ands))
    }
    return eb.or(ors)
  })
}

export async function loadRows(
  ctx: ModelCtx,
  options: LoadOptions
): Promise<RowRecord[]> {
  const { db, softDelete } = ctx
  const {
    select,
    include,
    where,
    orderBy,
    distinct,
    cursor,
    includeDeleted,
    limit,
    offset
  } = options
  const effectiveSelect = select ?? distinctAsSelect(distinct)
  const cols = requiredColumns(ctx, effectiveSelect, include)

  let qb: SelectQueryBuilder<any, any, unknown> = db.selectFrom(ctx.table)
  qb = cols ? qb.select(cols.map(toSnakeCase)) : qb.selectAll()
  qb = applyWhere(qb, where as never, ctx)
  if (softDelete && !includeDeleted) qb = qb.where(toSnakeCase(SOFT_DELETE_COLUMN), "is", null)
  if (cursor) qb = applyCursor(qb, cursor, orderBy)
  if (orderBy) qb = applyOrderBy(qb, orderBy)
  if (distinct) qb = qb.distinct()
  if (limit !== undefined) qb = qb.limit(limit)
  if (offset !== undefined) qb = qb.offset(offset)

  // Deserialize to TS keys (and Date values) before shaping/relations.
  const rows: RowRecord[] = (await qb.execute()).map((r) =>
    deserializeRowFull(ctx.schema[ctx.table].columns as Record<string, unknown>, ctx.dialect, r as Record<string, unknown>)
  ) as RowRecord[]
  await attachRelations(ctx, rows, { select: effectiveSelect, include, includeDeleted })
  return shapeRows(ctx, rows, effectiveSelect)
}
