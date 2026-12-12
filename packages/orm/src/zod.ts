import { z } from "zod"
import type { OrmSchema, TableName, ZodOf } from "./types"

export function createZodSchema<const S extends OrmSchema>(schema: S): ZodOf<S> {
  const out: Record<string, unknown> = {}
  for (const table of Object.keys(schema) as TableName<S>[]) {
    out[table] = z.object(schema[table].columns)
  }
  return out as ZodOf<S>
}
