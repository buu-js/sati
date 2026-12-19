# Evidence Inventory

One row per important finding. Evidence is a file path, with a symbol or line when the line was read. Confidence follows the package scale.

| Finding | Evidence | Confidence |
| --- | --- | --- |
| Package name, version, exports, binary, engines, scripts | `package.json` | High |
| Root entry re-exports schema, types, runtime, generated zod, and errors | `src/index.ts` | High |
| Migration entry re-exports bridge and sql modules | `src/migration/index.ts` | High |
| Schema helpers: `defineTable`, `relations`, `many`, `one`, `combine` | `src/schema.ts` | High |
| Soft delete column injection and default behavior | `src/schema.ts` `defineTable`, `SOFT_DELETE_COLUMN` | High |
| Compile-time relation and column validation | `src/schema.ts` `ValidateRelation`, `ValidateColumnsMeta`, `ValidateColumnList` | High |
| `InferDatabase` derives Kysely row types from Zod columns | `src/schema.ts` `InferDatabase` | High |
| Query and write type surface | `src/types.ts` | High |
| Filter operators, boolean logic, relation filters | `src/types.ts` `WhereArg`, `FilterOps`, `RelationFilter` | High |
| Nested create input types | `src/types.ts` `NestedCreateInput` | High |
| Atomic update operators | `src/types.ts` `AtomicOps`, `UpdateField` | High |
| ORM factory options and methods | `src/runtime/index.ts` `createOrm`, `CreateOrmOptions` | High |
| D1 transaction behavior and batch delegation | `src/runtime/index.ts` `createOrm` | High |
| `withScope` merges scope and shares db and hooks | `src/runtime/index.ts` `withScope` | High |
| Model read and write methods | `src/runtime/model/index.ts` `createModel` | High |
| Unit queue and `commit()` ordering | `src/runtime/model/index.ts` `createUnit` | High |
| Write pipeline and hook ordering | `src/runtime/model/index.ts` `collectOnWrite`, `runPlans` | High |
| Nested create uses transaction on Postgres and SQLite | `src/runtime/model/index.ts` `create` | High |
| Unique error mapping in write pipeline | `src/runtime/model/index.ts` `runUnit`, `src/errors.ts` `mapUniqueError` | High |
| Filter compilation and scope conjunction | `src/runtime/model/where.ts` `applyWhere`, `whereExpr`, `scopeOf` | High |
| Soft-delete read filter | `src/runtime/model/where.ts` `filterActive` | High |
| Relation batching per relation level | `src/runtime/model/include.ts` `attachRelations` | High |
| Keyset cursor construction | `src/runtime/model/include.ts` `applyCursor` | High |
| Aggregate and groupBy behavior | `src/runtime/model/aggregate.ts` `runAggregate`, `runGroupBy` | High |
| Generated Zod with lazy cyclic relations | `src/runtime/zod.ts` `createZodSchema` | High |
| Column type mapping per dialect | `src/column.ts` `columnSqlType`, `zodInfo` | High |
| Snake_case conversion | `src/column.ts` `toSnakeCase` | High |
| SQLite and D1 value encoding | `src/column.ts` `encodeValue`, `decodeValue`, `rowCodec` | High |
| DDL generation and diff | `src/migration/sql.ts` `generateSql`, `diffSql`, `schemaSnapshot` | High |
| Push journal table `_sati_schema` | `src/migration/sql.ts` `push`, `SNAPSHOT_TABLE` | High |
| SQLite rebuild restriction | `src/migration/sql.ts` `requirePostgres` | High |
| Migration folder reading and numbering | `src/migration/bridge.ts` `readMigrationFolder`, `nextMigrationFile`, `writeMigrationFile` | High |
| CLI commands, flags, exit codes | `src/cli.ts` `run`, `generate`, `migrate` | High |
| CLI binary wrapper | `src/bin/sati-orm.ts` | High |
| Test runner and include pattern | `vitest.config.ts` | High |
| Postgres smoke test requires `SMOKE_PG_URL` | `test/pg.smoke.test.ts` | High |
| D1 smoke test uses Miniflare | `test/d1-miniflare.smoke.test.ts` | High |
| SQLite tests use a `node:sqlite` shim | `test/sqlite-shim.ts` | High |
| Generated DDL verified on pg-mem and `node:sqlite` | `test/sql.smoke.test.ts` | High |
| CLI tested against a JavaScript schema with plain Node | `test/cli-node.smoke.test.ts` | High |
| Type-level contract tests | `test/types.test.ts` | High |
| Property tests for filters, cursor, array casts, atomic parameters | `test/property.test.ts` | High |
| Vendor guides exist in `docs/` | `docs/README.md`, `docs/schema.md`, `docs/querying.md`, `docs/writing.md`, `docs/migrations.md`, `docs/dialects.md` | High |
| No CI workflow or deployment manifest in the package | Directory listing of `packages/orm` and repository root | Medium |
| No user interface in the package | `src/` has no view, route, or server module | High |
| No HTTP API in the package | `src/` exports functions and CLI only | High |
| Branch and commit analyzed | `git rev-parse HEAD` = `2b85af41e9a92369b84d5c88cca9b29b42b0d942` | High |
