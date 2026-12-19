# Architecture Overview

`@buujs/sati-orm` is a typed query and migration layer between an application and Kysely.

## Main flow

1. The application defines each table with `defineTable` and attaches relations with `relations`.
2. `combine` resolves relations to table names and produces an `OrmSchema`.
3. `InferDatabase` derives the Kysely `Database` type from the schema.
4. `createOrm` builds one model object per table and exposes shared operations.
5. A read or write call compiles into Kysely statements, which Kysely turns into SQL for the selected dialect.
6. The row codec converts SQLite and D1 storage values back to TypeScript values.

## Architectural style

The code follows a layered design with a shared model context:

- Schema layer: no database access. Defines types and normalizes schema objects.
- Runtime layer: model methods, filter compiler, relation loader, write pipeline, and unit queue.
- Migration layer: pure SQL generation plus file and database side effects.
- CLI layer: argument parsing and schema module loading.

`ModelCtx` is the shared adapter passed through the runtime. It carries the database, schema, table name, soft-delete setting, dialect, scope, hooks, and D1 binding.

## Key characteristics

- The schema is the single source of truth for row types and DDL.
- Dialect differences are limited to type mapping, value codec, array filters, transaction support, batch execution, and DDL statements.
- The runtime uses loose `any` types internally. Public call sites are typed through the interfaces in `src/types.ts`.
- Soft delete is injected into every table unless disabled.
- Migration code is isolated behind a separate entry point.
