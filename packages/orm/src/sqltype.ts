import type { SqlDialect } from "./types"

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
