import { Kysely, SqliteDialect } from "kysely"
import { beforeAll, describe, expect, it } from "vitest"
import { z } from "zod"
import { combine, createOrm, defineTable, type OrmWithModels } from "../src"
import { rowCodec } from "../src/column"
import { sqliteShim } from "./sqlite-shim"

// `defaults` is omitted on purpose: `softDelete: false` must compose without it,
// even under exactOptionalPropertyTypes.
const note = defineTable({
  columns: { id: z.number().int(), body: z.string().nullable(), active: z.boolean() },
  softDelete: false
})

const schema = combine({ note })

let db: Kysely<any>
let orm: OrmWithModels<typeof schema>

beforeAll(async () => {
  db = new Kysely<any>({ dialect: new SqliteDialect({ database: sqliteShim(":memory:") }) })

  await db.schema
    .createTable("note")
    .addColumn("id", "integer", (c) => c.primaryKey())
    .addColumn("body", "text")
    .addColumn("active", "integer")
    .addColumn("deleted_at", "integer")
    .execute()

  orm = createOrm(db, schema, { dialect: "sqlite" })
})

describe("null filters", () => {
  it("matches a null column with IS NULL", async () => {
    await orm.note.create({ data: { id: 1, body: null, active: true } })
    await orm.note.create({ data: { id: 2, body: "written", active: true } })

    const rows = await orm.note.findMany({ where: { body: null } })
    expect(rows.map((row) => row.id)).toEqual([1])
  })

  it("matches a non-null column with IS NOT NULL", async () => {
    const rows = await orm.note.findMany({ where: { body: { not: null } } })
    expect(rows.map((row) => row.id)).toEqual([2])
  })
})

describe("like", () => {
  it("takes a raw SQL pattern", async () => {
    const rows = await orm.note.findMany({ where: { body: { like: "%rit%" } } })
    expect(rows.map((row) => row.id)).toEqual([2])
  })
})

describe("row keys", () => {
  it("accepts a row that already has camelCase keys", () => {
    // a CamelCasePlugin on the caller's Kysely instance already returns TS keys
    const { decode } = rowCodec({ dryRun: z.number() }, "postgres")
    expect(decode({ dryRun: 1 })).toEqual({ dryRun: 1 })
    expect(decode({ dry_run: 2 })).toEqual({ dryRun: 2 })
    expect(decode({ dryRun: null })).toEqual({ dryRun: null })
  })
})
