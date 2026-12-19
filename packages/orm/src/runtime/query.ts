import type { Compilable, CompiledQuery } from "kysely"
import type { BatchItem } from "../types"

/**
 * Classifies a `BatchItem` before the runtime runs it: a Kysely query
 * (`Compilable`), a caller-prepared D1 statement, or an already-compiled
 * query. The single source for "what is this thing I'm about to run", shared
 * by `orm.batch()` and the write pipeline.
 */
export function isCompilable(item: BatchItem): item is Compilable {
  return (
    typeof item === "object" &&
    item !== null &&
    "compile" in item &&
    typeof item.compile === "function"
  )
}

export function isCompiled(item: unknown): item is CompiledQuery {
  return typeof item === "object" && item !== null && "sql" in item && "parameters" in item
}

export interface ExecutableWrite extends Compilable {
  execute(): Promise<unknown[]>
}

export function isExecutable(item: BatchItem): item is ExecutableWrite {
  if (!isCompilable(item)) return false
  return "execute" in item && typeof item.execute === "function"
}
