import type { Kysely, SelectQueryBuilder } from "kysely"
import { applyWhere } from "./where"
import type { OrmSchema } from "./types"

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
      qb = qb.orderBy(column, direction)
    }
  }
  return qb
}

function relationNames(schema: OrmSchema, table: string): Set<string> {
  const relations = schema[table]?.relations
  return relations ? new Set(Object.keys(relations)) : new Set()
}

function requestedRelations(
  schema: OrmSchema,
  table: string,
  select?: AnySelect,
  include?: AnyInclude
): string[] {
  const rels = relationNames(schema, table)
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

function scalarColumns(schema: OrmSchema, table: string, select?: AnySelect): string[] {
  if (!select) return []
  const rels = relationNames(schema, table)
  return Object.keys(select).filter((k) => select[k] === true && !rels.has(k))
}

// columns the SQL must return so the final shape (and any included relation)
// can be assembled: requested scalars plus the parent keys of included relations
function requiredColumns(
  schema: OrmSchema,
  table: string,
  select?: AnySelect,
  include?: AnyInclude
): string[] | undefined {
  if (!select || Object.keys(select).length === 0) return undefined
  const cols = new Set(scalarColumns(schema, table, select))
  for (const name of requestedRelations(schema, table, select, include)) {
    const rel = schema[table].relations![name]
    cols.add(rel.from)
  }
  return [...cols]
}

function shapeRow(
  schema: OrmSchema,
  table: string,
  row: RowRecord,
  select?: AnySelect
): RowRecord {
  if (!select) return row
  const out: RowRecord = {}
  for (const col of scalarColumns(schema, table, select)) out[col] = row[col]
  for (const name of relationNames(schema, table)) {
    if (row[name] !== undefined) out[name] = row[name]
  }
  return out
}

function shapeRows(
  schema: OrmSchema,
  table: string,
  rows: RowRecord[],
  select?: AnySelect
): RowRecord[] {
  return rows.map((row) => shapeRow(schema, table, row, select))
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

async function attachRelations(
  db: Kysely<any>,
  schema: OrmSchema,
  table: string,
  rows: RowRecord[],
  select?: AnySelect,
  include?: AnyInclude,
  softDelete?: string,
  includeDeleted?: boolean
): Promise<void> {
  const relations = schema[table]?.relations
  if (!relations) return

  for (const name of requestedRelations(schema, table, select, include)) {
    const rel = relations[name]
    const arg = (
      select && select[name] !== undefined ? select[name] : include && include[name]
    ) as AnyRelationArg | undefined
    const childSel = arg === true || arg === undefined ? undefined : arg.select
    const childInc = arg === true || arg === undefined ? undefined : arg.include
    const childWhere = arg === true || arg === undefined ? undefined : arg.where
    const childOrderBy = arg === true || arg === undefined ? undefined : arg.orderBy

    const keys = [
      ...new Set(
        rows.map((r) => r[rel.from]).filter((v) => v !== null && v !== undefined)
      )
    ]
    if (keys.length === 0) {
      for (const row of rows) row[name] = rel.type === "many" ? [] : null
      continue
    }

    const childCols = requiredColumns(schema, rel.table, childSel, childInc)
    // the FK column (rel.to) is needed to group children back to parents
    const cols = childCols ? Array.from(new Set([...childCols, rel.to])) : undefined
    let qb: SelectQueryBuilder<any, any, unknown> = db.selectFrom(rel.table)
    qb = cols ? qb.select(cols) : qb.selectAll()
    qb = qb.where(rel.to, "in", keys)
    if (childWhere) qb = applyWhere(qb, childWhere as never, schema, rel.table)
    if (childOrderBy) qb = applyOrderBy(qb, childOrderBy)
    if (softDelete && !includeDeleted) qb = qb.where(softDelete, "is", null)
    const children: RowRecord[] = await qb.execute()

    await attachRelations(
      db,
      schema,
      rel.table,
      children,
      childSel,
      childInc,
      softDelete,
      includeDeleted
    )

    const byKey = groupByKey(children, rel.to)
    for (const row of rows) {
      const matches = shapeRows(
        schema,
        rel.table,
        byKey.get(row[rel.from]) ?? [],
        childSel
      )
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
  const fields = Object.keys(cursor as Record<string, unknown>)
  if (fields.length === 0) return qb

  const dirs = fields.map((f) => orderDirection(orderBy, f))

  return qb.where((eb: any) => {
    const ors: any[] = []
    for (let i = 0; i < fields.length; i++) {
      const ands: any[] = []
      for (let j = 0; j < i; j++) {
        ands.push(eb(fields[j], "=", (cursor as any)[fields[j]]))
      }
      ands.push(
        eb(fields[i], dirs[i] === "desc" ? "<" : ">", (cursor as any)[fields[i]])
      )
      ors.push(eb.and(ands))
    }
    return eb.or(ors)
  })
}

export async function loadRows(
  db: Kysely<any>,
  schema: OrmSchema,
  table: string,
  options: LoadOptions,
  softDelete?: string
): Promise<RowRecord[]> {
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
  const cols = requiredColumns(schema, table, effectiveSelect, include)

  let qb: SelectQueryBuilder<any, any, unknown> = db.selectFrom(table)
  qb = cols ? qb.select(cols) : qb.selectAll()
  qb = applyWhere(qb, where as never, schema, table)
  if (softDelete && !includeDeleted) qb = qb.where(softDelete, "is", null)
  if (cursor) qb = applyCursor(qb, cursor, orderBy)
  if (orderBy) qb = applyOrderBy(qb, orderBy)
  if (distinct) qb = qb.distinct()
  if (limit !== undefined) qb = qb.limit(limit)
  if (offset !== undefined) qb = qb.offset(offset)

  const rows: RowRecord[] = await qb.execute()
  await attachRelations(
    db,
    schema,
    table,
    rows,
    effectiveSelect,
    include,
    softDelete,
    includeDeleted
  )
  return shapeRows(schema, table, rows, effectiveSelect)
}
