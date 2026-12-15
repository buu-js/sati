import { promises as fs } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, describe, expect, it } from "vitest"
import { run } from "../src/cli"

const here = path.dirname(fileURLToPath(import.meta.url))
const schemaPath = path.join(here, "fixtures", "cli-schema.ts")

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(tmpdir(), "sati-cli-"))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

function capture() {
  const lines: string[] = []
  const errors: string[] = []
  return {
    io: { out: (line: string) => lines.push(line), err: (line: string) => errors.push(line) },
    lines,
    errors
  }
}

describe("migration CLI", () => {
  it("prints usage for --help", async () => {
    const { io, lines } = capture()
    expect(await run(["--help"], { io })).toBe(0)
    expect(lines.join("\n")).toContain("sati-orm generate --schema")
  })

  it("rejects an unknown flag with a usage exit code", async () => {
    const { io, errors } = capture()
    expect(await run(["generate", "--nope"], { io })).toBe(2)
    expect(errors[0]).toContain("Unknown flag: --nope")
  })

  it("rejects an unknown dialect", async () => {
    const { io, errors } = capture()
    expect(await run(["generate", "--schema", schemaPath, "--dialect", "mysql"], { io })).toBe(1)
    expect(errors[0]).toContain("Unknown dialect: mysql")
  })

  it("generates DDL for the dialect from the app's schema module", async () => {
    const { io, lines } = capture()
    expect(await run(["generate", "--schema", schemaPath, "--dialect", "sqlite"], { io })).toBe(0)
    const sql = lines.join("\n")
    expect(sql).toContain('create table "user"')
    expect(sql).not.toContain("serial")
  })

  it("writes generate output to --out", async () => {
    const dir = await tempDir()
    const { io } = capture()
    const out = path.join(dir, "schema.sql")
    expect(
      await run(["generate", "--schema", schemaPath, "--dialect", "postgres", "--out", out], {
        io,
        cwd: dir
      })
    ).toBe(0)
    expect(await fs.readFile(out, "utf8")).toContain('create table "user"')
  })

  it("writes one migration, then reports the folder as current", async () => {
    const dir = await tempDir()
    const first = capture()
    expect(
      await run(["migrate", "--schema", schemaPath, "--dialect", "sqlite", "--dir", dir], {
        io: first.io
      })
    ).toBe(0)
    expect(first.lines.join("\n")).toContain("0000_sqlite.sql")
    expect(await fs.readFile(path.join(dir, "0000_sqlite.sql"), "utf8")).toContain('create table')

    const second = capture()
    expect(
      await run(["migrate", "--schema", schemaPath, "--dialect", "sqlite", "--dir", dir], {
        io: second.io
      })
    ).toBe(0)
    expect(second.lines.join("\n")).toContain("no migration written")
  })

  it("fails clearly when the schema module is missing", async () => {
    const dir = await tempDir()
    const { io, errors } = capture()
    expect(await run(["generate", "--schema", "./absent.ts"], { io, cwd: dir })).toBe(1)
    expect(errors[0]).toContain("Cannot load")
  })
})
