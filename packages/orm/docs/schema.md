# Schema

A schema is a plain object of tables. Each table is defined once with `defineTable`, relations are attached with `relations`, and `combine` assembles them. The object keys become the table names.

## Define a table

Columns are Zod schemas. `z.number().int()` is an integer, `z.string().nullable()` is a nullable text, `z.date()` is a timestamp.

```ts
import { defineTable } from "@buujs/sati-orm"
import { z } from "zod"

const user = defineTable({
  columns: {
    id: z.number().int(),
    name: z.string(),
    email: z.string().nullable()
  }
})
```

## Relations

Declare a relation on the parent table, naming the parent key (`from`) and the child's foreign key (`to`).

```ts
import { combine, defineTable, many, one, relations } from "@buujs/sati-orm"

const user = defineTable({ columns: { id: z.number().int() } })
const post = defineTable({ columns: { id: z.number().int(), userId: z.number().int() } })
const profile = defineTable({ columns: { id: z.number().int(), userId: z.number().int() } })

const schema = combine({
  user: relations(user, {
    posts: many(post, { from: "id", to: "userId" }),
    profile: one(profile, { from: "id", to: "userId" })
  }),
  post,
  profile
})
```

`many` loads an array of children, `one` loads a single child or `null`. Relations reference the other table object directly, so `from` and `to` are type-checked against their real columns.

## Database facts zod cannot express

Zod describes the value shape, not the database constraints. `columnsMeta` carries primary key, unique, auto-increment, index, and type/default overrides. Every key is type-checked against the columns.

```ts
const user = defineTable({
  columns: { id: z.number().int(), email: z.string(), name: z.string() },
  columnsMeta: {
    id: { primaryKey: true, autoIncrement: true },
    email: { unique: true },
    name: { index: true }
  },
  defaults: ["id"]
})
```

| Option | Effect |
| --- | --- |
| `primaryKey` | Adds `primary key` |
| `unique` | Adds `unique` |
| `autoIncrement` | `serial` (pg) / `integer primary key autoincrement` (sqlite) |
| `type` | Overrides the derived SQL type, e.g. `"varchar(255)"` |
| `default` | SQL `default` expression, e.g. `"now()"` |
| `notNull` | Overrides the nullability derived from zod |
| `index` | Creates an index (`true` derives a name, a string names it) |

`defaults` lists columns the database fills on insert, like serial primary keys and `created_at` defaults. Those columns are omitted from `create`/`createMany` input, so you never fabricate an `id`.

## Composite keys and indexes

Declared at the model level, not per column.

```ts
const membership = defineTable({
  columns: { userId: z.number().int(), groupId: z.number().int(), role: z.string() },
  primaryKey: ["userId", "groupId"],
  indexes: [{ columns: ["groupId", "userId"], unique: true, name: "group_user" }]
})
```

`primaryKey` keys and each `indexes[].columns` entry are type-checked against the columns.

## Expression and partial indexes

An `IndexDef` can carry a raw SQL expression and a partial-index predicate.

| Field | Effect |
| --- | --- |
| `columns` | Column names, quoted as identifiers, in index order |
| `expression` | Raw SQL appended after the columns, e.g. `"lower(code)"` |
| `where` | Raw predicate for a partial index, e.g. `"deleted_at is null"` |
| `unique` | Marks a `UNIQUE` index |
| `name` | Index name; derived from `<table>_<columns>_idx` if omitted |

```ts
const catalog = defineTable({
  columns: { id: z.number().int(), orgId: z.string(), code: z.string().nullable(), name: z.string() },
  columnsMeta: { id: { primaryKey: true } },
  softDelete: false,
  indexes: [
    {
      // Unique per org, case-insensitive, only for rows with a code.
      name: "catalog_code",
      columns: ["orgId"],
      expression: "lower(code)",
      where: "code is not null",
      unique: true
    }
  ]
})
```

The structural parts are portable across Postgres and SQLite/D1. Only the expression body is dialect-coupled, because it is raw SQL. Stick to functions both engines share (`lower`, `upper`, `abs`, `length`, `coalesce`) if one schema targets both.

## CHECK constraints

Table-level constraints go under `checks`. The expression is raw boolean SQL.

```ts
const sale = defineTable({
  columns: { id: z.number().int(), total: z.number().int(), discount: z.number().int() },
  columnsMeta: { id: { primaryKey: true } },
  checks: [
    { name: "sale_total_nonnegative", expr: "total >= 0" }
  ]
})
```

A named check renders as `constraint "name" check (expr)`, an unnamed one as `check (expr)`. Naming is recommended: the diff layer needs the name to emit a correct `drop constraint`.

## Soft delete

Soft delete is on by default. Every table gets a nullable `deletedAt` column, omitted from `create` input. Set `softDelete: false` to opt out.

```ts
const auditLog = defineTable({
  columns: { id: z.number().int(), body: z.string() },
  softDelete: false
})
```

`deletedAt` is `timestamptz` (nullable) on Postgres, typed as `Date | null`. On SQLite/D1 it is stored as integer milliseconds (see [Dialects](./dialects.md)).
