import { promises as fs } from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import type { OrmSchema, SqlDialect } from "./schema"
import { nextMigrationFile, writeMigrationFile } from "./migration/bridge"
import { generateSql } from "./migration/sql"

// ---------------------------------------------------------------------------
// `sati-orm` CLI over the migration subpath.
//
// The schema comes from the app's own module, loaded through `import()`, so the
// CLI owns no schema format and no glob. TypeScript is left to the runner:
// `node --experimental-strip-types` (>= 22.6), tsx, or bun. Bundling a TS
// loader here would put a compiler in the published package.
// ---------------------------------------------------------------------------

export interface CliIo {
  out(line: string): void
  err(line: string): void
}

export interface RunOptions {
  /** Base for relative paths. Defaults to `process.cwd()`. */
  cwd?: string
  io?: CliIo
}

const FLAGS = new Set(["schema", "out", "dir", "dialect"])

const DIALECTS: readonly SqlDialect[] = ["postgres", "sqlite", "d1"]

const HELP = `sati-orm migration CLI

Usage:
  sati-orm generate --schema <file> [--dialect postgres|sqlite|d1] [--out <file>]
  sati-orm migrate  --schema <file> [--dialect postgres|sqlite|d1] [--dir <dir>]

Commands:
  generate   print the full CREATE DDL for the schema (or write it with --out)
  migrate    diff the schema against <dir> and write the next .sql plus snapshot

Options:
  --schema   module that exports the schema as \`schema\` or as default export
  --dialect  defaults to postgres
  --dir      migration folder for migrate, defaults to ./migrations
  --out      write generate output to a file instead of stdout

A TypeScript schema needs a TS loader: node --experimental-strip-types, tsx, or bun.`

class CliError extends Error {}

interface Parsed {
  command?: string
  flags: Record<string, string>
  help: boolean
}

function parse(argv: string[]): Parsed {
  const flags: Record<string, string> = {}
  let command: string | undefined
  let index = 0
  while (index < argv.length) {
    const arg = argv[index]
    if (arg === undefined) break
    if (arg === "--help" || arg === "-h") return { command, flags, help: true }
    if (!arg.startsWith("--")) {
      if (command !== undefined) throw new CliError(`Unexpected argument: ${arg}`)
      command = arg
      index += 1
      continue
    }
    const eq = arg.indexOf("=")
    const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq)
    if (!FLAGS.has(name)) throw new CliError(`Unknown flag: --${name}`)
    if (eq !== -1) {
      flags[name] = arg.slice(eq + 1)
      index += 1
      continue
    }
    const value = argv[index + 1]
    if (value === undefined || value.startsWith("--")) {
      throw new CliError(`Flag --${name} needs a value`)
    }
    flags[name] = value
    index += 2
  }
  return { command, flags, help: false }
}

function required(flags: Record<string, string>, name: string): string {
  const value = flags[name]
  if (value === undefined) throw new CliError(`Missing --${name}`)
  return value
}

function dialectOf(flags: Record<string, string>): SqlDialect {
  const value = flags["dialect"] ?? "postgres"
  const dialect = DIALECTS.find((d) => d === value)
  if (dialect === undefined) {
    throw new CliError(`Unknown dialect: ${value}. Use postgres, sqlite, or d1.`)
  }
  return dialect
}

async function loadSchema(schemaPath: string, cwd: string): Promise<OrmSchema> {
  const file = path.resolve(cwd, schemaPath)
  let module: Record<string, unknown>
  try {
    // The specifier is the caller's schema path, so it cannot be a static import.
    module = (await import(pathToFileURL(file).href)) as Record<string, unknown>
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new CliError(
      `Cannot load ${file}: ${reason}\n` +
        "If it is TypeScript, run through a TS loader (node --experimental-strip-types, tsx, or bun)."
    )
  }
  const schema = module["schema"] ?? module["default"]
  if (typeof schema !== "object" || schema === null) {
    throw new CliError(`${file} must export the schema as \`schema\` or as the default export.`)
  }
  return schema as OrmSchema
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function generate(flags: Record<string, string>, cwd: string, io: CliIo): Promise<number> {
  const schema = await loadSchema(required(flags, "schema"), cwd)
  const sql = generateSql(schema, { dialect: dialectOf(flags) })
  const out = flags["out"]
  if (out === undefined) {
    io.out(sql.trimEnd())
    return 0
  }
  const file = path.resolve(cwd, out)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, sql.trimEnd() + "\n", "utf8")
  io.out(`Wrote ${file}`)
  return 0
}

async function migrate(flags: Record<string, string>, cwd: string, io: CliIo): Promise<number> {
  const schema = await loadSchema(required(flags, "schema"), cwd)
  const dir = path.resolve(cwd, flags["dir"] ?? "migrations")
  const next = await nextMigrationFile(dir, schema, { dialect: dialectOf(flags) })
  if (next === null) {
    io.out("Schema matches the folder; no migration written.")
    return 0
  }
  await writeMigrationFile(dir, next)
  io.out(`Wrote ${path.join(dir, next.name)}`)
  return 0
}

/**
 * Runs one CLI invocation. Returns the process exit code: 0 success, 1 failure,
 * 2 usage. All output goes through `io` so a caller can capture it.
 */
export async function run(argv: string[], options: RunOptions = {}): Promise<number> {
  const io: CliIo = options.io ?? {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`)
  }
  const cwd = options.cwd ?? process.cwd()

  let parsed: Parsed
  try {
    parsed = parse(argv)
  } catch (error) {
    io.err(messageOf(error))
    io.err("Run `sati-orm --help` for usage.")
    return 2
  }

  if (parsed.help) {
    io.out(HELP)
    return 0
  }

  try {
    if (parsed.command === "generate") return await generate(parsed.flags, cwd, io)
    if (parsed.command === "migrate") return await migrate(parsed.flags, cwd, io)
    if (parsed.command === undefined) {
      io.out(HELP)
      return 2
    }
    throw new CliError(`Unknown command: ${parsed.command}`)
  } catch (error) {
    io.err(messageOf(error))
    return 1
  }
}
