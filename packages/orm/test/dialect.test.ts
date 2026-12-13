import { Kysely, SqliteDialect } from "kysely"
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite"
import { beforeAll, describe, expect, it } from "vitest"
import { z } from "zod"
import { combine, createOrm, defineTable, type OrmWithModels } from "../src"

// node:sqlite's StatementSync lacks the `reader` flag Kysely's SqliteDriver
// uses to route reads vs writes. This shim infers it from the SQL.
type SqliteStatement = {
  reader: boolean
  all(parameters: readonly unknown[]): unknown[]
  run(parameters: readonly unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint }
  iterate(parameters: readonly unknown[]): IterableIterator<unknown>
}

function sqliteShim(path: string): { close(): void; prepare(sql: string): SqliteStatement } {
  const db = new DatabaseSync(path)
  return {
    close: () => db.close(),
    prepare: (sql: string): SqliteStatement => {
      const stmt: StatementSync = db.prepare(sql)
      const reader =
        sql.trimStart().toLowerCase().startsWith("select") ||
        /\breturning\b/i.test(sql)
      return {
        reader,
        all: (params) => stmt.all(...(params as SQLInputValue[])),
        run: (params) => stmt.run(...(params as SQLInputValue[])),
        iterate: (params) => stmt.iterate(...(params as SQLInputValue[]))
      }
    }
  }
}

// SQLite stores array columns as JSON text. The array operators must run via
// json_each and return correct rows, not throw.
const schema = combine({
  tag: defineTable({
    columns: { id: z.number().int(), names: z.array(z.string()) },
    defaults: ["id"],
    softDelete: false
  })
})

let db: Kysely<any>
let orm: OrmWithModels<typeof schema>

beforeAll(async () => {
  const sqlite = sqliteShim(":memory:")
  db = new Kysely<any>({ dialect: new SqliteDialect({ database: sqlite }) })
  await db.schema
    .createTable("tag")
    .addColumn("id", "integer", (c) => c.primaryKey())
    .addColumn("names", "text")
    .execute()
  await db
    .insertInto("tag")
    .values([
      { names: JSON.stringify(["a", "b"]) },
      { names: JSON.stringify(["b", "c"]) }
    ])
    .execute()
  orm = createOrm(db, schema, { dialect: "sqlite" })
})

describe("sqlite date columns", () => {
  it("round-trips a Date as integer ms via create/findMany", async () => {
    const schema2 = combine({
      event: defineTable({
        columns: { id: z.number().int(), createdAt: z.date() },
        defaults: ["id"],
        softDelete: false
      })
    })
    const sqlite2 = sqliteShim(":memory:")
    const db2 = new Kysely<any>({ dialect: new SqliteDialect({ database: sqlite2 }) })
    await db2.schema
      .createTable("event")
      .addColumn("id", "integer", (c) => c.primaryKey())
      .addColumn("created_at", "integer")
      .execute()
    const orm2 = createOrm(db2, schema2, { dialect: "sqlite" })

    const at = new Date("2024-01-02T03:04:05.678Z")
    const created = await orm2.event.create({ data: { createdAt: at } })
    expect(created.createdAt).toEqual(at)

    // stored as integer milliseconds
    const raw = db2
      .selectFrom("event")
      .selectAll()
    const rows = await raw.execute()
    expect(rows[0].created_at).toBe(at.getTime())

    const found = await orm2.event.findMany()
    expect(found[0].createdAt).toEqual(at)
  })
})

describe("sqlite boolean columns", () => {
  it("round-trips a boolean as 0/1 via create/findMany", async () => {
    const schema2 = combine({
      flag: defineTable({
        columns: { id: z.number().int(), active: z.boolean() },
        defaults: ["id"],
        softDelete: false
      })
    })
    const sqlite2 = sqliteShim(":memory:")
    const db2 = new Kysely<any>({ dialect: new SqliteDialect({ database: sqlite2 }) })
    await db2.schema
      .createTable("flag")
      .addColumn("id", "integer", (c) => c.primaryKey())
      .addColumn("active", "integer")
      .execute()
    const orm2 = createOrm(db2, schema2, { dialect: "sqlite" })

    const created = await orm2.flag.create({ data: { active: true } })
    expect(created.active).toBe(true)

    const raw = await db2.selectFrom("flag").selectAll().execute()
    expect(raw[0].active).toBe(1)

    const found = await orm2.flag.findMany()
    expect(found[0].active).toBe(true)
  })

  it("filters a boolean where clause against the stored integer", async () => {
    const schema2 = combine({
      flag: defineTable({
        columns: { id: z.number().int(), active: z.boolean() },
        defaults: ["id"],
        softDelete: false
      })
    })
    const sqlite2 = sqliteShim(":memory:")
    const db2 = new Kysely<any>({ dialect: new SqliteDialect({ database: sqlite2 }) })
    await db2.schema
      .createTable("flag")
      .addColumn("id", "integer", (c) => c.primaryKey())
      .addColumn("active", "integer")
      .execute()
    const orm2 = createOrm(db2, schema2, { dialect: "sqlite" })
    await orm2.flag.create({ data: { active: true } })
    await orm2.flag.create({ data: { active: false } })

    const rows = await orm2.flag.findMany({
      where: { active: true },
      orderBy: { id: "asc" }
    })
    expect(rows.map((r) => r.id)).toEqual([1])
  })
})

describe("sqlite array operators", () => {
  it("has: element membership", async () => {
    const rows = await orm.tag.findMany({
      where: { names: { has: "a" } },
      select: { id: true }
    })
    expect(rows).toEqual([{ id: 1 }])
  })

  it("hasEvery: contains all listed values", async () => {
    const rows = await orm.tag.findMany({
      where: { names: { hasEvery: ["a", "b"] } },
      select: { id: true }
    })
    expect(rows).toEqual([{ id: 1 }])
  })

  it("hasSome: overlaps any listed value", async () => {
    const rows = await orm.tag.findMany({
      where: { names: { hasSome: ["a", "c"] } },
      select: { id: true },
      orderBy: { id: "asc" }
    })
    expect(rows).toEqual([{ id: 1 }, { id: 2 }])
  })
})
