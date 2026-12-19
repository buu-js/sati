# Development Setup

## Prerequisites

- Node.js 20 or newer.
- `pnpm` 11 or compatible workspace package manager.
- For real Postgres smoke tests, a Postgres connection string in `SMOKE_PG_URL`.

## Install

Run from the package directory:

```sh
pnpm install
```

The package is part of the monorepo workspace. Install from the repository root when you need all workspace dependencies.

## Build

```sh
pnpm build
```

The build runs `tsdx build`. Output appears in `dist/` as ESM, CommonJS, and type declaration files. The binary lands at `dist/bin/sati-orm.js`.

## Typecheck, lint, and format

```sh
pnpm typecheck
pnpm lint
pnpm format
pnpm format:check
```

## Test

```sh
pnpm test
```

The `test` script runs `tsdx build` and then `vitest run`. To run a single file:

```sh
pnpm vitest run test/orm.test.ts
```

## Smoke tests

| Test file | Requirement | Behavior when the requirement is absent |
| --- | --- | --- |
| `test/pg.smoke.test.ts` | `SMOKE_PG_URL` set | Skipped |
| `test/d1-miniflare.smoke.test.ts` | `miniflare` installed | Runs against Miniflare |
| `test/sql.smoke.test.ts` | Built-in `node:sqlite` and `pg-mem` | Runs in memory |
| `test/cli-node.smoke.test.ts` | `dist/bin/sati-orm.js` built | Skipped until a build exists |

## Run the CLI locally

```sh
node dist/bin/sati-orm.js --help
node dist/bin/sati-orm.js generate --schema ./schema.mjs --dialect sqlite
node dist/bin/sati-orm.js migrate --schema ./schema.mjs --dialect sqlite --dir ./migrations
```

A JavaScript schema runs with plain Node. A TypeScript schema needs a type-stripping loader: Node 23 or newer, `node --experimental-strip-types` from Node 22.6, `tsx`, or `bun`.

## Common problems

- Schema module cannot be loaded: check the path and export name. The module must export `schema` or a default export.
- TypeScript import fails with unknown extension: use explicit `.ts` extensions in imports. Node stripping does not resolve extensionless imports.
- `orm.batch()` or D1 writes throw a missing binding error: pass `d1: env.DB` to `createOrm`.
- Migration generation says a column change needs a table rebuild: SQLite and D1 cannot alter that column property in place. Change the schema manually or rebuild the table.
- Unique constraint errors appear as plain errors: the write path translates known engine messages to `UniqueViolation`. A custom driver message may not match.
