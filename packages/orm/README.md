# @buujs/sati-orm

A Prisma-like ORM for Postgres, built on top of [Kysely](https://kysely.dev/). Define your models once as Zod schemas and get type-safe queries, eager-loaded relations, transactions, and reusable Zod schemas for API validation.

## Install

```sh
pnpm add @buujs/sati-orm kysely zod pg
```

## Define the schema

Columns are Zod schemas — the single source of truth. `InferDatabase` derives the Kysely `Database` type from them, so the row types can never drift. Relations are declared per model with the parent key (`from`) and the child foreign key (`to`).

```ts
import { defineSchema, createOrm, type InferDatabase } from "@buujs/sati-orm"
import { z } from "zod"
import { Kysely, PostgresDialect } from "kysely"
import { Pool } from "pg"

const schema = defineSchema({
  user: {
    columns: { id: z.number().int(), name: z.string() },
    relations: {
      posts: { table: "post", type: "many", from: "id", to: "user_id" },
      profile: { table: "profile", type: "one", from: "id", to: "user_id" }
    }
  },
  post: {
    columns: { id: z.number().int(), user_id: z.number().int(), title: z.string() },
    relations: {
      comments: { table: "comment", type: "many", from: "id", to: "post_id" }
    }
  },
  profile: {
    columns: { id: z.number().int(), user_id: z.number().int(), email: z.string() }
  },
  comment: {
    columns: { id: z.number().int(), post_id: z.number().int(), body: z.string() }
  }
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

- `type: "many"` loads an array of children.
- `type: "one"` loads a single child or `null`.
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

Pass `softDelete` as the column name. Every model must declare that column as a nullable timestamp. Reads filter soft-deleted rows out automatically (including loaded relations), `remove` stamps the column, `restore` clears it, and `destroy` hard-deletes regardless.

```ts
const schema = defineSchema(
  {
    user: {
      columns: {
        id: z.number().int(),
        name: z.string(),
        deletedAt: z.date().nullable()
      },
      defaults: ["id", "deletedAt"],
      relations: { posts: { table: "post", type: "many", from: "id", to: "user_id" } }
    },
    post: {
      columns: {
        id: z.number().int(),
        user_id: z.number().int(),
        title: z.string(),
        deletedAt: z.date().nullable()
      },
      defaults: ["id", "deletedAt"]
    }
  },
  { softDelete: "deletedAt" }
)

await orm.user.remove({ where: { id: 1 } }) // sets deletedAt, row hidden from reads
await orm.user.restore({ where: { id: 1 } }) // clears deletedAt, row visible again

// reveal soft-deleted rows when needed (e.g. an admin restore screen)
const trashed = await orm.user.findMany({ includeDeleted: true })
```

The `deletedAt` column should be `timestamptz` (nullable) in Postgres. Use `z.date().nullable()` for a `Date`, or `z.string().nullable()` for ISO strings. `null` means active; a timestamp means deleted at that moment.

## Transactions

```ts
await orm.transaction(async (tx) => {
  const user = await tx.user.findOne({ where: { id: 1 } })
  // tx also exposes the raw Kysely transaction for writes
  await tx.db.insertInto("post").values({ user_id: 1, title: "draft" }).execute()
})
```

## Migrations

Migrations are Kysely's own `Migrator` under the hood. `createMigrator(db, folder)` wires it to a folder of migration files, each exporting `{ up(db), down?(db) }`. Run `.migrateToLatest()`, `.migrateUp()`, `.migrateDown()`, or `.migrateTo(name)`. Results come back as a `MigrationResultSet` (never throws); applied migrations are tracked in `kysely_migration`.

```ts
import { createMigrator } from "@buujs/sati-orm"

const migrator = createMigrator(db, "./migrations")
const { error, results } = await migrator.migrateToLatest()
if (error) throw error
```

For TypeScript migration files, run your process with `tsx` or `ts-node`. A migration file looks like:

```ts
export async function up(db) {
  await db.schema
    .createTable("user")
    .addColumn("id", "serial", (c) => c.primaryKey())
    .execute()
}
export async function down(db) {
  await db.schema.dropTable("user").execute()
}
```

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
| `defineSchema`              | Validate a schema and preserve literal relation types |
| `createOrm(db, schema)`     | Build the ORM: models, `transaction`, `zod`, `db`     |
| `createZodSchema(schema)`   | Emit a `z.object` per model                           |
| `defineSchema(schema, cfg)` | `cfg.softDelete` names the soft-delete column         |
| `InferDatabase<S>`          | Derive the Kysely `Database` type from the schema     |
| `InferDatabase<S>["model"]` | The row type of one model                             |

## Performance

- Root `select` pushes requested columns to SQL.
- Relations load via one `IN` query per level, never N+1.
- `limit` / `offset` are pushed to SQL.

Not yet provided (out of scope for this cut): array operators (`has`/`hasEvery`/`hasSome`), and a way to read soft-deleted rows directly. Use the raw Kysely handle (`orm.db` / `tx.db`) for those today.
