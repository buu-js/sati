# Module Documentation

## Schema module

- File: `src/schema.ts`
- Responsibility: define tables, relations, composite keys, indexes, checks, and schema assembly.
- Public interface: `defineTable`, `relations`, `many`, `one`, `combine`, `SOFT_DELETE_COLUMN`, `InferDatabase`, `OrmSchema`, `ModelDef`, `TableDef`, `ColumnMeta`, `IndexDef`, `CheckDef`, `RelationDef`, `SqlDialect`, `ReferentialAction`.
- Dependencies: `zod`, `kysely` types.
- Consumers: runtime models, migration SQL generator, CLI.
- Data flow: a table starts as a `TableDef`. `relations` attaches relation references. `combine` resolves table objects to table names and returns an `OrmSchema`.
- Behavior: `defineTable` injects a nullable `deletedAt` column and adds it to `defaults` unless `softDelete: false`. Type checks reject relation keys and column names that do not exist.

## Types module

- File: `src/types.ts`
- Responsibility: describe every public query and write input plus result shape.
- Public interface: `WhereArg`, `FilterOps`, `SelectArg`, `IncludeArg`, `FindManyArgs`, `CreateArgs`, `NestedCreateInput`, `UpdateArgs`, `UpsertArgs`, `DeleteArgs`, `CountArgs`, `AggregateArgs`, `GroupByArgs`, `Model`, `Orm`, `OrmWithModels`, `Unit`, `WriteHooks`, `WriteContext`, `D1Binding`, `BatchItem`, `Scope`, `ZodOf`.
- Consumers: `src/runtime/`, user code.
- Data flow: types only. No runtime code.

## Column module

- File: `src/column.ts`
- Responsibility: map Zod types to SQL types, convert names, encode and decode rows.
- Public interface: `zodInfo`, `columnSqlType`, `isSqliteLike`, `toSnakeCase`, `serializeValueForColumn`, `rowCodec`, `TableCodec`.
- Dependencies: `SqlDialect` type.
- Consumers: where compiler, include loader, write pipeline, SQL generator.
- Behavior: camelCase keys become snake_case. SQLite and D1 store dates as integer milliseconds, booleans as `0` or `1`, and arrays and JSON as text.

## Errors module

- File: `src/errors.ts`
- Responsibility: stable unique-constraint error across engines.
- Public interface: `UniqueViolation`, `mapUniqueError`.
- Behavior: `mapUniqueError` detects Postgres code `23505`, the message `UNIQUE constraint failed`, and the message `duplicate key value violates unique constraint`. It rethrows all other errors unchanged.

## Runtime factory

- File: `src/runtime/index.ts`
- Responsibility: build the ORM object around one Kysely instance.
- Public interface: `createOrm`, `CreateOrmOptions`.
- Dependencies: `runtime/model`, `runtime/zod`, `runtime/query`, schema and type modules.
- Consumers: user code.
- Data flow: creates one model per schema key with shared options. `withScope` creates a new ORM with merged scope. `transaction` uses `db.transaction()` on Postgres and SQLite and calls the callback directly on D1. `batch` compiles Kysely queries and runs them in one transaction, or through `d1.batch` on D1. `unit` returns a deferred write queue.

## Model runtime

- File: `src/runtime/model/index.ts`
- Responsibility: implement model reads and writes, nested create, the write pipeline, and the unit queue.
- Public interface: `createModel`, `createUnit`.
- Dependencies: `where`, `include`, `aggregate`, `column`, `errors`, `query`.
- Data flow: each write builds a `WritePlan` with hook statements before and after the main statement. Plans run in one atomic unit. Reads delegate to `loadRows`.
- Behavior: `create` with nested relation keys opens a transaction on Postgres and SQLite. On D1 it runs without a transaction. Unique violations are translated to `UniqueViolation`.

## Where compiler

- File: `src/runtime/model/where.ts`
- Responsibility: turn `where` arguments into Kysely conditions.
- Public interface: `applyWhere`, `filterActive`, `scopeOf`, `scopePredicate`.
- Dependencies: `column`, schema.
- Behavior: supports `equals`, `in`, `notIn`, `not`, `gt`, `gte`, `lt`, `lte`, string `contains`, `startsWith`, `endsWith`, `like`, array `has`, `hasEvery`, `hasSome`, `AND`, `OR`, `NOT`, and relation `some`, `every`, `none`. Scope values are added as an `AND` clause. Soft-deleted rows are filtered with `deleted_at is null`.

## Relation loader

- File: `src/runtime/model/include.ts`
- Responsibility: run reads, select columns, load relations, and paginate.
- Public interface: `loadRows`, `applyOrderBy`, `LoadOptions`.
- Behavior: each relation level runs one `IN` query with the collected parent keys, then groups children in memory. `select` narrows columns. `include` adds relations. `cursor` builds a keyset comparison from `orderBy`.

## Aggregates

- File: `src/runtime/model/aggregate.ts`
- Responsibility: `aggregate` and `groupBy`.
- Public interface: `runAggregate`, `runGroupBy`.
- Behavior: supports `_count`, `_sum`, `_avg`, `_min`, and `_max`. Each aggregate respects `where`, scope, and soft-delete filtering.

## Generated Zod

- File: `src/runtime/zod.ts`
- Responsibility: build one `z.object` per model from the schema.
- Public interface: `createZodSchema`.
- Behavior: relation fields are optional. `many` is an optional array. `one` is an optional nullable object. Cyclic relations use `z.lazy`. Results are cached per schema object.

## Migration SQL module

- File: `src/migration/sql.ts`
- Responsibility: generate DDL, diff schemas, journal and apply changes.
- Public interface: `generateSql`, `diffSql`, `push`, `schemaSnapshot`, `splitStatements`, `GenerateSqlOptions`, snapshot interfaces.
- Behavior: normalizes a schema into a JSON snapshot, orders new tables by foreign key dependency, and emits `create`, `alter`, and `drop` statements. SQLite and D1 raise an error for column type, nullability, default, and check changes that need a table rebuild. `push` journals the applied snapshot in `_sati_schema`.

## Migration bridge

- File: `src/migration/bridge.ts`
- Responsibility: read and write ordered migration files.
- Public interface: `readMigrationFolder`, `nextMigrationFile`, `writeMigrationFile`, `MigrationFile`, `MigrationFolder`.
- Behavior: reads `.sql` names in lexical order and loads the matching `.json` snapshot. `nextMigrationFile` returns `null` when nothing changed.

## CLI

- Files: `src/cli.ts`, `src/bin/sati-orm.ts`
- Responsibility: command-line access to DDL generation and migration files.
- Public interface: `run(argv, { cwd, io })` and the `sati-orm` binary.
- Commands: `generate` and `migrate`.
- Behavior: loads a schema module from `--schema`, reads its `schema` export or default export, and writes output through an injectable IO object. Exit code `0` is success, `1` is failure, and `2` is usage error.
