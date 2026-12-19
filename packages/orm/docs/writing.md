# Writing

`create`, `createMany`, `update`, `remove`, `restore`, and `destroy` all return the affected rows.

## create

```ts
const user = await orm.user.create({ data: { name: "alice" } })
```

Columns the database fills (`defaults`) are omitted from input, so you never fabricate an `id`.

### Nested create

Children are written in the same operation, and the foreign key is filled automatically. `create` recurses to any depth; `createMany` bulk-inserts; `connect` re-parents existing rows.

```ts
const withPosts = await orm.user.create({
  data: {
    name: "alice",
    posts: { create: [{ title: "p1", comments: { create: [{ body: "c1" }] } }] }
  }
})

const connectExisting = await orm.user.create({
  data: { name: "bob", posts: { connect: [{ id: 1 }, { id: 2 }] } }
})
```

`disconnect` detaches specific children, `disconnectAll` detaches all. Both set the foreign key to null.

```ts
await orm.user.create({
  data: { name: "carol", posts: { connect: [{ id: 1 }], disconnect: [{ id: 2 }] } }
})
```

## createMany

```ts
const users = await orm.user.createMany({ data: [{ name: "b" }, { name: "c" }] })
```

## update

```ts
const updated = await orm.user.update({ where: { id: 1 }, data: { name: "renamed" } })
```

`update` data is a partial column set. Values can be plain or atomic operators, computed in the database.

```ts
const bumped = await orm.user.update({
  where: { id: 1 },
  data: { views: { increment: 1 } }
})
```

Atomic operators: `increment`, `decrement`, `multiply`, `divide`.

## upsert

Insert or update on a unique constraint.

```ts
const upserted = await orm.user.upsert({
  on: "email",
  data: { email: "a@x.com", name: "alice" },
  update: { name: "alice" } // optional; defaults to the whole data
})
```

`on` names the unique-constrained column(s), which must be present in `data`.

## Soft delete

`remove` stamps the `deletedAt` column, `restore` clears it, `destroy` hard-deletes regardless of soft delete.

```ts
await orm.user.remove({ where: { id: 1 } })  // sets deletedAt, hidden from reads
await orm.user.restore({ where: { id: 1 } }) // clears deletedAt, visible again
await orm.user.destroy({ where: { id: 1 } }) // hard delete, permanent
```

## Scope (multi-tenancy)

A scope injects values into every query. Each key becomes a read filter, a write stamp, and an upsert guard. Scope keys are optional on `create`/`createMany`/`upsert`, and the orm's scope always wins over a caller-passed value.

```ts
const base = createOrm(db, schema, { dialect: "d1", d1: env.DB })
const orm = base.withScope({ organizationId }) // per request

await orm.patient.create({ data: { name: "alice" } }) // organizationId stamped
await orm.patient.findMany({})                        // filtered to this tenant
```

`withScope` derives a new orm that shares the same database and hooks but binds a fresh scope, so one base orm serves any number of requests without leaking tenants. Scope is read at `withScope` time; never mutate one shared orm's scope across requests.

On `upsert`, the scope guards the conflict path, so a tenant cannot overwrite another tenant's row through a shared unique key. When the guard blocks the conflict, `upsert` returns `undefined`.

## Write pipeline

Two optional hooks extend writes. `beforeWrite` returns statements that join the write's atomic unit, ordered around it; `afterWrite` runs after the unit commits.

`beforeWrite` receives `{ table, operation, data, where, meta, scope }`. Return a bare statement or array to run it **after** the main write, or `{ before, after }` to place statements on either side. `before` runs first, so a hard `destroy` can write its audit row while the row still exists. `meta` is the caller's `meta` on the write, so per-call facts like an outbox id reach the hook without becoming a column.

```ts
const orm = createOrm(db, schema, {
  dialect: "d1",
  d1: env.DB,
  hooks: {
    beforeWrite: ({ table, operation, data, where, meta, scope }) => {
      const rowId = (data as { id?: string }).id ?? (where as { id?: string })?.id
      const insert = db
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

`beforeWrite` fires for every write, including each parent and child row of a nested `create`, and for `update`, `remove`, `restore`, and `destroy` (with `where` filled in). Its statements join the same atomic unit as the write: `D1.batch` on D1, one transaction elsewhere. On D1 the returned rows exist only after the batch commits, so compute any needed id in the app before the write rather than reading it back in `beforeWrite`.

`afterWrite` is for non-database side effects that may fail on their own. Do not put an audit log there: on D1 the write has already committed, so a hook failure would leave the write in and the log out.

### Unique violations

A unique-constraint violation throws a `UniqueViolation`, stable across Postgres, SQLite, and D1.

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

Three primitives exist because the engines disagree on what "atomic" means.

| Engine | `transaction(fn)` | `batch(queries)` | `unit()` |
| --- | --- | --- | --- |
| Postgres | real `db.transaction()` | one `db.transaction()` | one `db.transaction()` |
| SQLite | real `db.transaction()` | one `db.transaction()` | one `db.transaction()` |
| Cloudflare D1 | no-op (each write auto-commits) | `env.DB.batch([...])` (atomic) | `env.DB.batch([...])` (atomic) |

### transaction

```ts
await orm.transaction(async (tx) => {
  const user = await tx.user.findOne({ where: { id: 1 } })
  await tx.db.insertInto("post").values({ userId: 1, title: "draft" }).execute()
})
```

On Postgres and SQLite the callback runs in a real transaction: if it throws, every write rolls back. On D1 the wrapper is skipped, so each write commits independently.

### batch

`batch` takes Kysely query builders, compiles them, and runs them atomically.

```ts
const results = await orm.batch([
  orm.db.insertInto("user").values({ name: "alice" }),
  orm.db.insertInto("post").values({ userId: 1, title: "hello" })
])
```

On D1, `batch` needs the raw binding passed to `createOrm`, and maps to `env.DB.batch`.

```ts
const orm = createOrm(db, schema, { dialect: "d1", d1: env.DB })
```

The result is one entry per query, engine-specific, typed as `unknown[]`. On D1 it throws if you did not pass `d1`.

### unit

`unit` collects *model* writes and runs them all in one atomic unit on `commit()`. Unlike `batch`, which takes raw Kysely queries, `unit` writes go through the full model pipeline: scope is stamped, columns are encoded, and write hooks fire. Results from one write cannot feed another, so values that depend on a previous write must be read before the unit is built.

```ts
const unit = orm.unit()
unit.account.create({ data: { orgId: "a", balance: 10 } })
unit.ledger.createMany({
  data: [
    { accountId: 1, delta: 10 },
    { accountId: 1, delta: -2 }
  ]
})
unit.account.update({ where: { id: 1 }, data: { balance: 8 } })

const results = await unit.commit()
```

`commit()` returns one entry per queued write, in queue order, each an array of that write's returned rows. On D1 the unit maps to a single `D1.batch`; on Postgres and SQLite it maps to one transaction. A failure aborts every write. Nested relation writes are not queued: each relation child must be its own `unit.<table>.create` or `createMany`.
