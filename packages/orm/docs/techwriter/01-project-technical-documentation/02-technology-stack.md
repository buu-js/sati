# Technology Stack

Versions come from `package.json` in this package and from the workspace `package.json` in the monorepo root.

## Runtime

| Item | Version | Source |
| --- | --- | --- |
| Node.js | `>=20` | `package.json` `engines.node` |
| Module format | ESM and CommonJS | `package.json` `type`, `exports`, `main` |
| Package name | `@buujs/sati-orm` | `package.json` `name` |
| Package version | `0.1.0-beta.11` | `package.json` `version` |
| License | MIT | `package.json` `license` |

## Peer dependencies

| Package | Range | Role |
| --- | --- | --- |
| `kysely` | `>=0.27.0 <1` | Database query builder and SQL compiler |
| `zod` | `^4.0.0` | Column schemas and generated validators |

## Development dependencies

| Package | Version range | Use |
| --- | --- | --- |
| `fast-check` | `^4.11.0` | Property-based tests |
| `kysely` | `^0.29.0` | Development copy of the peer |
| `miniflare` | `^4.20260730.0` | Real Cloudflare D1 test runtime |
| `pg` | `^8.13.0` | Postgres test driver |
| `pg-mem` | `^3.0.14` | In-memory Postgres for unit tests |
| `zod` | `^4.4.3` | Development copy of the peer |
| `@types/node` | `^22.20.1` | Node.js types |
| `@types/pg` | `^8.11.0` | Postgres client types |

## Drivers

Drivers are not dependencies of this package. The calling application installs one for its engine.

| Engine | Driver package | Notes |
| --- | --- | --- |
| Postgres | `pg` or `postgres` with `kysely-postgres-js` | `dialect: "postgres"` |
| SQLite | `better-sqlite3` or `@libsql/kysely-libsql` | `dialect: "sqlite"` |
| Cloudflare D1 | `kysely-d1` | `dialect: "d1"` |

## Build and test tools

| Tool | Source | Use |
| --- | --- | --- |
| `tsdx` | Root `package.json` devDependencies | `build`, `dev`, `lint`, `format`, `typecheck` |
| `vitest` | Root `package.json` devDependencies | Test runner |
| TypeScript 7 | Root `package.json` devDependencies | Type checking through `tsdx typecheck` |
| `tsconfig.base.json` | Monorepo root | Shared compiler options, strict mode |

## Runtime APIs used

| API | Use |
| --- | --- |
| `node:fs` | Migration file read and write in the migration and CLI entry points only |
| `node:path` | Path resolution in the migration bridge and CLI |
| `node:url` | `pathToFileURL` to load a schema module in the CLI |
| `node:sqlite` | Test-only SQLite engine through `test/sqlite-shim.ts` |
