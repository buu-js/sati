# User Acceptance Test Cases

These cases cover complete workflows of `@buujs/sati-orm` as a library and CLI. All values are synthetic.

## Schema Definition and DDL

| No | Description | Steps | Expected Result | Result |
|:--:|-----------------------------|------------------|-------------------------|:------:|
| 1 | **Objective**:<br>define a schema with a relation and produce DDL<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>Package installed. Schema module exports `schema`. | 1. Define `user` and `post` tables with `defineTable`.<br>2. Attach `posts: many(post, { from: "id", to: "userId" })` with `relations`.<br>3. Assemble with `combine`.<br>4. Run `sati-orm generate --schema ./schema.mjs --dialect postgres`. | CLI prints `create table "user"` and `create table "post"`. The post table contains a `foreign key ("user_id") references "user" ("id")` clause. Exit code is 0. | |
| 2 | **Objective**:<br>produce SQLite DDL with injected soft delete<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>Table defined without `softDelete: false`. | 1. Define a table with `id` and `name` columns.<br>2. Run `sati-orm generate --schema ./schema.mjs --dialect sqlite`. | Output contains a nullable `deleted_at` column. Output contains no Postgres-only types such as `serial` or `timestamptz`. Exit code is 0. | |
| 3 | **Objective**:<br>reject a relation to an unknown column at compile time<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>TypeScript project. | 1. Define `user` and `post` tables.<br>2. Declare `many(post, { from: "id", to: "missing" })`.<br>3. Run `pnpm typecheck`. | Typecheck fails. The error names `missing` as not a column of the referenced table. | |
| 4 | **Objective**:<br>disable soft delete for a table<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>Schema module ready. | 1. Define a table with `softDelete: false`.<br>2. Run `sati-orm generate --schema ./schema.mjs --dialect postgres`. | The output has no `deleted_at` column. `remove` and `restore` on this model throw an error. | |

## Migrations and Schema Evolution

| No | Description | Steps | Expected Result | Result |
|:--:|-----------------------------|------------------|-------------------------|:------:|
| 5 | **Objective**:<br>write the first migration for a new schema<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>Migration folder is absent or empty. | 1. Run `sati-orm migrate --schema ./schema.mjs --dialect sqlite --dir ./migrations`. | The CLI writes `migrations/0000_sqlite.sql` and `migrations/0000_sqlite.json`. Output says `Wrote`. Exit code is 0. | |
| 6 | **Objective**:<br>confirm migration generation is idempotent<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>Migration 5 completed and schema is unchanged. | 1. Run `sati-orm migrate --schema ./schema.mjs --dialect sqlite --dir ./migrations` again. | Output says `Schema matches the folder; no migration written.` No new file appears. Exit code is 0. | |
| 7 | **Objective**:<br>add a column and produce an incremental migration<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>Migration 5 completed. | 1. Add a nullable `age` column to the schema.<br>2. Run `sati-orm migrate --schema ./schema.mjs --dialect sqlite --dir ./migrations`. | The CLI writes `migrations/0001_sqlite.sql`. The file contains `alter table "user" add column "age" integer`. The snapshot file is updated. | |
| 8 | **Objective**:<br>reject a SQLite column type change<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>A migrated schema exists on SQLite. | 1. Change `name` from `z.string()` to `z.number().int()`.<br>2. Run `sati-orm migrate --schema ./schema.mjs --dialect sqlite --dir ./migrations`. | The CLI exits with code 1 and prints an error that a table rebuild is required. No partial migration file is written. | |
| 9 | **Objective**:<br>apply a schema to a live database with `push`<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>Kysely instance connected to an empty database. | 1. Call `await push(db, schema)`.<br>2. Call `await push(db, schema)` again. | First call creates all tables and the `_sati_schema` journal row. Second call returns an empty statement list and changes nothing. | |

## Queries and Relations

| No | Description | Steps | Expected Result | Result |
|:--:|-----------------------------|------------------|-------------------------|:------:|
| 10 | **Objective**:<br>filter rows and load a relation in one call<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>Users and posts exist. | 1. Call `orm.user.findMany({ where: { name: { contains: "ali" } }, include: { posts: true } })`. | Result contains only matching users. Each user has a `posts` array with the matching child rows. Soft-deleted children are omitted. | |
| 11 | **Objective**:<br>paginate with a keyset cursor<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>At least five rows exist. | 1. Call `findMany({ orderBy: { id: "asc" }, cursor: { id: 2 }, limit: 2 })`. | Result contains rows with ids greater than 2, in ascending order, with at most two rows. | |
| 12 | **Objective**:<br>aggregate and group values<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>Rows with numeric values exist. | 1. Call `aggregate({ _count: { _all: true }, _sum: { views: true } })`.<br>2. Call `groupBy({ by: ["userId"], _count: { _all: true } })`. | Aggregate returns `_count._all` and `_sum.views`. GroupBy returns one row per `userId` with its count. | |
| 13 | **Objective**:<br>filter parents by related children<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>Users with and without matching posts exist. | 1. Call `findMany({ where: { posts: { some: { title: "Hello" } } } })`.<br>2. Call `findMany({ where: { posts: { none: { title: "Hello" } } } })`. | First call returns users with at least one matching post. Second call returns users with no matching post. | |

## Writes, Soft Delete, and Scope

| No | Description | Steps | Expected Result | Result |
|:--:|-----------------------------|------------------|-------------------------|:------:|
| 14 | **Objective**:<br>create a parent with nested children<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>Schema has a `many` relation. Database is reachable. | 1. Call `orm.user.create({ data: { name: "Alice", posts: { create: [{ title: "A" }, { title: "B" }] } } })`. | Result contains the user with a `posts` array of two rows. Each child row has `userId` equal to the new user id. | |
| 15 | **Objective**:<br>soft-delete and restore a row<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>One user row exists. | 1. Call `orm.user.remove({ where: { id: 1 } })`.<br>2. Call `orm.user.findMany()`.<br>3. Call `orm.user.restore({ where: { id: 1 } })`.<br>4. Call `orm.user.findMany()`. | After step 1 the row has a `deletedAt` value. Step 2 omits the row. Step 3 clears `deletedAt`. Step 4 returns the row again. | |
| 16 | **Objective**:<br>isolate two tenants with scope<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>Table has an `organizationId` column. | 1. Create base ORM and call `withScope({ organizationId: "org-a" })`.<br>2. Create a note through the scoped ORM.<br>3. Call `withScope({ organizationId: "org-b" }).note.findMany({})`. | The scoped create stores `organizationId: "org-a"`. The `org-b` read returns no rows from `org-a`. | |
| 17 | **Objective**:<br>block a cross-tenant upsert<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>Org A owns a row with unique `body: "shared"`. | 1. With scope `org-b`, call `upsert({ on: "body", data: { body: "shared" } })`. | The call returns `undefined`. The org A row remains unchanged. | |
| 18 | **Objective**:<br>translate a duplicate key into a typed error<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>Unique email value exists. | 1. Create a row with the same email inside a try block. | The catch block receives an error where `error instanceof UniqueViolation` is true and `error.kind` is `UniqueViolation`. | |

## Atomic Units and Hooks

| No | Description | Steps | Expected Result | Result |
|:--:|-----------------------------|------------------|-------------------------|:------:|
| 19 | **Objective**:<br>run model writes in one atomic unit<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>Postgres or SQLite database. | 1. Create `unit = orm.unit()`.<br>2. Queue a create and an update.<br>3. Call `await unit.commit()`. | Both writes appear in the database. The result has one entry per queued write, in queue order. | |
| 20 | **Objective**:<br>write an audit row in the same unit<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>Write hooks configured with `beforeWrite`. | 1. Call `orm.note.destroy({ where: { id: 2 } })` with a hook that returns `{ before: auditInsert }`. | The note row is gone and the audit row exists. A failing main write also rolls back the hook statement on Postgres or SQLite. | |
| 21 | **Objective**:<br>run a batch atomically on D1<br><br>**Actor**:<br>Application developer<br><br>**Preconditions**:<br>D1 ORM created with `d1: env.DB`. | 1. Call `orm.batch([insertUser, insertPost])`. | D1 executes both statements through one `env.DB.batch` call. A statement failure leaves no partial write. | |

## CLI Failure Paths

| No | Description | Steps | Expected Result | Result |
|:--:|-----------------------------|------------------|-------------------------|:------:|
| 22 | **Objective**:<br>show help for the CLI<br><br>**Actor**:<br>Operator<br><br>**Preconditions**:<br>Built package. | 1. Run `sati-orm --help`. | Help text lists `generate` and `migrate`, the flags, and the TypeScript loader note. Exit code is 0. | |
| 23 | **Objective**:<br>reject an unknown flag<br><br>**Actor**:<br>Operator<br><br>**Preconditions**:<br>Built package. | 1. Run `sati-orm generate --bogus value`. | An error says `Unknown flag: --bogus`. The CLI prints a help hint. Exit code is 2. | |
| 24 | **Objective**:<br>report a missing schema module clearly<br><br>**Actor**:<br>Operator<br><br>**Preconditions**:<br>Schema file does not exist. | 1. Run `sati-orm generate --schema ./absent.mjs`. | The CLI prints `Cannot load` with the resolved path and a loader hint. It does not print a stack trace. Exit code is 1. | |

## Notes

-
-
-
-
-
-

## Sign Off

| Name | Position | Sign off |
|------|----------|----------|
| | | |
| | | |
| | | |
| | | |
