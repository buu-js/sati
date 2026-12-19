# @buujs/sati-orm

A Prisma-like ORM for Postgres, SQLite, and Cloudflare D1, built on top of [Kysely](https://kysely.dev/). Define your models once as Zod schemas and get type-safe queries, eager-loaded relations, transactions, and reusable Zod schemas for API validation.

## Install

The ORM is a thin layer over Kysely: install it with its two peers, then add the driver for your engine.

```sh
pnpm add @buujs/sati-orm kysely zod
```

| Engine                 | Driver package   | Extra install                                                |
| ---------------------- | ---------------- | ------------------------------------------------------------ |
| Postgres (`pg`)        | `pg`             | `pnpm add pg` and `pnpm add -D @types/pg`                    |
| Postgres (postgres.js) | `postgres`       | `pnpm add postgres kysely-postgres-js`                       |
| SQLite                 | `better-sqlite3` | `pnpm add better-sqlite3` and `pnpm add -D @types/better-sqlite3` |
| Cloudflare D1          | `kysely-d1`      | `pnpm add kysely-d1` and `pnpm add -D @cloudflare/workers-types` |

Full wiring for each driver is in [Dialects](#dialects).

## Define the schema

Columns are Zod schemas — the single source of truth. `InferDatabase` derives the Kysely `Database` type from them, so the row types can never drift. Relations are declared per model with the parent key (`from`) and the child foreign key (`to`).

Define one table per `defineTable(...)` call, attach relations with `relations(user, { posts: many(post, ...) })`, then assemble with `combine({ user, post, ... })`; the object keys become the table names. Relations reference the other table objects directly, so `to` / `from` are type-checked against their real columns. Soft delete is on by default — each table gets a nullable `deletedAt` column unless you set `softDelete: false`.

Beyond `columns` and `relations`, each model can carry `columnsMeta` (database-level column facts: primary key, unique, auto-increment, index, type/default overrides), `primaryKey` (composite), `indexes` (composite, expression, and partial indexes), `checks` (table-level `CHECK` constraints), and `defaults` (columns the database fills on insert). The full DDL surface — including expression indexes, partial indexes, and `CHECK` constraints — is documented in [Generate SQL from the schema](#generate-sql-from-the-schema).

```ts
import {
  combine,
  createOrm,
  relations,
  defineTable,
  many,
  one,
  type InferDatabase
} from "@buujs/sati-orm"
import { z } from "zod"
import { Kysely, PostgresDialect } from "kysely"
import { Pool } from "pg"

const user = defineTable({
  columns: { id: z.number().int(), name: z.string() }
})
const post = defineTable({
  columns: { id: z.number().int(), user_id: z.number().int(), title: z.string() }
})
const profile = defineTable({
  columns: { id: z.number().int(), user_id: z.number().int(), email: z.string() }
})
const comment = defineTable({
  columns: { id: z.number().int(), post_id: z.number().int(), body: z.string() }
})

const schema = combine({
  user: relations(user, {
    posts: many(post, { from: "id", to: "user_id" }),
    profile: one(profile, { from: "id", to: "user_id" })
  }),
  post: relations(post, {
    comments: many(comment, { from: "id", to: "post_id" })
  }),
  profile,
  comment
})

type DB = InferDatabase<typeof schema>
const db = new Kysely<DB>({ dialect: new PostgresDialect({ pool: new Pool() }) })
const orm = createOrm(db, schema)
```

## Query

`findMany` and `findOne` accept `select`, `where`, `include`, `orderBy`, `limit` and `offset`. Every argument is fully type-checked against the schema. `count` returns the number of matching rows.

```ts
// where with Prisma-like operators: equality, in, notIn, gt/gte/lt/lte,
// contains/startsWith/endsWith (strings), plus AND / OR / NOT logic.
// array columns add has / hasEvery / hasSome.
const users = await orm.user.findMany({
  where: { id: { in: [1, 2, 3] }, name: { contains: "a" } },
  limit: 10
})

// filter parents by whether their relation matches: some / every / none
const withPosts = await orm.user.findMany({
  where: { posts: { some: { title: "a1" } } }
})

// select narrows columns, include eager-loads relations
const rows = await orm.user.findMany({
  select: { name: true },
  include: { posts: { include: { comments: true } } }
})

const user = await orm.user.findOne({ where: { id: 1 }, include: { posts: true } })

// sort by one column or many (later entries break ties), at root or on a relation
const sorted = await orm.user.findMany({
  orderBy: [{ name: "asc" }],
  include: { posts: { orderBy: { title: "desc" } } }
})

// count matching rows without loading them
const total = await orm.user.count({ where: { name: { contains: "a" } } })

// distinct column values, and keyset cursor pagination
const teams = await orm.user.findMany({ distinct: ["team"] })
const page = await orm.user.findMany({
  orderBy: { id: "asc" },
  cursor: { id: 100 }, // rows after id 100
  limit: 20
})

// aggregate columns over matching rows, or group them
const stats = await orm.post.aggregate({
  where: { user_id: 1 },
  _count: { _all: true },
  _sum: { views: true },
  _avg: { views: true },
  _min: { views: true },
  _max: { views: true }
})

const perUser = await orm.post.groupBy({
  by: ["user_id"],
  _count: { _all: true },
  _sum: { views: true },
  orderBy: { user_id: "asc" }
})
```

### Relations

- `many(...)` loads an array of children.
- `one(...)` loads a single child or `null`.
- Nested includes recurse to any depth.
- Children are loaded with one batched `IN` query per relation level (no N+1), then merged in memory.
- A relation accepts a `where` to filter its children, combinable with `select`/`include`, at any depth.

```ts
const rows = await orm.user.findMany({
  where: { name: "alice" },
  include: {
    posts: {
      where: { title: { contains: "a" } }, // filter this relation's children
      include: { comments: { where: { body: "c1" } } }
    }
  }
})
```

## Writes

`create`, `createMany`, `update`, `remove`, `restore`, and `destroy` all return the affected rows.

```ts
const user = await orm.user.create({ data: { name: "alice" } }) // omit db defaults

// nested create: children written in the same transaction, FK filled automatically.
// create recurses to any depth; createMany bulk-inserts; connect re-parents rows.
const withPosts = await orm.user.create({
  data: {
    name: "alice",
    posts: { create: [{ title: "p1", comments: { create: [{ body: "c1" }] } }] }
  }
})
const connectExisting = await orm.user.create({
  data: { name: "bob", posts: { connect: [{ id: 1 }, { id: 2 }] } }
})

// disconnect specific children or all (sets the foreign key to null)
await orm.user.create({
  data: {
    name: "carol",
    posts: { connect: [{ id: 1 }, { id: 2 }], disconnect: [{ id: 2 }] }
  }
})
await orm.user.create({
  data: { name: "dave", posts: { connect: [{ id: 1 }], disconnectAll: true } }
})

const users = await orm.user.createMany({ data: [{ name: "b" }, { name: "c" }] })
const updated = await orm.user.update({ where: { id: 1 }, data: { name: "renamed" } })
const removed = await orm.user.remove({ where: { id: 1 } }) // soft delete (see below)
const restored = await orm.user.restore({ where: { id: 1 } }) // undo soft delete
const gone = await orm.user.destroy({ where: { id: 1 } }) // hard delete

// atomic field updates, computed in the database
const bumped = await orm.user.update({
  where: { id: 1 },
  data: { views: { increment: 1 } }
})

// insert or update on a unique constraint
const upserted = await orm.user.upsert({
  on: "email",
  data: { email: "a@x.com", name: "alice" },
  update: { name: "alice" } // optional; defaults to the whole data
})
```

Columns the database fills on insert (serial primary keys, `created_at` defaults) are declared with `defaults` and left out of `create`/`createMany` input, so the type doesn't force you to fabricate an `id`. `update` data is a partial column set whose values can be plain or atomic (`increment`/`decrement`/`multiply`/`divide`).

### Soft delete

Soft delete is on by default. Every table gets a nullable `deletedAt` column, omitted from `create` input. Reads filter soft-deleted rows out automatically (including loaded relations), `remove` stamps the column, `restore` clears it, and `destroy` hard-deletes regardless. Set `softDelete: false` on a table to disable it.

```ts
const user = defineTable({
  columns: { id: z.number().int(), name: z.string() },
  defaults: ["id"]
})
const post = defineTable({
  columns: { id: z.number().int(), user_id: z.number().int(), title: z.string() },
  defaults: ["id"]
})
const schema = combine({
  user: relations(user, { posts: many(post, { from: "id", to: "user_id" }) }),
  post
})

await orm.user.remove({ where: { id: 1 } }) // sets deletedAt, row hidden from reads
await orm.user.restore({ where: { id: 1 } }) // clears deletedAt, row visible again

// reveal soft-deleted rows when needed (e.g. an admin restore screen)
const trashed = await orm.user.findMany({ includeDeleted: true })

// opt a table out of soft delete (no deletedAt column)
const auditLog = defineTable({
  columns: { id: z.number().int(), body: z.string() },
  softDelete: false
})
```

The `includeDeleted` flag works on `findMany`, `findOne`, `count`, `aggregate`, and `groupBy`. It is ignored when soft delete is disabled for a table.

`deletedAt` is `timestamptz` (nullable) in Postgres, typed as `Date | null`. `null` means active; a timestamp means deleted at that moment.

## Multi-tenancy with scope

A `scope` is a set of values the orm injects into every query. Each scoped key becomes a read filter, a write stamp, and an upsert guard, so a tenant value binds a whole request to one tenant. Scope keys are optional on `create`/`createMany`/`upsert` input, and the orm always wins if a caller passes one.

```ts
// build once, outside any request
const base = createOrm(db, schema, { dialect: "d1", d1: env.DB })

// per request: bind this request's tenant
const orm = base.withScope({ organizationId })

await orm.patient.create({ data: { name: "alice" } }) // organizationId stamped, not in input
await orm.patient.findMany({})                        // filtered to this tenant
```

You can also pass `scope` straight to `createOrm`. `withScope` returns a new orm that shares the same database and hooks but binds a fresh scope, so one base orm can serve any number of requests without leaking tenants between them. Read the scope at `withScope` time; never mutate one shared orm's scope across requests.

Scope is also enforced on `upsert`'s conflict path, so a tenant cannot overwrite another tenant's row through a shared unique key.

```ts
const conflicted = await orm.patient.upsert({
  on: "code",
  data: { name: "alice", code: "P-100" } // code collides with another tenant
})
// undefined: the guard blocked the cross-tenant update
```

## Write pipeline

Writes can be extended with two optional hooks. `beforeWrite` returns statements that join the write's atomic unit, ordered around it. `afterWrite` runs after the unit commits, for side effects only. A common use is an audit log that must land in the same unit as the write.

`beforeWrite` receives `{ table, operation, data, where, meta, scope }`. Return a bare statement or array to run it **after** the main write (an audit row for a create or update), or `{ before, after }` to place statements on either side. `before` runs first, so a hard `destroy` can still write its audit row while the row exists. `meta` is whatever the caller passed as `meta` on the write, so per-call facts like an outbox id reach the hook without becoming a column.

```ts
const orm = createOrm(db, schema, {
  dialect: "d1",
  d1: env.DB,
  hooks: {
    beforeWrite: ({ table, operation, data, where, meta, scope }) => {
      const rowId = (data as { id?: string }).id ?? (where as { id?: string })?.id
      const insert = orm.db
        .insertInto("activity_log")
        .values({ table, operation, rowId, outboxId: meta?.outboxId ?? null, organizationId: scope.organizationId })
      return operation === "destroy" ? { before: insert } : insert
    },
    afterWrite: ({ rows }) => {
      // rows are the written rows; fire notifications, etc.
    }
  }
})
```

`beforeWrite` runs for every write, including each parent and child row of a nested `create`, and for `update`, `remove`, `restore`, and `destroy` (with `where` filled in). The statements join the same atomic unit as the write: `D1.batch` on D1, one transaction elsewhere. On D1 the returned rows are only available after the batch commits, so if a hook needs the new id, compute it in the app before the write rather than reading it back in `beforeWrite`.

`afterWrite` is for non-database side effects that may fail on their own. Do not put the audit log there: on D1 the write has already committed, so a hook failure would leave the write in and the log out.

### Unique violations

A write that violates a unique constraint throws a `UniqueViolation`, a typed error stable across Postgres, SQLite, and D1. Match on `err.kind` or `instanceof` instead of parsing engine-specific messages.

```ts
import { UniqueViolation } from "@buujs/sati-orm"

try {
  await orm.user.create({ data: { email: "taken@x.com" } })
} catch (err) {
  if (err instanceof UniqueViolation) {
    // 409 Conflict
  }
}
```

## Transactions

There are three primitives: `transaction`, a callback-based transaction; `batch`, a list of raw Kysely statements run atomically; and `unit`, a queue of model writes run atomically. They exist because the three engines disagree on what "atomic" means.

| Engine            | `transaction(fn)`                          | `batch(queries)`              | `unit()`                      |
| ----------------- | ------------------------------------------ | ----------------------------- | ----------------------------- |
| Postgres          | real `db.transaction()`                    | one `db.transaction()`        | one `db.transaction()`        |
| SQLite            | real `db.transaction()`                    | one `db.transaction()`        | one `db.transaction()`        |
| Cloudflare D1     | no-op (each write auto-commits)            | `env.DB.batch([...])` (atomic) | `env.DB.batch([...])` (atomic) |

The design: `transaction` is the natural fit for Postgres and SQLite, which support interactive transactions. D1 has none — it only offers `env.DB.batch`, which runs a list of prepared statements in one SQLite transaction. So `transaction` falls back to a no-op on D1, and `batch` and `unit` are the primitives that are atomic everywhere.

### `transaction`

```ts
await orm.transaction(async (tx) => {
  const user = await tx.user.findOne({ where: { id: 1 } })
  // tx also exposes the raw Kysely transaction for writes
  await tx.db.insertInto("post").values({ user_id: 1, title: "draft" }).execute()
})
```

On Postgres and SQLite this wraps the callback in a real `db.transaction()`: if the callback throws, every write rolls back. On D1 the wrapper is skipped, so each write commits independently and a throw mid-way leaves earlier writes in place. Use `batch` there.

### `batch`

`batch` takes Kysely query builders (anything with `.compile()`), compiles them into `{ sql, parameters }`, and runs them atomically: one `env.DB.batch` call on D1, one transaction on Postgres and SQLite.

```ts
// Postgres or SQLite — runs in one transaction, rolls back together.
const results = await orm.batch([
  orm.db.insertInto("user").values({ name: "alice" }),
  orm.db.insertInto("post").values({ user_id: 1, title: "hello" })
])

// Cloudflare D1 — needs the raw binding to reach env.DB.batch.
const orm = createOrm(db, schema, { dialect: "d1", d1: env.DB })
const results = await orm.batch([
  orm.db.insertInto("user").values({ name: "alice" }),
  orm.db.insertInto("post").values({ user_id: 1, title: "hello" })
])
```

The result is one entry per query; its shape is engine-specific (`D1Result` on D1, `QueryResult` on the others), so it is typed as `unknown[]`. `batch` on D1 throws if you did not pass `d1` in `createOrm`.

### `unit`

`unit` collects model writes and runs them all in one atomic unit on `commit()`. Unlike `batch`, which takes raw Kysely queries, `unit` writes go through the full model pipeline: scope is stamped, columns are encoded, and write hooks fire.

```ts
const unit = orm.unit()
unit.user.create({ data: { name: "alice" } })
unit.post.createMany({
  data: [
    { user_id: 1, title: "p1" },
    { user_id: 1, title: "p2" }
  ]
})
unit.user.update({ where: { id: 1 }, data: { name: "renamed" } })

const results = await unit.commit()
```

Queued methods are `create`, `createMany`, `upsert`, `update`, `remove`, `restore`, and `destroy`. Nothing runs until `commit()`. `commit()` returns one entry per queued write, in queue order, each an array of that write's returned rows. On D1 the unit maps to one `env.DB.batch`, so a unit of more than one write needs `d1: env.DB` in `createOrm`; on Postgres and SQLite it maps to one transaction. A failure aborts every write.

Writes are deferred, so a result from one write cannot feed the next. Read any id or value you need up front. Nested relation writes are not queued: each child row must be its own `unit.<table>.create` or `createMany`.

## Migrations

Migration helpers live in their own entry point, `@buujs/sati-orm/migration`. Keeping them off the root import keeps `node:fs` out of the runtime bundle, which matters for Cloudflare D1 deployments.

`sati-orm` writes plain `.sql` migration files, one per schema change, plus a JSON snapshot beside each. `nextMigrationFile` diffs the current schema against the snapshot and returns the next file (or `null` when nothing changed); `writeMigrationFile` writes the `.sql` and its snapshot. Any tool that reads ordered `.sql` files and splits on `;` applies them (wrangler d1, node-pg-migrate, a CI step). No drizzle-kit `meta/` files, no `--> statement-breakpoint`.

```ts
import { combine, defineTable } from "@buujs/sati-orm"
import { nextMigrationFile, writeMigrationFile } from "@buujs/sati-orm/migration"
import { z } from "zod"

const user = defineTable({
  columns: { id: z.number().int(), email: z.string() },
  columnsMeta: { id: { primaryKey: true } },
  softDelete: false
})
const schema = combine({ user })

const next = await nextMigrationFile("./migrations", schema, { dialect: "sqlite" })
if (next) await writeMigrationFile("./migrations", next) // 0000_sqlite.sql + .json
```

`readMigrationFolder(dir)` returns the ordered `.sql` names and the latest snapshot, so a generation step can diff against what is already on disk.

### CLI

The same bridge ships as a binary, so a schema change is one command instead of a script in your repo. It runs on plain Node 20 or newer; Bun is optional. The CLI imports your schema module and reads its `schema` export (or the default export), so there is no config file and no schema format of its own. A JavaScript schema loads as-is. A TypeScript schema needs a runner that strips types, because the package carries no compiler.

```sh
sati-orm migrate  --schema ./src/schema.ts --dialect sqlite    # writes migrations/0000_sqlite.sql
sati-orm migrate  --schema ./src/schema.ts --dialect sqlite    # prints "no migration written"
sati-orm generate --schema ./src/schema.ts --dialect postgres  # prints the CREATE DDL
```

The install puts the binary in `node_modules/.bin`, which `package.json` scripts, `pnpm sati-orm`, and `npm exec sati-orm` all resolve, so you never type `npx`. Pass a `.js` schema instead of `.ts` and nothing else changes.

`migrate --dir <dir>` (default `./migrations`) diffs the schema against the latest snapshot in that folder and writes the next `.sql` plus its snapshot. `generate --out <file>` writes the DDL instead of printing it. Dialects are `postgres` (default), `sqlite`, and `d1`.

TypeScript needs type stripping on top of that, on by default from Node 23 and behind `--experimental-strip-types` from 22.6. Node's stripping does not resolve extensionless imports, so import `./other.ts` with its extension. On Node 20 or 21, run the same binary through `tsx` or `bun`.

## Generate SQL from the schema

`generateSql(schema, { dialect })` emits the `CREATE TABLE` DDL (with indexes and foreign keys) directly from the schema, the way drizzle-kit generates migrations from its schema. Columns are zod types; `columnsMeta` and `relations` carry the database facts zod cannot express: primary key, unique, auto-increment, index, type/default overrides, and foreign keys.

```ts
import { combine, relations, defineTable, many } from "@buujs/sati-orm"
import { generateSql } from "@buujs/sati-orm/migration"
import { z } from "zod"

const user = defineTable({
  columns: { id: z.number().int(), email: z.string().nullable(), name: z.string() },
  columnsMeta: {
    id: { primaryKey: true, autoIncrement: true },
    email: { unique: true },
    name: { index: true }
  },
  defaults: ["id"]
})
const post = defineTable({
  columns: { id: z.number().int(), user_id: z.number().int(), title: z.string() },
  columnsMeta: { id: { primaryKey: true, autoIncrement: true } },
  defaults: ["id"]
})

const schema = combine({
  user: relations(user, {
    posts: many(post, { from: "id", to: "user_id", onDelete: "cascade" })
  }),
  post
})

const postgres = generateSql(schema)                        // dialect "postgres"
const sqlite = generateSql(schema, { dialect: "sqlite" })  // for SQLite and D1
```

`columnsMeta` keys are type-checked against the model's columns, so a typo is a compile error. A column without metadata maps to the default SQL type for its zod type. Column options:

| Option          | Effect                                             |
| --------------- | -------------------------------------------------- |
| `primaryKey`    | Adds `primary key`                                  |
| `unique`        | Adds `unique`                                       |
| `autoIncrement` | `serial` (pg) / `integer primary key autoincrement` (sqlite) |
| `type`          | Overrides the derived SQL type, e.g. `"varchar(255)"` |
| `default`       | SQL `default` expression, e.g. `"now()"`            |
| `notNull`       | Overrides the nullability derived from zod           |
| `index`         | Creates an index (string = name, true = derived name) |

Foreign keys come from relations: a relation declared on the parent (`posts` on `user`, `from: "id"`, `to: "user_id"`) emits `foreign key ("user_id") references "user" ("id")` on the child table. `onDelete` / `onUpdate` set the FK action. Tables are ordered so referenced tables are created first. Cyclic foreign keys (two tables referencing each other) work on both dialects: Postgres emits the cyclic FK as a trailing `ALTER TABLE`, SQLite inlines it because it accepts forward references.

Composite primary keys and composite indexes are declared at the model level:

```ts
const s = combine({
  membership: defineTable({
    columns: { user_id: z.number().int(), group_id: z.number().int(), role: z.string() },
    primaryKey: ["user_id", "group_id"],
    indexes: [{ columns: ["group_id", "user_id"], unique: true, name: "group_user" }]
  })
})
```

`primaryKey` keys and each `indexes[].columns` entry are type-checked against the columns, so a typo is a compile error.

### Expression and partial indexes

Beyond plain multi-column indexes, an `IndexDef` can carry a raw SQL expression and a partial-index predicate:

| Field        | Effect                                                        |
| ------------ | ------------------------------------------------------------- |
| `columns`    | Column names, quoted as identifiers, in index order           |
| `expression` | Raw SQL appended after the columns, e.g. `"lower(code)"`      |
| `where`      | Raw predicate for a partial index, e.g. `"deleted_at is null"` |
| `unique`     | Marks a `UNIQUE` index                                         |
| `name`       | Index name; derived from `<table>_<columns>_idx` if omitted    |

```ts
const catalog = combine({
  catalog: defineTable({
    columns: {
      id: z.number().int(),
      org_id: z.string(),
      code: z.string().nullable(),
      name: z.string(),
      archived_at: z.date().nullable()
    },
    columnsMeta: { id: { primaryKey: true, autoIncrement: true } },
    softDelete: false,
    indexes: [
      {
        // Unique per org, case-insensitive, but only for non-archived rows.
        name: "catalog_code",
        columns: ["org_id"],
        expression: "lower(code)",
        where: "code is not null and archived_at is null",
        unique: true
      },
      // Plain partial index: only index rows that have a code.
      { columns: ["code"], where: "code is not null", name: "catalog_code_plain" }
    ]
  })
})

generateSql(catalog) // emits, on both postgres and sqlite:
// create unique index "catalog_code" on "catalog" ("org_id", lower(code))
//   where code is not null and archived_at is null;
// create index "catalog_code_plain" on "catalog" ("code") where code is not null;
```

The structural parts are portable: partial-index `WHERE` and the `ON (cols, expr)` syntax are identical in Postgres and SQLite/D1. Only the expression body is dialect-coupled, because it is raw SQL. `lower(code)` exists in both engines, but `json_extract(...)` (SQLite) and `->>` (Postgres) do not. Stick to functions both engines share (`lower`, `upper`, `abs`, `length`, `coalesce`) if one schema must target both. If you need a different expression per dialect, declare two indexes or generate dialect-specific SQL and merge it yourself. An expression-only index (empty `columns`) should set `name` explicitly.

### CHECK constraints

Table-level `CHECK` constraints go on the model under `checks`. The expression is raw boolean SQL.

```ts
const sale = combine({
  sale: defineTable({
    columns: {
      id: z.number().int(),
      total: z.number().int(),
      subtotal: z.number().int(),
      discount: z.number().int()
    },
    columnsMeta: { id: { primaryKey: true, autoIncrement: true } },
    checks: [
      { name: "sale_total_agrees", expr: "total = subtotal - discount" },
      { expr: "total >= 0" }
    ]
  })
})

generateSql(sale) // emits, inside create table:
// constraint "sale_total_agrees" check (total = subtotal - discount),
// check (total >= 0)
```

A named check renders as `constraint "name" check (expr)`; an unnamed one as `check (expr)`. Naming is optional but recommended: the diff layer needs the name to emit a correct `drop constraint`, and unnamed checks fall back to a derived `<table>_check` name on drop. As with index expressions, the expression body is raw SQL and must be portable if the schema targets both dialects.

## Evolve the schema

`diffSql(prev, next)` and `push(db, schema)` give you drizzle-kit-style schema evolution from the assembled schema. `diffSql` compares two schemas (or two snapshots) and emits the `CREATE` / `ALTER` / `DROP` statements that turn one into the other. `push` applies that diff directly to a live database and journals the result, so the next `push` only applies what changed.

```ts
import { combine, defineTable } from "@buujs/sati-orm"
import { diffSql, push, schemaSnapshot } from "@buujs/sati-orm/migration"
import { z } from "zod"

const v1 = combine({
  user: defineTable({ columns: { id: z.number().int(), name: z.string() } })
})

const v2 = combine({
  user: defineTable({
    columns: { id: z.number().int(), name: z.string(), email: z.string().nullable() }
  })
})

const sql = diffSql(v1, v2)
// alter table "user" add column "email" text;

await push(db, v1)          // creates the full schema, journals it
await push(db, v2)          // applies just the email column add, re-journals
await push(db, v2)          // no-op: nothing changed
```

`push` keeps the last-applied schema in a single-row table named `_sati_schema`. On first run it creates that table and the full schema; on later runs it diffs against the journal. It is idempotent.

What the diff handles:

| Change                | Postgres                                  | SQLite / D1         |
| --------------------- | ----------------------------------------- | ------------------- |
| add / drop table      | `CREATE` / `DROP TABLE`                   | same                |
| add / drop column     | `ADD` / `DROP COLUMN`                     | same                |
| column type change    | `ALTER COLUMN ... TYPE`                   | throws (needs rebuild) |
| nullability change    | `SET` / `DROP NOT NULL`                   | throws (needs rebuild) |
| default change        | `SET` / `DROP DEFAULT`                    | throws (needs rebuild) |
| add / drop index      | `CREATE` / `DROP INDEX`                   | same                |
| change index body     | `DROP INDEX` then `CREATE INDEX`          | same                |
| add / drop check      | `ADD` / `DROP CONSTRAINT`                 | throws (needs rebuild) |
| add / drop foreign key| `ADD` / `DROP CONSTRAINT`                 | same                |
| primary key change    | `DROP` / `ADD` constraint                 | same                |
| unique change         | `ADD` / `DROP CONSTRAINT`                 | same                |

SQLite cannot alter a column's type, nullability, or default in place, so those changes throw a clear error rather than emit broken SQL. Column renames are not detected; they read as a drop plus an add.

## Dialects

The ORM is engine-agnostic: the same query code runs on Postgres, SQLite, and Cloudflare D1. Two things differ per setup: the Kysely driver you wire to the database, and the `dialect` you pass to `createOrm` so the SQL compiles correctly for that engine.

```ts
const orm = createOrm(db, schema)                        // dialect: "postgres" (default)
const orm = createOrm(db, schema, { dialect: "sqlite" }) // local SQLite, Turso/libSQL
const orm = createOrm(db, schema, { dialect: "d1" })     // Cloudflare D1
```

`dialect` is `"postgres" | "sqlite" | "d1"`. The driver is a separate concern: `"postgres"` covers both `pg` and postgres.js, because both speak the same SQL.

Every example below assumes `DB` comes from the schema, as in [Define the schema](#define-the-schema):

```ts
type DB = InferDatabase<typeof schema>
```

### Postgres with `pg`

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

### Postgres with postgres.js

```ts
import { Kysely } from "kysely"
import { PostgresJsDialect } from "kysely-postgres-js"
import postgres from "postgres"

const db = new Kysely<DB>({
  dialect: new PostgresJsDialect({ postgres: postgres(process.env.DATABASE_URL) })
})
const orm = createOrm(db, schema)
```

### SQLite with better-sqlite3

```ts
import { Kysely, SqliteDialect } from "kysely"
import Database from "better-sqlite3"

const db = new Kysely<DB>({
  dialect: new SqliteDialect({ database: new Database("app.db") })
})
const orm = createOrm(db, schema, { dialect: "sqlite" })
```

Turso / libSQL uses the same `dialect: "sqlite"`: wire the `LibsqlDialect` from `@libsql/kysely-libsql` instead of `SqliteDialect`.

### Cloudflare D1

```ts
import { Kysely } from "kysely"
import { D1Dialect } from "kysely-d1"

export default {
  async fetch(request, env) {
    const db = new Kysely<DB>({ dialect: new D1Dialect({ database: env.DB }) })
    const orm = createOrm(db, schema, { dialect: "d1", d1: env.DB })
    const rows = await orm.user.findMany({ where: { active: true } })
    return Response.json(rows)
  }
}
```

Pass the raw binding (`d1: env.DB`) so `orm.batch` can reach D1's native atomic primitive.

D1 has no interactive transactions: every statement auto-commits. So `dialect: "d1"` skips the `db.transaction()` wrapper — both `orm.transaction(fn)` and nested `create` run their writes one statement at a time, without atomicity. For atomic multi-statement writes on D1, use `orm.batch`, which maps to `env.DB.batch` (see [Transactions](#transactions)).

### Array operators per engine

`has`, `hasEvery`, and `hasSome` compile to native Postgres operators (`ANY`, `@>`, `&&`) or to SQLite `json_each` over the JSON text column. `d1` compiles the same SQL as `sqlite`; `postgres` (both `pg` and postgres.js) uses the native operators.

## Zod

`orm.zod` (or the standalone `createZodSchema(schema)`) returns a `z.object` per model, reusable in ORPC procedures, react-hook-form resolvers, or any other runtime validator. Relations are included: `many` becomes an optional array, `one` becomes an optional nullable object, and nesting recurses via `z.lazy`, so cyclic relations work.

```ts
orm.zod.user.parse(input)
// accepts scalars only, or full nested data:
// { id: number; name: string; posts?: Post[]; profile?: Profile | null }
const zod = createZodSchema(schema) // same, without an orm instance
zod.post.parse(input)
```

Scalar columns are required. Relation fields are optional so the same schema validates both input (create/update payloads, scalars only) and output (query results with `include`).

## API

| Export                      | Purpose                                               |
| --------------------------- | ----------------------------------------------------- |
| `defineTable(def)`     | Define one table; injects `deletedAt` unless `softDelete: false` |
| `relations(table, rels)`| Attach relations to a table (pass the result into `combine`) |
| `many(table, opts)` / `one(table, opts)` | Declare a to-many / to-one relation to another table object |
| `combine(tables)`            | Assemble tables into a schema; validates cross-table relations |
| `createOrm(db, schema, opts)` | Build the ORM: models, `transaction`, `batch`, `unit`, `zod`, `db`, `withScope` |
| `createOrm(db, schema, { scope })` | Bind a scope at creation; scope keys become optional on writes |
| `orm.withScope(scope)`      | Derive an orm bound to a fresh scope, sharing db and hooks |
| `orm.beforeWrite` / `orm.afterWrite` hooks | Extend writes: `beforeWrite` statements join the atomic unit, `afterWrite` runs post-commit |
| `UniqueViolation`           | Typed error thrown on a unique-constraint violation |
| `createZodSchema(schema)`   | Emit a `z.object` per model                           |
| `orm.transaction(fn)`       | Run `fn` in a transaction (real on pg/sqlite, no-op on D1) |
| `orm.batch(queries)`        | Run Kysely queries atomically (`D1.batch` on D1, a transaction elsewhere) |
| `orm.unit()`                | Queue model writes and run them in one atomic unit on `commit()` |
| `generateSql(schema, opts)` | Emit `CREATE TABLE` DDL from the schema (migration entry) |
| `diffSql(prev, next, opts)` | Emit `ALTER`/`CREATE`/`DROP` SQL between two schemas (migration entry) |
| `push(db, schema, opts)`    | Apply the schema diff to a live DB, journaling it (migration entry) |
| `schemaSnapshot(schema)`    | Normalize a schema into a JSON snapshot (migration entry) |
| `InferDatabase<S>`          | Derive the Kysely `Database` type from the schema     |

| `InferDatabase<S>["model"]` | The row type of one model                             |

`generateSql`, `diffSql`, `push`, `schemaSnapshot`, and `splitStatements` are imported from `@buujs/sati-orm/migration`, not from the package root.

## Performance

- Root `select` pushes requested columns to SQL.
- Relations load via one `IN` query per level, never N+1.
- `limit` / `offset` are pushed to SQL.
