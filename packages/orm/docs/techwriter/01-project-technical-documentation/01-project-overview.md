# Project Overview

`@buujs/sati-orm` is a type-safe ORM library. It defines database tables as Zod schemas. It compiles queries and SQL for three engines: Postgres, SQLite, and Cloudflare D1. It runs on top of Kysely.

## Purpose

The package gives one schema definition that drives five things. It drives the TypeScript row types, the query input types, the generated DDL, the SQL migration files, and reusable Zod validators for API input.

## Main capabilities

- Table and relation definition with `defineTable`, `relations`, `many`, `one`, and `combine`.
- Type-safe reads: `findMany`, `findOne`, `count`, `aggregate`, and `groupBy`.
- Eager relation loading with one batched query per relation level.
- Writes: `create`, `createMany`, `update`, `upsert`, `remove`, `restore`, and `destroy`.
- Soft delete by default through an injected `deletedAt` column.
- Multi-tenancy through `withScope`.
- Write hooks through `beforeWrite` and `afterWrite`.
- Atomic primitives: `transaction`, `batch`, and `unit`.
- DDL generation and schema diffing through `generateSql`, `diffSql`, `push`, and `schemaSnapshot`.
- Migration files as plain `.sql` plus JSON snapshots.
- A `sati-orm` CLI with `generate` and `migrate` commands.
- Generated Zod validators through `orm.zod` and `createZodSchema`.

## Scope

The package is a library and a CLI. It contains no HTTP server, no web routes, and no user interface. Kysely owns the database connection and the SQL driver. The application owns the driver setup and passes a `Kysely` instance to `createOrm`.

## System boundaries

| Boundary | Owner |
| --- | --- |
| Database connection and driver | The calling application through Kysely |
| SQL dialect selection | The calling application through `createOrm` options |
| Schema definition | The calling application through `defineTable` and `combine` |
| Row types and query types | This package |
| DDL and migration SQL | This package |
| Migration file storage | The calling application, through `nextMigrationFile` or the CLI |

## Technology summary

TypeScript on Node.js 20 or newer. Runtime peers are Kysely and Zod. Tests use Vitest, pg-mem, Miniflare, and `node:sqlite`. The build uses `tsdx`.
