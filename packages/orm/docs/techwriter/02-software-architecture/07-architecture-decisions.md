# Architecture Decisions

These decisions are verified from the implementation. A rationale is written only when the code states it. Unknown rationale is marked as unknown.

| Decision | Implemented behavior | Rationale from code | Evidence |
| --- | --- | --- | --- |
| Use Kysely for SQL building | Runtime queries compile through Kysely | The code calls `createOrm(db: Kysely<...>)` and builds queries with Kysely builders | `src/runtime/index.ts`, `src/runtime/model/index.ts` |
| Use Zod as the schema source | Row types derive from Zod columns through `InferDatabase` | Single source of truth for types and DDL | `src/schema.ts`, `src/types.ts` |
| Separate migration entry point | `@buujs/sati-orm/migration` is a separate export | Keeps `node:fs` out of the runtime bundle for Workers and D1 | `src/migration/index.ts`, `src/migration/bridge.ts` |
| Snake_case physical columns | CamelCase TypeScript keys map to snake_case columns | Codec applies `toSnakeCase`; comment says raw SQL uses physical names | `src/column.ts`, `test/sql.test.ts` |
| Soft delete by default | `defineTable` injects `deletedAt` unless `softDelete: false` | Default behavior stated in code and comments | `src/schema.ts` |
| D1 has no interactive transaction | `orm.transaction` runs the callback directly on D1 | D1 auto-commits each statement; `batch` uses `d1.batch` | `src/runtime/index.ts` |
| Deferred unit queue | `unit()` queues plans and runs them on `commit()` | Writes are deferred so one atomic unit can hold model writes | `src/runtime/model/index.ts` |
| Write hooks in atomic unit | `beforeWrite` statements run with the main statement | Audit and side-effect statements must share the unit | `src/runtime/model/index.ts` |
| Snapshot journal for `push` | `push` stores state in `_sati_schema` | Code comment: database introspection is lossy, so journal-based diff is used | `src/migration/sql.ts` |
| Unique error normalization | `mapUniqueError` maps engine errors to `UniqueViolation` | Stable error class across Postgres, SQLite, and D1 | `src/errors.ts` |
| Loose internal typing | Runtime internals use `any` and cast at model boundaries | Comments say public boundary types enforce correctness | `src/runtime/model/where.ts`, `src/runtime/model/include.ts` |
| AST-free schema validation | Relation and column names checked with conditional types | Compile-time validation in `ValidateSchema` | `src/schema.ts` |

## Decisions with unknown rationale

- Why `combine` accepts both plain tables and relation-wrapped tables.
- Why the CLI loads schema modules through dynamic `import()` rather than a config loader.
- Why the snapshot file name uses the same numeric prefix as the `.sql` file.
