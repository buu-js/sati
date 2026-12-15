import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { promises as fs } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { fileURLToPath } from "node:url"
import { afterAll, describe, expect, it } from "vitest"

const exec = promisify(execFile)
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const bin = path.join(root, "dist", "bin", "sati-orm.js")

// Proves the documented claim: a JavaScript schema needs no loader. The schema
// imports the built package and zod by name, so it is exactly what an installed
// user has. Skipped until `pnpm build` has produced dist.
const built = existsSync(bin)
const TMP_PREFIX = ".cli-smoke-"

const dirs: string[] = []

async function schemaDir(): Promise<string> {
  // Inside the package so bare imports such as `zod` resolve upward.
  const dir = await fs.mkdtemp(path.join(root, TMP_PREFIX))
  dirs.push(dir)
  await fs.writeFile(
    path.join(dir, "schema.mjs"),
    `import { z } from "zod"
import { combine, defineTable } from "../dist/index.js"

export const schema = combine({
  user: defineTable({
    columns: { id: z.number().int(), email: z.string() },
    columnsMeta: { id: { primaryKey: true } },
    softDelete: false
  })
})
`,
    "utf8"
  )
  return dir
}

afterAll(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

describe.skipIf(!built)("cli against a JavaScript schema", () => {
  it("generates DDL with plain node and no TS loader", async () => {
    const dir = await schemaDir()
    const { stdout } = await exec(process.execPath, [bin, "generate", "--schema", "./schema.mjs", "--dialect", "sqlite"], {
      cwd: dir,
      env: { ...process.env, NODE_OPTIONS: "" }
    })
    expect(stdout).toContain('create table "user"')
    expect(stdout).toContain('"email" text not null')
  })

  it("writes one migration and then reports the folder as current", async () => {
    const dir = await schemaDir()
    const env = { ...process.env, NODE_OPTIONS: "" }
    const first = await exec(process.execPath, [bin, "migrate", "--schema", "./schema.mjs", "--dialect", "sqlite", "--dir", "migrations"], { cwd: dir, env })
    expect(first.stdout).toContain("0000_sqlite.sql")
    const written = await fs.readFile(path.join(dir, "migrations", "0000_sqlite.sql"), "utf8")
    expect(written).toContain('create table "user"')

    const second = await exec(process.execPath, [bin, "migrate", "--schema", "./schema.mjs", "--dialect", "sqlite", "--dir", "migrations"], { cwd: dir, env })
    expect(second.stdout).toContain("no migration written")
  })

  it("reports a missing schema module as a failure, not a crash", async () => {
    const dir = await fs.mkdtemp(path.join(tmpdir(), "sati-cli-missing-"))
    dirs.push(dir)
    const result = await exec(process.execPath, [bin, "generate", "--schema", "./absent.mjs"], {
      cwd: dir,
      env: { ...process.env, NODE_OPTIONS: "" }
    }).then(
      () => ({ code: 0, stderr: "" }),
      (error: { code?: number; stderr?: string }) => ({ code: error.code ?? 1, stderr: error.stderr ?? "" })
    )
    expect(result.code).toBe(1)
    expect(result.stderr).toContain("Cannot load")
  })
})
