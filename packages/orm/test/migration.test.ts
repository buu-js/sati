import { promises as fs } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { z } from "zod"
import { combine, defineTable, one, relations } from "../src"
import { nextMigrationFile, readMigrationFolder, writeMigrationFile } from "../src/migration"

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const d = await fs.mkdtemp(path.join(tmpdir(), "sati-mig-"))
  dirs.push(d)
  return d
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })))
})

const user = defineTable({
  columns: { id: z.number().int(), email: z.string() },
  columnsMeta: { id: { primaryKey: true } },
  softDelete: false
})

describe("migration bridge", () => {
  it("writes a full create on an empty folder, then nothing when unchanged", async () => {
    const dir = await tempDir()
    const first = await nextMigrationFile(dir, combine({ user }), { dialect: "sqlite" })
    expect(first).not.toBeNull()
    expect(first!.name).toBe("0000_sqlite.sql")
    expect(first!.sql).toContain('create table "user"')
    await writeMigrationFile(dir, first!)

    const again = await nextMigrationFile(dir, combine({ user }), { dialect: "sqlite" })
    expect(again).toBeNull()
  })

  it("emits an incremental ALTER when a column is added", async () => {
    const dir = await tempDir()
    const first = await nextMigrationFile(dir, combine({ user }), { dialect: "sqlite" })
    await writeMigrationFile(dir, first!)

    const grown = combine({
      user: defineTable({
        columns: { id: z.number().int(), email: z.string(), age: z.number().int().nullable() },
        columnsMeta: { id: { primaryKey: true } },
        softDelete: false
      })
    })
    const next = await nextMigrationFile(dir, grown, { dialect: "sqlite" })
    expect(next).not.toBeNull()
    expect(next!.name).toBe("0001_sqlite.sql")
    expect(next!.sql).toContain('alter table "user" add column "age" integer')
  })

  it("orders names lexically and reports folder state", async () => {
    const dir = await tempDir()
    const first = await nextMigrationFile(dir, combine({ user }), { dialect: "sqlite" })
    await writeMigrationFile(dir, first!)

    const folder = await readMigrationFolder(dir)
    expect(folder.names).toEqual(["0000_sqlite.sql"])
    expect(Object.keys(folder.snapshot)).toContain("user")
  })

  it("defers a cyclic postgres FK to ALTER TABLE", async () => {
    const dir = await tempDir()
    const a = defineTable({
      columns: { id: z.number().int(), b_id: z.number().int().nullable() },
      columnsMeta: { id: { primaryKey: true } },
      softDelete: false
    })
    const b = defineTable({
      columns: { id: z.number().int(), a_id: z.number().int().nullable() },
      columnsMeta: { id: { primaryKey: true } },
      softDelete: false
    })
    const cyclic = combine({
      a: relations(a, { b: one(b, { from: "id", to: "a_id" }) }),
      b: relations(b, { a: one(a, { from: "id", to: "b_id" }) })
    })
    const first = await nextMigrationFile(dir, cyclic, { dialect: "postgres" })
    expect(first!.sql).toContain('alter table "a" add constraint "a_b_id_fkey"')
  })
})