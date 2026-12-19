# Build and Deployment

## Build scripts

| Script | Command | Output |
| --- | --- | --- |
| `build` | `tsdx build` | `dist/index.*`, `dist/migration.*`, `dist/cli.*`, `dist/bin/sati-orm.js` |
| `dev` | `tsdx dev` | Development build |
| `test` | `tsdx build && vitest run` | Build plus test run |
| `prepublishOnly` | `pnpm build` | Build before publish |

## Package output

| Export path | ESM file | CommonJS file | Types |
| --- | --- | --- | --- |
| `.` | `dist/index.js` | `dist/index.cjs` | `dist/index.d.ts`, `dist/index.d.cts` |
| `./migration` | `dist/migration.js` | `dist/migration.cjs` | `dist/migration.d.ts`, `dist/migration.d.cts` |
| `./cli` | `dist/cli.js` | `dist/cli.cjs` | `dist/cli.d.ts`, `dist/cli.d.cts` |

The binary `sati-orm` maps to `dist/bin/sati-orm.js`.

The `files` field publishes only `dist` and `docs`.

## Migration packaging

Migration code lives in a separate entry point. Importing the root package does not import `node:fs`. This keeps Cloudflare Workers bundles free from Node file system APIs.

## CI and deployment

The package repository contains no CI workflow, Dockerfile, or deployment manifest. Deployment is an npm-style package publish of `@buujs/sati-orm`. The calling application deploys the database and runs migrations through its own tooling.

## Runtime requirements

- Node.js 20 or newer for library use and for the CLI.
- `kysely` and `zod` installed by the consumer.
- A database driver installed by the consumer for the selected engine.
- Cloudflare Workers: use the root entry point with `dialect: "d1"`, and do not import the migration or CLI entry points in the Worker bundle.
