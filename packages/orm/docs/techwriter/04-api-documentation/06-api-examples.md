# API Examples

All values are synthetic.

## Define a schema and create an ORM

```ts
import { combine, createOrm, defineTable, many, relations, type InferDatabase } from "@buujs/sati-orm"
import { Kysely, PostgresDialect } from "kysely"
import { Pool } from "pg"
import { z } from "zod"

const user = defineTable({
  columns: { id: z.number().int(), email: z.string(), name: z.string() },
  columnsMeta: {
    id: { primaryKey: true, autoIncrement: true },
    email: { unique: true }
  },
  defaults: ["id"]
})

const post = defineTable({
  columns: { id: z.number().int(), userId: z.number().int(), title: z.string() },
  columnsMeta: { id: { primaryKey: true, autoIncrement: true } },
  defaults: ["id"]
})

const schema = combine({
  user: relations(user, { posts: many(post, { from: "id", to: "userId" }) }),
  post
})

type DB = InferDatabase<typeof schema>
const db = new Kysely<DB>({
  dialect: new PostgresDialect({ pool: new Pool({ connectionString: "postgres://user:pass@localhost:5432/app" }) })
})
const orm = createOrm(db, schema)
```

## Query with filters and relation loading

```ts
const rows = await orm.user.findMany({
  where: { email: { contains: "@example.test" }, posts: { some: { title: "Hello" } } },
  select: { id: true, email: true },
  include: { posts: { select: { title: true }, orderBy: { title: "asc" } } },
  orderBy: [{ email: "asc" }],
  limit: 20
})
```

Expected shape:

```json
[
  {
    "id": 1,
    "email": "alice@example.test",
    "posts": [{ "title": "Hello" }]
  }
]
```

## Create with nested children

```ts
const created = await orm.user.create({
  data: {
    email: "alice@example.test",
    name: "Alice",
    posts: { create: [{ title: "First post" }, { title: "Second post" }] }
  }
})
```

Expected result: the new user row with a `posts` array of two rows. Each post has `userId` set to the new user id.

## Update with atomic operators

```ts
const changed = await orm.user.update({
  where: { id: 1 },
  data: { name: "Alice Renamed" }
})
```

## Upsert

```ts
const row = await orm.user.upsert({
  on: "email",
  data: { email: "alice@example.test", name: "Alice" },
  update: { name: "Alice Updated" }
})
```

If the email exists, the row is updated. If not, it is inserted. With a scope that does not match the existing row, the result is `undefined`.

## Scope per request

```ts
const base = createOrm(db, schema)
const requestOrm = base.withScope({ organizationId: "org-123" })
const scopedRows = await requestOrm.user.findMany({})
```

## Handle a unique violation

```ts
import { UniqueViolation } from "@buujs/sati-orm"

try {
  await orm.user.create({
    data: { email: "alice@example.test", name: "Duplicate" }
  })
} catch (error) {
  if (error instanceof UniqueViolation) {
    console.log("email already exists")
  } else {
    throw error
  }
}
```

## Generate DDL

```ts
import { generateSql } from "@buujs/sati-orm/migration"

const sql = generateSql(schema, { dialect: "sqlite" })
```

## CLI

```sh
sati-orm generate --schema ./schema.mjs --dialect sqlite
sati-orm generate --schema ./schema.mjs --dialect postgres --out ./schema.sql
sati-orm migrate --schema ./schema.mjs --dialect sqlite --dir ./migrations
```

Expected output on the second `migrate` run when the schema did not change:

```text
Schema matches the folder; no migration written.
```
