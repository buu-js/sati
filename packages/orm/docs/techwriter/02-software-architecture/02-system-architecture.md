# System Architecture

## System boundary

The package is a library. The application owns the database connection, the driver, and the request lifecycle.

```mermaid
flowchart LR
  app["Calling application"] --> orm["createOrm"]
  app --> migration["Migration API"]
  cli["sati-orm CLI"] --> migration
  orm --> kysely["Kysely"]
  migration --> kysely
  kysely --> pg["Postgres"]
  kysely --> sqlite["SQLite"]
  kysely --> d1["Cloudflare D1"]
  migration --> files["Migration folder (.sql + .json)"]
  cli --> files
  schema["Zod schema"] --> orm
  schema --> migration
```

## Internal applications

| Part | Role |
| --- | --- |
| Root package | Runtime query and write API |
| Migration subpath | DDL generation, diff, push, snapshot, file bridge |
| CLI subpath and binary | Shell access to schema generation and migration writes |

## External services

None. The package calls no HTTP service, message broker, identity provider, or payment service. It talks to a database through Kysely.

## Communication patterns

- Application to package: direct function calls.
- Package to database: Kysely query builders and compiled SQL. `push` executes raw DDL through Kysely.
- CLI to application schema: dynamic `import()` of the schema module path.
- Package to disk: migration files through `node:fs`.

## Persistence

The package stores two things:

1. Tables described by the schema.
2. A journal table `_sati_schema` used by `push` to remember the last applied snapshot.

Migration folders store `NNNN_dialect.sql` files and matching `NNNN_dialect.json` snapshot files.

## Infrastructure

No server, queue, or scheduled process exists inside the package.
