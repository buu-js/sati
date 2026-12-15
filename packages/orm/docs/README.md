# sati-orm

A Prisma-like ORM for Postgres, SQLite, and Cloudflare D1, built on [Kysely](https://kysely.dev/). You define each table once as a Zod schema, and get type-safe queries, eager-loaded relations, atomic writes, transactions, and reusable Zod schemas for API validation.

## Install

The ORM is a thin layer over Kysely. Install it with its two peers, then add the driver for your engine.

```sh
pnpm add @buujs/sati-orm kysely zod
```

| Engine | Driver | Extra install |
| --- | --- | --- |
| Postgres (`pg`) | `pg` | `pnpm add pg` and `pnpm add -D @types/pg` |
| Postgres (postgres.js) | `postgres` | `pnpm add postgres kysely-postgres-js` |
| SQLite | `better-sqlite3` | `pnpm add better-sqlite3` and `pnpm add -D @types/better-sqlite3` |
| Cloudflare D1 | `kysely-d1` | `pnpm add kysely-d1` and `pnpm add -D @cloudflare/workers-types` |

## Quickstart

```ts
import { combine, createOrm, defineTable, many, relations, type InferDatabase } from "@buujs/sati-orm"
import { z } from "zod"
import { Kysely, PostgresDialect } from "kysely"
import { Pool } from "pg"

const user = defineTable({
  columns: { id: z.number().int(), name: z.string() }
})
const post = defineTable({
  columns: { id: z.number().int(), userId: z.number().int(), title: z.string() }
})

const schema = combine({
  user: relations(user, { posts: many(post, { from: "id", to: "userId" }) }),
  post
})

type DB = InferDatabase<typeof schema>
const db = new Kysely<DB>({ dialect: new PostgresDialect({ pool: new Pool() }) })
const orm = createOrm(db, schema)

const users = await orm.user.findMany({ include: { posts: true } })
```

## Guides

- [Schema](./schema.md) — define tables, columns, relations, indexes, checks, soft delete.
- [Querying](./querying.md) — `findMany`, `findOne`, `count`, `aggregate`, `groupBy`, filtering, relations.
- [Writing](./writing.md) — create, update, upsert, soft delete, scope, write pipeline, transactions, batch.
- [Migrations](./migrations.md) — DDL generation, schema evolution, `.sql` file bridge, and the `sati-orm` CLI.
- [Dialects](./dialects.md) — wiring Postgres, SQLite, and D1; column naming and type mapping.

## Key ideas

Three things shape the whole API. Read these once and the rest follows.

1. **The Zod schema is the single source of truth.** `columns` define the row shape; `InferDatabase<typeof schema>` derives the Kysely `Database` type from it, so query results and inputs can never drift from the database.

2. **TS column names are camelCase; database columns are snake_case.** A `userId` field becomes the `user_id` column automatically, in both DDL and queries. You write `userId` everywhere in TypeScript and never think about the physical name.

3. **Soft delete is on by default.** Every table gets a nullable `deletedAt` column unless you set `softDelete: false`. Reads hide soft-deleted rows, `remove` stamps the column, `restore` clears it, `destroy` hard-deletes.

## API surface

| Export | Purpose |
| --- | --- |
| `defineTable(def)` | Define one table; injects `deletedAt` unless `softDelete: false` |
| `relations(table, rels)` | Attach relations to a table, passed into `combine` |
| `many(table, opts)` / `one(table, opts)` | Declare a to-many / to-one relation |
| `combine(tables)` | Assemble tables into a schema; validates cross-table relations |
| `createOrm(db, schema, opts)` | Build the ORM: models, `transaction`, `batch`, `zod`, `db` |
| `createZodSchema(schema)` | Emit a `z.object` per model |
| `generateSql(schema, opts)` | Emit `CREATE TABLE` DDL from the schema (migration entry) |
| `diffSql(prev, next, opts)` | Emit `ALTER`/`CREATE`/`DROP` SQL between two schemas (migration entry) |
| `push(db, schema, opts)` | Apply the schema diff to a live DB, journaling it (migration entry) |
| `schemaSnapshot(schema)` | Normalize a schema into a JSON snapshot (migration entry) |
| `nextMigrationFile` / `writeMigrationFile` | Write ordered `.sql` migration files (migration entry) |
| `sati-orm` (bin) / `run(argv)` | `generate` and `migrate` commands over the bridge (cli entry) |
| `InferDatabase<S>` | Derive the Kysely `Database` type from the schema |

Rows marked "migration entry" are imported from `@buujs/sati-orm/migration`. The package root no longer exports them, so a D1 or Workers bundle stays free of `node:fs`. The "cli entry" row is imported from `@buujs/sati-orm/cli`, and the `sati-orm` binary runs those commands from a shell; see [Migrations](./migrations.md#cli).
