import { z } from "zod"
import type { OrmSchema, TableName } from "../schema"
import type { ZodOf } from "../types"

// Built once per schema: `withScope`/`transaction` build a new orm per request,
// and rebuilding every z.object on that path is pure waste.
const zodCache = new WeakMap<object, unknown>()

export function createZodSchema<const S extends OrmSchema>(schema: S): ZodOf<S> {
  const cached = zodCache.get(schema)
  if (cached) return cached as ZodOf<S>

  const out: Record<string, z.ZodTypeAny> = {}
  const tables = Object.keys(schema) as TableName<S>[]

  // Pass 1: scalar objects, so lazy() below can resolve children by name.
  for (const table of tables) {
    out[table] = z.object(schema[table].columns)
  }

  // Pass 2: attach relations. z.lazy defers the child lookup to parse time,
  // which breaks cycles (user -> post -> user).
  for (const table of tables) {
    const relations = schema[table].relations
    if (!relations) continue
    const shape: Record<string, any> = { ...schema[table].columns }
    for (const [name, rel] of Object.entries(relations)) {
      const child = z.lazy(() => out[rel.table])
      shape[name] =
        rel.type === "many" ? z.array(child).optional() : child.nullable().optional()
    }
    out[table] = z.object(shape)
  }

  zodCache.set(schema, out)
  return out as unknown as ZodOf<S>
}
