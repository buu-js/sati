# Module Dependencies

## Dependency direction

```mermaid
flowchart TD
  schema["schema.ts"] --> types["types.ts"]
  types --> schema
  schema --> column["column.ts"]
  column --> schema
  runtime["runtime/"] --> schema
  runtime --> types
  runtime --> column
  runtime --> errors["errors.ts"]
  runtime --> query["runtime/query.ts"]
  migration["migration/"] --> schema
  migration --> column
  cli["cli.ts"] --> migration
  cli --> schema
  bridge["migration/bridge.ts"] --> sql["migration/sql.ts"]
  bin["bin/sati-orm.ts"] --> cli
```

## Shared modules

| Module | Shared by |
| --- | --- |
| `schema.ts` | Runtime, migration, CLI, tests |
| `types.ts` | Runtime, tests |
| `column.ts` | Runtime filter compiler, relation loader, write pipeline, SQL generator |
| `error.ts` (`errors.ts`) | Write pipeline |

## Critical dependencies

- Kysely is the query construction and execution layer. Every runtime read and write depends on it.
- Zod is the schema type system. `schema.ts` uses `z.ZodRawShape` and `z.output`.
- `node:fs` appears only in `src/migration/bridge.ts` and `src/cli.ts`. The root package entry avoids it.

## Circular dependencies

`src/schema.ts` and `src/types.ts` reference each other by type only. `schema.ts` imports `Scope` and `WriteHooks` from `types.ts` as types. `types.ts` imports schema types. The JavaScript build has no runtime cycle between them. The runtime modules form a one-way graph toward `column.ts` and `schema.ts`.
