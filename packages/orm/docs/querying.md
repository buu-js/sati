# Querying

Every model exposes `findMany`, `findOne`, `count`, `aggregate`, and `groupBy`. All arguments are type-checked against the schema.

## findMany and findOne

```ts
const users = await orm.user.findMany()               // every row
const user = await orm.user.findOne({ where: { id: 1 } })
```

Both accept `select`, `where`, `include`, `orderBy`, `distinct`, `cursor`, `limit`, and `offset`.

```ts
const rows = await orm.user.findMany({
  select: { name: true },
  where: { id: { in: [1, 2, 3] } },
  orderBy: [{ name: "asc" }],
  limit: 10,
  offset: 20
})
```

`select` narrows columns, `include` eager-loads relations. They compose, at any nesting depth.

```ts
const rows = await orm.user.findMany({
  select: { name: true },
  include: { posts: { include: { comments: true } } }
})
```

## Filtering

`where` uses Prisma-like operators on each column: `equals`, `in`, `notIn`, `not`, `gt`, `gte`, `lt`, `lte`. Strings add `contains`, `startsWith`, `endsWith`. Array columns add `has`, `hasEvery`, `hasSome`.

```ts
const users = await orm.user.findMany({
  where: { id: { in: [1, 2, 3] }, name: { contains: "a" } }
})
```

Combine clauses with `AND`, `OR`, `NOT`.

```ts
const rows = await orm.user.findMany({
  where: {
    OR: [{ name: { startsWith: "a" } }, { id: { gt: 100 } }]
  }
})
```

Filter parents by whether a relation matches, with `some`, `every`, `none`.

```ts
const withPosts = await orm.user.findMany({
  where: { posts: { some: { title: "a1" } } }
})
```

## count

```ts
const total = await orm.user.count({ where: { name: { contains: "a" } } })
```

## distinct and cursor

```ts
const teams = await orm.user.findMany({ distinct: ["team"] })

const page = await orm.user.findMany({
  orderBy: { id: "asc" },
  cursor: { id: 100 }, // rows after id 100
  limit: 20
})
```

`cursor` is keyset pagination. The field must also appear in `orderBy`.

## aggregate

Compute `_count`, `_sum`, `_avg`, `_min`, `_max` over matching rows.

```ts
const stats = await orm.post.aggregate({
  where: { userId: 1 },
  _count: { _all: true },
  _sum: { views: true },
  _avg: { views: true },
  _min: { views: true },
  _max: { views: true }
})
```

## groupBy

Group rows and aggregate within each group.

```ts
const perUser = await orm.post.groupBy({
  by: ["userId"],
  _count: { _all: true },
  _sum: { views: true },
  orderBy: { userId: "asc" }
})
```

## Relations

- `many(...)` loads an array of children, `one(...)` loads a single child or `null`.
- Nested includes recurse to any depth.
- Children load with one batched `IN` query per relation level, never N+1, then merge in memory.
- A relation accepts a `where` to filter its children, combinable with `select`/`include`, at any depth.

```ts
const rows = await orm.user.findMany({
  where: { name: "alice" },
  include: {
    posts: {
      where: { title: { contains: "a" } },
      include: { comments: { where: { body: "c1" } } }
    }
  }
})
```

## Soft-deleted rows

Reads hide soft-deleted rows automatically, including loaded relations. Pass `includeDeleted: true` to reveal them.

```ts
const trashed = await orm.user.findMany({ includeDeleted: true })
```

The flag works on `findMany`, `findOne`, `count`, `aggregate`, and `groupBy`. It is ignored when soft delete is disabled for a table.

## Raw SQL

When a query needs SQL the model API does not express (joins across unrelated tables, report aggregations), reach through to the underlying Kysely instance.

```ts
const rows = await orm.db
  .selectFrom("post")
  .innerJoin("user", "user.id", "post.user_id")
  .select(["user.name", "post.title"])
  .execute()
```

`orm.db` is the full Kysely instance. Column names here are physical (snake_case). The type is `Kysely<InferDatabase<typeof schema>>`, so the row shape stays typed.
