# Coverage Report

## Deliverable coverage

| Deliverable | Items discovered | Items documented | Not documented |
| --- | --- | --- | --- |
| 01 Project technical documentation | 8 required files | 8 files plus index | 0 |
| 02 Software architecture | 7 required files | 7 files plus index | 0 |
| 03 Architecture diagrams | 8 required categories | 8 `.mmd` files | 0 |
| 04 API documentation | 36 functions and methods, 2 CLI commands | 36 functions and methods, 2 CLI commands | 0 |
| 05 Software user manual | Not applicable | Not applicable | No UI exists |
| 06 Quality assurance | 4 required files | 4 files | 0 |
| 07 User acceptance testing | 24 cases | 24 cases | 0 |

## Module coverage

| Source file | Documented in module guide | Documented in architecture |
| --- | --- | --- |
| `src/schema.ts` | Yes | Yes |
| `src/types.ts` | Yes | Yes |
| `src/column.ts` | Yes | Yes |
| `src/errors.ts` | Yes | Yes |
| `src/runtime/index.ts` | Yes | Yes |
| `src/runtime/zod.ts` | Yes | Yes |
| `src/runtime/query.ts` | Yes | Yes |
| `src/runtime/model/index.ts` | Yes | Yes |
| `src/runtime/model/where.ts` | Yes | Yes |
| `src/runtime/model/include.ts` | Yes | Yes |
| `src/runtime/model/aggregate.ts` | Yes | Yes |
| `src/migration/sql.ts` | Yes | Yes |
| `src/migration/bridge.ts` | Yes | Yes |
| `src/cli.ts` | Yes | Yes |
| `src/bin/sati-orm.ts` | Yes | Yes |
| `src/index.ts` | Yes | Yes |
| `src/migration/index.ts` | Yes | Yes |

## Test coverage by area

| Area | Test files | Smoke or runtime check |
| --- | --- | --- |
| Queries and relations | `test/orm.test.ts`, `test/property.test.ts`, `test/regressions.test.ts` | pg-mem |
| Types | `test/types.test.ts` | Compile-time |
| Dialect encoding | `test/dialect.test.ts` | `node:sqlite` shim |
| SQL generation | `test/sql.test.ts` | `test/sql.smoke.test.ts` on pg-mem and `node:sqlite` |
| Diff and push | `test/diff.test.ts` | pg-mem and `node:sqlite` |
| Migration bridge | `test/migration.test.ts` | Filesystem temp folders |
| CLI | `test/cli.test.ts`, `test/cli-node.smoke.test.ts` | Built binary, plain Node |
| D1 | `test/d1.test.ts`, `test/d1-miniflare.smoke.test.ts` | Miniflare |
| Postgres | `test/pg.smoke.test.ts` | Needs `SMOKE_PG_URL` |
| Scope, hooks, units | `test/scope-hooks.test.ts`, `test/write-hooks.test.ts`, `test/unit.test.ts`, `test/nested-scope.test.ts` | `node:sqlite` shim and pg-mem |

## Screenshot coverage

Not applicable. The package has no user interface.
