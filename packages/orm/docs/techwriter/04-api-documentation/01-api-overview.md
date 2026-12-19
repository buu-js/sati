# API Overview

## Purpose

The package provides a typed database access layer over Kysely and a migration toolchain.

## Entry points

| Import | Entry | Contents |
| --- | --- | --- |
| `@buujs/sati-orm` | `src/index.ts` | Schema helpers, types, `createOrm`, generated zod, errors |
| `@buujs/sati-orm/migration` | `src/migration/index.ts` | `generateSql`, `diffSql`, `push`, `schemaSnapshot`, `splitStatements`, migration file bridge |
| `@buujs/sati-orm/cli` | `src/cli.ts` | `run(argv, options)` |
| `sati-orm` binary | `src/bin/sati-orm.ts` | Shell commands `generate` and `migrate` |

## Conventions

- Table names come from the keys passed to `combine`.
- TypeScript column names use camelCase. Physical SQL column names use snake_case.
- Column input types come from `z.input` of the Zod column schema.
- Row types come from `z.output` of the Zod column schema.
- Read methods do not throw for an empty result. `findOne` returns `null`.
- Write methods return affected rows. `upsert` returns `undefined` when the scope guard blocks the conflict.

## Dialects

| Dialect | Value | Notes |
| --- | --- | --- |
| Postgres | `"postgres"` | Default. Supports interactive transactions. |
| SQLite | `"sqlite"` | Supports interactive transactions. |
| Cloudflare D1 | `"d1"` | `transaction` runs without a transaction. `batch` and writes require the raw D1 binding. |

## Generated zod

`orm.zod` and `createZodSchema(schema)` return one `z.object` per model. Scalar columns are required. Relation fields are optional. `many` is an optional array. `one` is an optional nullable object.

## Versioning

The package version is `0.1.0-beta.11`. There is no HTTP URL versioning. API stability follows the package semver version.
