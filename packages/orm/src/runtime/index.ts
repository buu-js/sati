import type { CompiledQuery, Compilable, Kysely } from "kysely"
import { createModel, createUnit } from "./model"
import { createZodSchema } from "./zod"
import type { InferDatabase, OrmSchema, SqlDialect, TableName } from "../schema"
import type { BatchItem, D1Binding, OrmWithModels, Scope, WriteHooks } from "../types"

function isCompilable(item: BatchItem): item is Compilable {
  return typeof (item as Compilable).compile === "function"
}

function isCompiled(item: unknown): item is CompiledQuery {
  return typeof item === "object" && item !== null && "sql" in item && "parameters" in item
}

export interface CreateOrmOptions<Scoped extends string = never> {
  /** SQL dialect the runtime targets; gates Postgres-only array operators. Defaults to "postgres". */
  dialect?: SqlDialect
  /** Raw D1 binding (env.DB), required for `batch()` when dialect is "d1". */
  d1?: D1Binding
  /** Immutable values injected into every read and write (tenant scoping). */
  scope?: Record<Scoped, unknown>
  /** Write pipeline hooks. */
  hooks?: WriteHooks
}

export function createOrm<
  const S extends OrmSchema,
  const Scoped extends string = never
>(
  db: Kysely<InferDatabase<S>>,
  schema: S,
  options?: CreateOrmOptions<Scoped>
): OrmWithModels<S, Scoped> {
  const dialect = options?.dialect ?? "postgres"
  const models: Record<string, unknown> = {}
  for (const table of Object.keys(schema) as TableName<S>[]) {
    models[table] = createModel({
      db,
      schema,
      table,
      softDelete: schema[table].softDelete !== false,
      dialect,
      scope: options?.scope,
      hooks: options?.hooks,
      d1: options?.d1
    })
  }

  const orm = {
    db,
    zod: createZodSchema(schema),
    withScope: (scope: Scope) =>
      createOrm(db, schema, {
        dialect,
        d1: options?.d1,
        // A new scope overlays the base; per-key values from `scope` win.
        scope: { ...options?.scope, ...scope },
        hooks: options?.hooks
      }),
    // shortcut: Transaction<DB> shares Kysely's query API; cast is safe.
    transaction: <R>(fn: (tx: OrmWithModels<S, Scoped>) => Promise<R>) => {
      // D1 has no interactive transactions; run the callback directly.
      if (dialect === "d1") {
        return fn(
          createOrm(db, schema, {
            dialect: "d1",
            d1: options?.d1,
            scope: options?.scope,
            hooks: options?.hooks
          })
        )
      }
      return db
        .transaction()
        .execute((trx) =>
          fn(
            createOrm(trx as unknown as Kysely<InferDatabase<S>>, schema, {
              dialect,
              scope: options?.scope,
              hooks: options?.hooks
            })
          )
        )
    },
    batch: async (queries: readonly BatchItem[]) => {
      // A caller on D1 may already hold prepared statements; those have no
      // `.compile()` and go to D1.batch untouched.
      const prepared = queries.map((q) => {
        if (!isCompilable(q)) return q
        const compiled = q.compile()
        return options?.d1 ? options.d1.prepare(compiled.sql).bind(...compiled.parameters) : compiled
      })
      if (dialect === "d1") {
        if (!options?.d1) {
          throw new Error(
            'orm.batch() on D1 needs the raw binding: createOrm(db, schema, { dialect: "d1", d1: env.DB })'
          )
        }
        return options.d1.batch(prepared)
      }
      return db.transaction().execute(async (trx) => {
        const out: unknown[] = []
        for (const item of prepared) {
          if (!isCompiled(item)) {
            throw new Error("orm.batch() outside D1 only accepts Kysely queries (Compilable)")
          }
          out.push(await trx.executeQuery(item))
        }
        return out
      })
    },
    unit: () =>
      createUnit(db, schema, {
        dialect,
        scope: options?.scope,
        hooks: options?.hooks,
        d1: options?.d1
      }),
    ...models
  }

  return orm as unknown as OrmWithModels<S, Scoped>
}
