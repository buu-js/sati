import type { Compilable, Kysely } from "kysely"
import { createModel } from "./model"
import { createZodSchema } from "./zod"
import type { InferDatabase, OrmSchema, SqlDialect, TableName } from "../schema"
import type { D1Binding, OrmWithModels } from "../types"

export interface CreateOrmOptions {
  /** SQL dialect the runtime targets; gates Postgres-only array operators. Defaults to "postgres". */
  dialect?: SqlDialect
  /** Raw D1 binding (env.DB), required for `batch()` when dialect is "d1". */
  d1?: D1Binding
}

export function createOrm<const S extends OrmSchema>(
  db: Kysely<InferDatabase<S>>,
  schema: S,
  options?: CreateOrmOptions
): OrmWithModels<S> {
  const dialect = options?.dialect ?? "postgres"
  const models: Record<string, unknown> = {}
  for (const table of Object.keys(schema) as TableName<S>[]) {
    models[table] = createModel({ db, schema, table, softDelete: schema[table].softDelete !== false, dialect })
  }

  const orm = {
    db,
    zod: createZodSchema(schema),
    // shortcut: Transaction<DB> shares Kysely's query API; cast is safe.
    transaction: <R>(fn: (tx: OrmWithModels<S>) => Promise<R>) => {
      // D1 has no interactive transactions; run the callback directly.
      if (dialect === "d1") {
        return fn(createOrm(db, schema, { dialect: "d1", d1: options?.d1 }))
      }
      return db
        .transaction()
        .execute((trx) =>
          fn(
            createOrm(trx as unknown as Kysely<InferDatabase<S>>, schema, {
              dialect
            })
          )
        )
    },
    batch: async (queries: readonly Compilable[]) => {
      const compiled = queries.map((q) => q.compile())
      if (dialect === "d1") {
        if (!options?.d1) {
          throw new Error(
            'orm.batch() on D1 needs the raw binding: createOrm(db, schema, { dialect: "d1", d1: env.DB })'
          )
        }
        return options.d1.batch(
          compiled.map((c) => options.d1!.prepare(c.sql).bind(...c.parameters))
        )
      }
      return db.transaction().execute(async (trx) => {
        const out: unknown[] = []
        for (const c of compiled) out.push(await trx.executeQuery(c))
        return out
      })
    },
    ...models
  }

  return orm as unknown as OrmWithModels<S>
}
