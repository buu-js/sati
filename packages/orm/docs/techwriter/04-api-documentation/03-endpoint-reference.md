# API Reference

This package has no HTTP endpoints. Each entry below is an exported function, a model method, an ORM method, or a CLI command.

## Schema helpers

| Symbol | File | Signature summary | Behavior |
| --- | --- | --- | --- |
| `defineTable` | `src/schema.ts` | `defineTable(def)` | Defines one table. Injects `deletedAt` unless `softDelete: false`. |
| `relations` | `src/schema.ts` | `relations(table, rels)` | Attaches relations to a table before `combine`. |
| `many` | `src/schema.ts` | `many(table, { from, to, onDelete?, onUpdate? })` | Declares a to-many relation. |
| `one` | `src/schema.ts` | `one(table, { from, to, onDelete?, onUpdate? })` | Declares a to-one relation. |
| `combine` | `src/schema.ts` | `combine(tables)` | Resolves relation table objects to table names. Type-checks columns and relations. |
| `SOFT_DELETE_COLUMN` | `src/schema.ts` | Constant `"deletedAt"` | Name of the injected soft-delete column. |

## ORM factory

| Symbol | File | Signature summary | Behavior |
| --- | --- | --- | --- |
| `createOrm` | `src/runtime/index.ts` | `createOrm(db, schema, { dialect?, d1?, scope?, hooks? })` | Returns an ORM with one model per table and shared operations. |
| `createZodSchema` | `src/runtime/zod.ts` | `createZodSchema(schema)` | Returns one `z.object` per model with lazy optional relations. |

## ORM methods

| Method | Signature summary | Behavior |
| --- | --- | --- |
| `orm.db` | `Kysely<InferDatabase<S>>` | Raw Kysely instance. Column names are physical snake_case. |
| `orm.zod` | `ZodOf<S>` | Generated validators per model. |
| `orm.withScope(scope)` | Returns a new ORM | Shares `db`, dialect, D1 binding, and hooks. Merges the new scope over the base scope. |
| `orm.transaction(fn)` | `fn(tx)` returns a promise | Real transaction on Postgres and SQLite. Callback runs directly on D1. |
| `orm.batch(queries)` | Array of Kysely queries or prepared D1 statements | One transaction on Postgres and SQLite. `d1.batch` on D1. |
| `orm.unit()` | Returns a `Unit` | Queues model writes and runs them on `commit()`. |

## Model read methods

| Method | Signature summary | Behavior |
| --- | --- | --- |
| `findMany(args?)` | `{ select?, where?, include?, orderBy?, distinct?, cursor?, includeDeleted?, limit?, offset? }` | Returns matching rows with optional relations. |
| `findOne(args?)` | Same as `findMany` | Returns the first matching row or `null`. |
| `count(args?)` | `{ where?, includeDeleted? }` | Returns the number of matching rows. |
| `aggregate(args)` | `{ where?, includeDeleted?, _count?, _sum?, _avg?, _min?, _max? }` | Returns aggregate values for matching rows. |
| `groupBy(args)` | Aggregate args plus `by` and optional `orderBy` | Returns one result object per group. |

## Model write methods

| Method | Arguments | Behavior |
| --- | --- | --- |
| `create({ data, meta? })` | Nested create input | Inserts one row. Can insert nested children in the same operation. |
| `createMany({ data, meta? })` | Flat row list | Inserts several rows. |
| `update({ where, data, meta? })` | Partial column set with atomic operators | Updates matching rows and returns them. |
| `upsert({ on, data, update?, meta? })` | Conflict columns and data | Inserts or updates on conflict. Returns `undefined` when scope blocks the conflict. |
| `remove({ where, meta? })` | Where filter | Sets `deletedAt`. Requires soft delete. |
| `restore({ where, meta? })` | Where filter | Clears `deletedAt`. Requires soft delete. |
| `destroy({ where, meta? })` | Where filter | Hard-deletes matching rows. |

## Migration functions

| Symbol | File | Signature summary | Behavior |
| --- | --- | --- | --- |
| `generateSql` | `src/migration/sql.ts` | `generateSql(schema, { dialect? })` | Emits full `CREATE TABLE` DDL with indexes and foreign keys. |
| `diffSql` | `src/migration/sql.ts` | `diffSql(prev, next, { dialect? })` | Emits SQL that changes `prev` into `next`. Accepts schemas or snapshots. |
| `push` | `src/migration/sql.ts` | `push(db, schema, { dialect? })` | Applies the diff and journals the new snapshot in `_sati_schema`. |
| `schemaSnapshot` | `src/migration/sql.ts` | `schemaSnapshot(schema, { dialect? })` | Returns a JSON-serializable snapshot. |
| `splitStatements` | `src/migration/sql.ts` | `splitStatements(sql)` | Splits SQL on `;` and drops empty parts. |
| `readMigrationFolder` | `src/migration/bridge.ts` | `readMigrationFolder(dir)` | Returns ordered `.sql` names and the latest snapshot. |
| `nextMigrationFile` | `src/migration/bridge.ts` | `nextMigrationFile(dir, schema, options?)` | Returns the next `MigrationFile` or `null`. |
| `writeMigrationFile` | `src/migration/bridge.ts` | `writeMigrationFile(dir, file)` | Writes the `.sql` file and its `.json` snapshot. |

## CLI commands

| Command | Flags | Behavior |
| --- | --- | --- |
| `sati-orm generate` | `--schema <file>` required, `--dialect`, `--out <file>` | Prints DDL or writes it with `--out`. |
| `sati-orm migrate` | `--schema <file>` required, `--dialect`, `--dir <dir>` | Diffs against `--dir` and writes the next `.sql` plus `.json`. |
| `sati-orm --help` | None | Prints help and exits `0`. |

Exit codes: `0` success, `1` failure, `2` usage error.

## Types

Key exported types are listed in `04-request-response-schemas.md`. Source files also export snapshot interfaces, relation metadata interfaces, and hook context interfaces.
