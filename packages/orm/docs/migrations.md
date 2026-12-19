# Migrations

Everything on this page is imported from `@buujs/sati-orm/migration`. None of it is exported from the package root, so a D1 or Workers bundle never pulls `node:fs`.

Three tools cover the full lifecycle: `generateSql` (fresh DDL), `diffSql`/`push` (schema evolution), and the `.sql` file bridge (drizzle-kit replacement for production applies).

## CLI

The bridge also ships as a binary, `sati-orm`, so a schema change needs no script in your repo. The CLI runs on plain Node 20 or newer, and Bun is optional. It imports your schema module and reads its `schema` export, falling back to the default export, so there is no config file.

```sh
sati-orm generate --schema ./src/schema.ts --dialect sqlite
sati-orm migrate  --schema ./src/schema.ts --dialect sqlite --dir ./migrations
```

The binary installs to `node_modules/.bin`, so `package.json` scripts and `pnpm sati-orm` run it with no `npx`. A `.js` schema goes in the same flag.

| Command | Effect |
| --- | --- |
| `generate` | Prints the full `CREATE` DDL; `--out <file>` writes it instead |
| `migrate` | Diffs against `--dir` (default `./migrations`) and writes the next `.sql` plus snapshot; prints that nothing changed when the schema matches |

Flags: `--schema` (required), `--dialect` (`postgres` default, `sqlite`, `d1`), `--dir` (migrate), `--out` (generate). Exit codes are `0` success, `1` failure, `2` usage. The same functions are importable from `@buujs/sati-orm/cli` as `run(argv, { cwd, io })` when a build step wants them without a subprocess.

A JavaScript schema (`.mjs` or `.js`) needs nothing: plain `node` loads it. A TypeScript schema needs both type stripping and a resolver for extensionless imports, so run it through Node's own stripping, on by default from Node 23 and behind `--experimental-strip-types` from 22.6, with imports written as `./file.ts`. On Node 20 or 21, run the same binary through `tsx` or `bun`. The package never bundles a compiler.

## Generate fresh DDL

`generateSql(schema, { dialect })` emits `CREATE TABLE` statements, with indexes and foreign keys, from the schema.

```ts
import { combine, defineTable, many, relations } from "@buujs/sati-orm"
import { generateSql } from "@buujs/sati-orm/migration"
import { z } from "zod"

const user = defineTable({
  columns: { id: z.number().int(), email: z.string() },
  columnsMeta: { id: { primaryKey: true, autoIncrement: true } },
  defaults: ["id"]
})

const schema = combine({
  user: relations(user, { /* ... */ })
})

const postgres = generateSql(schema)                        // dialect "postgres"
const sqlite = generateSql(schema, { dialect: "sqlite" })   // SQLite and D1
```

Foreign keys come from relations. A relation declared on the parent (`from: "id"`, `to: "userId"`) emits `foreign key ("user_id") references "user" ("id")` on the child table. Tables are ordered so referenced tables are created first. Cyclic foreign keys work on both dialects: Postgres emits the cyclic FK as a trailing `ALTER TABLE`, SQLite inlines it.

## Evolve the schema

`diffSql(prev, next)` emits the `CREATE`/`ALTER`/`DROP` statements that turn one schema into another. `push(db, schema)` applies that diff to a live database and journals it.

```ts
import { combine, defineTable } from "@buujs/sati-orm"
import { diffSql, push } from "@buujs/sati-orm/migration"
import { z } from "zod"

const v1 = combine({
  user: defineTable({ columns: { id: z.number().int(), name: z.string() } })
})

const v2 = combine({
  user: defineTable({
    columns: { id: z.number().int(), name: z.string(), email: z.string().nullable() }
  })
})

const sql = diffSql(v1, v2)
// alter table "user" add column "email" text;

await push(db, v1) // creates the full schema, journals it
await push(db, v2) // applies just the email add, re-journals
await push(db, v2) // no-op
```

`push` keeps the last-applied schema in a meta table named `_sati_schema`. First run creates the table and the full schema; later runs diff against the journal. It is idempotent.

What the diff handles:

| Change | Postgres | SQLite / D1 |
| --- | --- | --- |
| add / drop table | `CREATE` / `DROP TABLE` | same |
| add / drop column | `ADD` / `DROP COLUMN` | same |
| column type change | `ALTER COLUMN ... TYPE` | throws (needs rebuild) |
| nullability change | `SET` / `DROP NOT NULL` | throws (needs rebuild) |
| default change | `SET` / `DROP DEFAULT` | throws (needs rebuild) |
| add / drop index | `CREATE` / `DROP INDEX` | same |
| change index body | `DROP INDEX` then `CREATE INDEX` | same |
| add / drop check | `ADD` / `DROP CONSTRAINT` | throws (needs rebuild) |
| add / drop foreign key | `ADD` / `DROP CONSTRAINT` | same |
| primary key change | `DROP` / `ADD` constraint | same |
| unique change | `ADD` / `DROP CONSTRAINT` | same |

SQLite cannot alter a column's type, nullability, or default in place, so those changes throw a clear error instead of emitting broken SQL. Column renames are not detected; they read as a drop plus an add.

## `.sql` file bridge

For production applies you usually want migration files on disk, applied by a tool like Wrangler D1. The bridge writes ordered `.sql` files plus a JSON snapshot beside each. No drizzle-kit `meta/` files, no `--> statement-breakpoint`.

```ts
import { combine, defineTable } from "@buujs/sati-orm"
import { nextMigrationFile, writeMigrationFile } from "@buujs/sati-orm/migration"
import { z } from "zod"

const user = defineTable({
  columns: { id: z.number().int(), email: z.string() },
  columnsMeta: { id: { primaryKey: true } },
  softDelete: false
})
const schema = combine({ user })

const next = await nextMigrationFile("./migrations", schema, { dialect: "sqlite" })
if (next) await writeMigrationFile("./migrations", next) // 0000_sqlite.sql + .json
```

- `nextMigrationFile(dir, schema, opts)` diffs against the latest snapshot and returns the next file, or `null` when nothing changed.
- `writeMigrationFile(dir, file)` writes the `.sql` and its JSON snapshot.
- `readMigrationFolder(dir)` returns the ordered `.sql` names and the latest snapshot.

Any applier that reads ordered `.sql` files and splits on `;` works: Wrangler D1, node-pg-migrate, a CI step. A typical workflow: edit the schema, regenerate the migration, apply, commit.

```sh
wrangler d1 migrations apply db --local   # or --remote
```

The `.json` beside each `.sql` is the schema snapshot the next `nextMigrationFile` diffs against. Commit both.