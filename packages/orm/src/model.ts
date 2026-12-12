import type { Kysely } from "kysely"
import { loadRows } from "./include"
import type { FindManyArgs, Model, OrmSchema, TableName } from "./types"

export function createModel<const S extends OrmSchema, T extends TableName<S>>(
  db: Kysely<any>,
  schema: S,
  table: T
): Model<S, T> {
  return {
    findMany: async (args?: FindManyArgs<S, T>) => {
      return (await loadRows(db, schema, table, (args ?? {}) as never)) as never
    },
    findOne: async (args?: FindManyArgs<S, T>) => {
      const rows = await loadRows(db, schema, table, {
        ...(args ?? {}),
        limit: 1
      } as never)
      return (rows[0] ?? null) as never
    }
  } as Model<S, T>
}
