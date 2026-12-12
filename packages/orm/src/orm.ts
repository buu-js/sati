import type { Kysely } from "kysely"
import { createModel } from "./model"
import { createZodSchema } from "./zod"
import { getSoftDelete } from "./types"
import type { InferDatabase, OrmSchema, OrmWithModels, TableName } from "./types"

export function createOrm<const S extends OrmSchema>(
  db: Kysely<InferDatabase<S>>,
  schema: S
): OrmWithModels<S> {
  const softDelete = getSoftDelete(schema)
  const models: Record<string, unknown> = {}
  for (const table of Object.keys(schema) as TableName<S>[]) {
    models[table] = createModel(db, schema, table, softDelete)
  }

  const orm = {
    db,
    zod: createZodSchema(schema),
    // shortcut: Transaction<DB> shares Kysely's query API; cast is safe.
    transaction: <R>(fn: (tx: OrmWithModels<S>) => Promise<R>) =>
      db
        .transaction()
        .execute((trx) =>
          fn(createOrm(trx as unknown as Kysely<InferDatabase<S>>, schema))
        ),
    ...models
  }

  return orm as unknown as OrmWithModels<S>
}
