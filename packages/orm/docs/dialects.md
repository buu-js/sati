# Dialects

The same query code runs on Postgres, SQLite, and Cloudflare D1. Two things differ per setup: the Kysely driver you wire to the database, and the `dialect` you pass to `createOrm`.

```ts
const orm = createOrm(db, schema)                        // dialect: "postgres" (default)
const orm = createOrm(db, schema, { dialect: "sqlite" }) // local SQLite, Turso/libSQL
const orm = createOrm(db, schema, { dialect: "d1" })     // Cloudflare D1
```

`dialect` is `"postgres" | "sqlite" | "d1"`. The driver is a separate concern: `"postgres"` covers both `pg` and postgres.js, because both speak the same SQL.

Every example assumes `DB` comes from the schema: `type DB = InferDatabase<typeof schema>`.

## Postgres with `pg`

```ts
import { Kysely, PostgresDialect } from "kysely"
import { Pool } from "pg"

const db = new Kysely<DB>({
  dialect: new PostgresDialect({
    pool: new Pool({ connectionString: process.env.DATABASE_URL })
  })
})
const orm = createOrm(db, schema)
```

## Postgres with postgres.js

```ts
import { Kysely } from "kysely"
import { PostgresJsDialect } from "kysely-postgres-js"
import postgres from "postgres"

const db = new Kysely<DB>({
  dialect: new PostgresJsDialect({ postgres: postgres(process.env.DATABASE_URL) })
})
```

## SQLite with better-sqlite3

```ts
import { Kysely, SqliteDialect } from "kysely"
import Database from "better-sqlite3"

const db = new Kysely<DB>({
  dialect: new SqliteDialect({ database: new Database("app.db") })
})
const orm = createOrm(db, schema, { dialect: "sqlite" })
```

Turso / libSQL uses the same `dialect: "sqlite"`: wire `LibsqlDialect` from `@libsql/kysely-libsql` instead of `SqliteDialect`.

## Cloudflare D1

```ts
import { Kysely } from "kysely"
import { D1Dialect } from "kysely-d1"

export default {
  async fetch(request, env) {
    const db = new Kysely<DB>({ dialect: new D1Dialect({ database: env.DB }) })
    const orm = createOrm(db, schema, { dialect: "d1", d1: env.DB })
    return Response.json(await orm.user.findMany())
  }
}
```

Pass the raw binding (`d1: env.DB`) so `orm.batch` can reach D1's atomic primitive. D1 has no interactive transactions, so `transaction(fn)` becomes a no-op there; use `batch` for atomic multi-statement writes.

## Column naming

TypeScript columns are camelCase; the database stores snake_case. The mapping is automatic in both directions — DDL, queries, and results.

```ts
const post = defineTable({
  columns: { id: z.number().int(), userId: z.number().int(), publishedAt: z.date() }
})
```

`userId` becomes the `user_id` column, `publishedAt` becomes `published_at`. You write camelCase everywhere in TypeScript and never reference the physical name. The conversion is idempotent, so a name that already is snake_case stays unchanged.

Raw SQL through `orm.db` uses physical column names (`post.user_id`), because it bypasses the mapping.

## Column types per dialect

The zod type maps to a SQL type. Postgres uses native types; SQLite/D1 fall back to `text`/`integer`.

| zod | Postgres | SQLite / D1 |
| --- | --- | --- |
| `z.number().int()` | `integer` | `integer` |
| `z.number()` | `numeric` | `real` |
| `z.bigint()` | `bigint` | `integer` |
| `z.string()` | `text` | `text` |
| `z.string().uuid()` | `uuid` | `text` |
| `z.boolean()` | `boolean` | `integer` |
| `z.date()` | `timestamptz` | `integer` |
| `z.object()` / `z.record()` | `jsonb` | `text` |
| arrays | element type + `[]` | `text` (JSON-encoded) |

## Value encoding on SQLite / D1

SQLite has no native `date` or `boolean`. The ORM converts them transparently on `"sqlite"` and `"d1"`:

- `Date` is stored as integer milliseconds since epoch, read back as `Date`.
- `true` / `false` is stored as `1` / `0`, read back as booleans.
- Arrays and `z.object()` / `z.record()` columns are stored as JSON text, encoded on write and parsed on read.

You always work with `Date`, `boolean`, arrays, and objects in TypeScript. Postgres needs no conversion and stores natives directly.

Raw `orm.db` / Kysely queries bypass this mapping. Name physical (snake_case) columns and JSON-encode array values yourself there.

## Array operators per engine

`has`, `hasEvery`, and `hasSome` compile to native Postgres operators (`ANY`, `@>`, `&&`) or to SQLite `json_each` over the JSON text column.

```ts
const rows = await orm.post.findMany({ where: { tags: { has: "typescript" } } })
```

`d1` compiles the same SQL as `sqlite`; `postgres` uses the native operators.