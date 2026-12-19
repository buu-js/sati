# Repository Structure

The package sits at `packages/orm` inside the `buu-js/sati` monorepo. Paths below are relative to the package root.

```mermaid
flowchart TD
  root["packages/orm"] --> src["src/"]
  root --> test["test/"]
  root --> docs["docs/"]
  root --> dist["dist/"]
  root --> manifests["package.json, tsconfig.json, vitest.config.ts"]

  src --> entry["index.ts (root exports)"]
  src --> schema["schema.ts (tables, relations, combine)"]
  src --> types["types.ts (query and write types)"]
  src --> column["column.ts (type mapping, codec, snake_case)"]
  src --> errors["errors.ts (UniqueViolation)"]
  src --> cli["cli.ts (CLI run function)"]
  src --> bin["bin/sati-orm.ts (binary entry)"]
  src --> migration["migration/ (DDL, diff, push, file bridge)"]
  src --> runtime["runtime/ (ORM factory, models, where, include, aggregate, zod)"]

  runtime --> rmodel["model/ (write pipeline, where, include, aggregate)"]
  test --> unit["unit, orm, sql, diff, migration, cli, dialect, scope, hooks"]
  test --> smoke["pg, d1, sql, cli-node smoke tests"]
  docs --> guides["vendor guides: schema, querying, writing, migrations, dialects"]
  dist --> build["compiled ESM, CJS, and type declarations"]
```

## Directory purposes

| Path | Purpose |
| --- | --- |
| `src/` | Library source |
| `src/migration/` | SQL generation, schema diff, `push`, and `.sql` file bridge |
| `src/runtime/` | `createOrm`, model methods, filter compiler, relation loader, aggregates |
| `src/runtime/model/` | Write pipeline plus where, include, and aggregate helpers |
| `src/bin/` | Shebang wrapper that calls `run()` from `src/cli.ts` |
| `test/` | Vitest suites and smoke tests |
| `docs/` | Vendor-authored user guides for the package |
| `dist/` | Published build output |
| `node_modules/` | Local dependencies |

## Package exports

| Subpath | File | Contents |
| --- | --- | --- |
| `.` | `src/index.ts` | Schema, types, runtime, generated zod, errors |
| `./migration` | `src/migration/index.ts` | `generateSql`, `diffSql`, `push`, snapshots, file bridge |
| `./cli` | `src/cli.ts` | `run`, `CliIo`, `RunOptions` |
| `./package.json` | `package.json` | Package metadata |
