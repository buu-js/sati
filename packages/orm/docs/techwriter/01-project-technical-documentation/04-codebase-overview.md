# Codebase Overview

## Entry points

| Entry | File | Role |
| --- | --- | --- |
| Root module | `src/index.ts` | Re-exports schema, types, runtime, zod helpers, errors |
| Migration module | `src/migration/index.ts` | Re-exports DDL, diff, push, snapshots, file bridge |
| CLI module | `src/cli.ts` | Exports `run(argv, options)` for scripted use |
| CLI binary | `src/bin/sati-orm.ts` | Calls `run(process.argv.slice(2))` and sets the exit code |

## Core modules

| Module | File | Responsibility |
| --- | --- | --- |
| Schema | `src/schema.ts` | `defineTable`, `relations`, `many`, `one`, `combine`, relation validation, `InferDatabase` |
| Types | `src/types.ts` | Query args, filter operators, write input, result shapes, `Model`, `Orm`, `Unit`, hooks |
| Column mapping | `src/column.ts` | Zod to SQL type mapping, camelCase to snake_case, SQLite and D1 value codec |
| Errors | `src/errors.ts` | `UniqueViolation` class and `mapUniqueError` translation |
| Runtime factory | `src/runtime/index.ts` | `createOrm`: model map, `db`, `zod`, `withScope`, `transaction`, `batch`, `unit` |
| Model API | `src/runtime/model/index.ts` | Read and write methods, nested create, write pipeline, unit queue |
| Where compiler | `src/runtime/model/where.ts` | Filter operators, boolean logic, relation filters, scope predicates, soft-delete filter |
| Relation loader | `src/runtime/model/include.ts` | Column selection, batched `IN` loading, cursor pagination, relation assembly |
| Aggregates | `src/runtime/model/aggregate.ts` | `aggregate` and `groupBy` SQL and result shaping |
| Generated Zod | `src/runtime/zod.ts` | `createZodSchema` with lazy cyclic relations and a cache |
| Query classification | `src/runtime/query.ts` | Detect Kysely query builders, compiled queries, executable writes |
| DDL and diff | `src/migration/sql.ts` | `generateSql`, `diffSql`, `schemaSnapshot`, `push`, `splitStatements` |
| File bridge | `src/migration/bridge.ts` | Read migration folder, compute next file, write `.sql` and `.json` |
| CLI | `src/cli.ts` | Parse flags, load a schema module, run `generate` or `migrate` |

## Data access

All SQL runs through a `Kysely` instance. The runtime builds statements through Kysely select, insert, update, and delete builders. `orm.db` exposes the same instance for raw Kysely queries.

Physical column names are snake_case. `toSnakeCase` converts TypeScript keys on the way to SQL. The row codec converts camelCase keys and SQLite or D1 storage values on the way back.

## Validation

Zod schemas define column shapes at type level and at runtime. `createZodSchema` builds a validator per model for API input. The query and write layers rely on TypeScript types at the boundary. Untyped runtime inputs are not revalidated with Zod on every query.

## Background processing

The package has no background jobs, queues, or schedulers.
