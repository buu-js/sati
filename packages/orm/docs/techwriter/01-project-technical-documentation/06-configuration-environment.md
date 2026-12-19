# Configuration and Environment

This package reads no environment variables in its runtime code. The CLI reads process arguments and the current working directory. Callers supply database connections and configuration through `createOrm` options.

## `createOrm` options

| Option | Type | Required | Default | Purpose |
| --- | --- | --- | --- | --- |
| `dialect` | `"postgres" \| "sqlite" \| "d1"` | No | `"postgres"` | Selects the SQL dialect and value codec |
| `d1` | `D1Binding` | No | None | Raw Cloudflare D1 binding, needed for `batch` and D1 writes |
| `scope` | `Record<string, unknown>` | No | None | Values stamped into reads and writes for multi-tenancy |
| `hooks` | `WriteHooks` | No | None | `beforeWrite` and `afterWrite` callbacks |

The `d1` option is required when `dialect` is `"d1"` and the caller runs `batch` or a model write. Without it, these calls throw.

## `defineTable` options

| Key | Type | Default | Purpose |
| --- | --- | --- | --- |
| `columns` | Zod raw shape | Required | Column schema |
| `columnsMeta` | Column metadata map | None | Primary key, unique, auto-increment, index, type, default, nullability |
| `primaryKey` | String list | None | Composite primary key |
| `indexes` | `IndexDef[]` | None | Composite, expression, and partial indexes |
| `checks` | `CheckDef[]` | None | Table-level check constraints |
| `defaults` | String list | None | Columns filled by the database on insert |
| `softDelete` | Boolean | `true` | Injects a nullable `deletedAt` column when true |

## `relation` options

| Key | Type | Required | Purpose |
| --- | --- | --- | --- |
| `from` | Column name | Yes | Column on the parent table |
| `to` | Column name | Yes | Column on the child table |
| `onDelete` | Referential action | No | Foreign key delete action |
| `onUpdate` | Referential action | No | Foreign key update action |

## CLI flags

| Flag | Commands | Default | Purpose |
| --- | --- | --- | --- |
| `--schema` | `generate`, `migrate` | Required | Path to a module that exports a schema |
| `--dialect` | `generate`, `migrate` | `postgres` | Output SQL dialect |
| `--out` | `generate` | Standard output | Write generated DDL to a file |
| `--dir` | `migrate` | `./migrations` | Migration folder |

## Test environment inputs

| Variable | Consumer | Purpose |
| --- | --- | --- |
| `SMOKE_PG_URL` | `test/pg.smoke.test.ts` | Enables the real Postgres smoke test |

No other environment variable is read. No secret value belongs in this document.
