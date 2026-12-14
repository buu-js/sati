import type { SqlDialect } from "./schema"


// Maps zod column schemas to SQL type names. Shared by the DDL generator
// (`sql.ts`) and the array operators in `where.ts`, so the two never drift.

type ZodKind =
  | "number"
  | "bigint"
  | "string"
  | "boolean"
  | "date"
  | "json"
  | "array"
  | "unknown"

export interface ZodInfo {
  kind: ZodKind
  isInt: boolean
  isUuid: boolean
  nullable: boolean
  /** Zod schema of the array element, when `kind === "array"`. */
  element?: unknown
}

// zod 4 stores its definition under `_zod.def` (legacy `_def`/`def` still work).
// This reads only the fields we map; everything else falls through to text.
interface ZodDefShape {
  type?: string
  format?: string
  checks?: Array<{ format?: string; isInt?: boolean }>
  element?: unknown
  in?: unknown
  out?: unknown
  innerType?: unknown
}

// Reads zod's internal def through a guarded object access, so the mapper
// never throws on an unexpected wrapper type.
function defOf(schema: unknown): ZodDefShape | undefined {
  if (schema === null || typeof schema !== "object") return undefined
  const branded = schema as {
    _zod?: { def?: unknown }
    _def?: unknown
    def?: unknown
    unwrap?: () => unknown
  }
  const def = branded._zod?.def ?? branded._def ?? branded.def
  return def !== null && typeof def === "object" ? (def as ZodDefShape) : undefined
}

// Unwraps optional/nullable/default/effects/readonly wrappers and classifies
// the underlying scalar. Unknown kinds map to text, so a new zod wrapper never
// breaks generation.
export function zodInfo(zodType: unknown): ZodInfo {
  let s: unknown = zodType
  let nullable = false
  for (let i = 0; i < 16; i++) {
    if (s === null || typeof s !== "object") break
    const def = defOf(s)
    const t = def?.type

    if (t === "array") {
      return { kind: "array", isInt: false, isUuid: false, nullable, element: def?.element }
    }
    if (
      t === "optional" ||
      t === "nullable" ||
      t === "default" ||
      t === "effects" ||
      t === "readonly"
    ) {
      if (t === "optional" || t === "nullable") nullable = true
      const wrapped = s as { unwrap?: () => unknown }
      s = typeof wrapped.unwrap === "function" ? wrapped.unwrap() : def?.innerType
      continue
    }
    if (t === "pipe") {
      // pipe coerces input -> output; the column stores the output side.
      s = def?.out ?? def?.innerType
      continue
    }

    const checks = def?.checks ?? []
    const isInt =
      t === "number" &&
      checks.some((c) => c.isInt === true || c.format === "int" || c.format === "safeint")
    // z.uuid() stores `format: "uuid"` at the def top level; z.string().uuid()
    // stores it as a check entry. Match both.
    const isUuid =
      t === "string" &&
      (def?.format === "uuid" || checks.some((c) => c.format === "uuid"))

    const kind: ZodKind =
      t === "number" ? "number"
      : t === "bigint" ? "bigint"
      : t === "string" ? "string"
      : t === "boolean" ? "boolean"
      : t === "date" ? "date"
      : t === "object" || t === "record" || t === "any" || t === "unknown" ? "json"
      : "unknown"

    return { kind, isInt, isUuid, nullable }
  }
  return { kind: "unknown", isInt: false, isUuid: false, nullable }
}

function scalarSqlType(info: ZodInfo, dialect: SqlDialect): string {
  if (dialect === "postgres") {
    switch (info.kind) {
      case "number":
        return info.isInt ? "integer" : "numeric"
      case "bigint":
        return "bigint"
      case "string":
        return info.isUuid ? "uuid" : "text"
      case "boolean":
        return "boolean"
      case "date":
        return "timestamptz"
      case "json":
        return "jsonb"
      default:
        return "text"
    }
  }
  // sqlite (and D1): no native arrays/booleans/uuid/jsonb; store as text/integer.
  switch (info.kind) {
    case "number":
      return info.isInt ? "integer" : "real"
    case "bigint":
      return "integer"
    case "boolean":
      return "integer"
    case "date":
      return "integer"
    case "json":
      return "text"
    default:
      return "text"
  }
}

export function columnSqlType(zodType: unknown, dialect: SqlDialect, override?: string): string {
  if (override) return override
  const info = zodInfo(zodType)
  if (info.kind === "array") {
    return dialect === "postgres"
      ? `${scalarSqlType(zodInfo(info.element), dialect)}[]`
      : "text" // sqlite: JSON-encoded array in a text column
  }
  return scalarSqlType(info, dialect)
}


/** camelCase -> snake_case, idempotent so re-applying is a no-op. */
export function toSnakeCase(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .toLowerCase()
}

/** True when date columns store integer milliseconds instead of timestamptz. */
export function isSqliteLike(dialect: SqlDialect): boolean {
  return dialect === "sqlite" || dialect === "d1"
}

/** Maps a payload's keys to physical (snake_case) column names; values untouched. */
export function toPhysicalInput(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(data)) out[toSnakeCase(key)] = value
  return out
}

/**
 * Builds a TS-shaped row from a physical row by iterating the schema's TS keys.
 * snake -> camel is not reversible, so the DB row's keys are never trusted.
 */
export function deserializeRow(
  row: Record<string, unknown>,
  tsKeys: readonly string[]
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  // A CamelCasePlugin on the caller's Kysely instance already hands back TS keys.
  for (const tsKey of tsKeys) out[tsKey] = tsKey in row ? row[tsKey] : row[toSnakeCase(tsKey)]
  return out
}

/** Date -> integer ms, boolean -> 0/1, on sqlite/d1 columns; null/undefined passthrough. */
export function serializeValueForColumn(zodType: unknown, value: unknown): unknown {
  const kind = zodInfo(zodType).kind
  if (kind === "date" && value instanceof Date) return value.getTime()
  if (kind === "boolean" && typeof value === "boolean") return value ? 1 : 0
  // sqlite/d1 have no array or json column; both are JSON text.
  if ((kind === "array" || kind === "json") && value !== null && value !== undefined)
    return JSON.stringify(value)
  return value
}

/** Integer ms -> Date, 0/1 -> boolean, on sqlite/d1 columns; null passthrough. */
export function deserializeValueForColumn(zodType: unknown, value: unknown): unknown {
  const kind = zodInfo(zodType).kind
  if (kind === "date" && typeof value === "number") return new Date(value)
  if (kind === "boolean" && typeof value === "number") return value === 1
  if ((kind === "array" || kind === "json") && typeof value === "string") {
    try {
      return JSON.parse(value)
    } catch {
      return value
    }
  }
  return value
}

/** Maps a write payload to physical form, serializing Dates on sqlite/d1. */
export function serializeRow(
  columns: Record<string, unknown>,
  dialect: SqlDialect,
  data: Record<string, unknown>
): Record<string, unknown> {
  const out = toPhysicalInput(data)
  if (!isSqliteLike(dialect)) return out
  for (const [tsKey, value] of Object.entries(data)) {
    const zodType = columns[tsKey]
    if (zodType) out[toSnakeCase(tsKey)] = serializeValueForColumn(zodType, value)
  }
  return out
}

/** Maps a physical row to TS keys, converting Dates on sqlite/d1. */
export function deserializeRowFull(
  columns: Record<string, unknown>,
  dialect: SqlDialect,
  row: Record<string, unknown>
): Record<string, unknown> {
  const tsKeys = Object.keys(columns)
  const out = deserializeRow(row, tsKeys)
  if (!isSqliteLike(dialect)) return out
  for (const tsKey of tsKeys) out[tsKey] = deserializeValueForColumn(columns[tsKey], out[tsKey])
  return out
}
