import { zodInfo } from "./sqltype"
import type { SqlDialect } from "./types"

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
  for (const tsKey of tsKeys) out[tsKey] = row[toSnakeCase(tsKey)]
  return out
}

/** Date -> integer ms, boolean -> 0/1, on sqlite/d1 columns; null/undefined passthrough. */
export function serializeValueForColumn(zodType: unknown, value: unknown): unknown {
  const kind = zodInfo(zodType).kind
  if (kind === "date" && value instanceof Date) return value.getTime()
  if (kind === "boolean" && typeof value === "boolean") return value ? 1 : 0
  return value
}

/** Integer ms -> Date, 0/1 -> boolean, on sqlite/d1 columns; null passthrough. */
export function deserializeValueForColumn(zodType: unknown, value: unknown): unknown {
  const kind = zodInfo(zodType).kind
  if (kind === "date" && typeof value === "number") return new Date(value)
  if (kind === "boolean" && typeof value === "number") return value === 1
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
