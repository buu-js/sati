import { Kysely, SqliteDialect } from "kysely"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { combine, createOrm, defineTable } from "../src"
import { scopeOf } from "../src/runtime/model/where"
import { sqliteShim } from "./sqlite-shim"

const note = defineTable({
  columns: { id: z.number().int(), orgId: z.string(), body: z.string() },
  softDelete: false
})
const audit = defineTable({
  columns: { id: z.number().int(), noteId: z.number().int(), kind: z.string() },
  softDelete: false
})

const schema = combine({ note, audit })

let db: Kysely<any>

it("resolves the scoped column set once per table", () => {
  const scope = { orgId: "o1", unrelated: "x" }
  const ctx = { db, schema, table: "note", softDelete: false, dialect: "sqlite", scope } as const
  const first = scopeOf(ctx)
  expect(first).toEqual({ orgId: "o1" })
  // cached: the same scope and table hand back the same object
  expect(scopeOf({ ...ctx })).toBe(first)
  expect(scopeOf({ ...ctx, scope: { orgId: "o2" } })).toEqual({ orgId: "o2" })
  // audit has no org column, so the whole scope is ignored
  expect(scopeOf({ ...ctx, table: "audit" })).toBeUndefined()
})

beforeAll(async () => {
  db = new Kysely<any>({ dialect: new SqliteDialect({ database: sqliteShim(":memory:") }) })

  await db.schema
    .createTable("note")
    .addColumn("id", "integer", (c) => c.primaryKey())
    .addColumn("org_id", "text")
    .addColumn("body", "text")
    .execute()
  await db.schema
    .createIndex("note_body_uniq")
    .on("note")
    .column("body")
    .unique()
    .execute()
  await db.schema
    .createTable("audit")
    .addColumn("id", "integer", (c) => c.primaryKey())
    .addColumn("note_id", "integer")
    .addColumn("kind", "text")
    .execute()
})

// `db` here has no CamelCasePlugin, so the hook builds its audit insert with
// snake_case columns, exactly as a caller owning its own Kysely would.
function auditFor(data: unknown) {
  const id = (data as { id: number }).id
  return db
    .insertInto("audit")
    .values({ id, note_id: id, kind: "created" })
}

describe("scope", () => {
  it("filters reads to the tenant and stamps writes with it", async () => {
    const a = createOrm(db, schema, { dialect: "sqlite", scope: { orgId: "a" } })
    const b = createOrm(db, schema, { dialect: "sqlite", scope: { orgId: "b" } })

    await a.note.create({ data: { id: 1, body: "a-one" } })
    await b.note.create({ data: { id: 2, body: "b-one" } })

    expect(await a.note.findMany({})).toEqual([expect.objectContaining({ id: 1, orgId: "a" })])
    expect(await b.note.findMany({})).toEqual([expect.objectContaining({ id: 2, orgId: "b" })])

    // A scoped read for another tenant's id finds nothing.
    expect(await a.note.findOne({ where: { id: 2 } })).toBeNull()
  })

  it("does not let an upsert overwrite another tenant through a shared unique key", async () => {
    const a = createOrm(db, schema, { dialect: "sqlite", scope: { orgId: "a" } })
    const b = createOrm(db, schema, { dialect: "sqlite", scope: { orgId: "b" } })

    await a.note.create({ data: { id: 10, body: "shared" } })

    const conflicted = await b.note.upsert({
      on: "body",
      data: { id: 11, body: "shared" }
    })

    expect(conflicted).toBeUndefined()
    const aRows = await a.note.findMany({ where: { body: "shared" } })
    expect(aRows).toEqual([expect.objectContaining({ id: 10, orgId: "a" })])
  })
})

describe("write hooks", () => {
  it("runs beforeWrite in the same unit and afterWrite with the returned rows", async () => {
    let afterRows: unknown[] = []
    const orm = createOrm(db, schema, {
      dialect: "sqlite",
      scope: { orgId: "a" },
      hooks: {
        beforeWrite: ({ operation, data }) => (operation === "create" ? auditFor(data) : undefined),
        afterWrite: ({ rows }) => {
          afterRows = rows
        }
      }
    })

    const row = await orm.note.create({ data: { id: 5, body: "logged" } })
    expect(row).toEqual(expect.objectContaining({ id: 5 }))

    const audits = await db.selectFrom("audit").selectAll().execute()
    expect(audits).toEqual([expect.objectContaining({ note_id: 5, kind: "created" })])
    expect(afterRows).toEqual([expect.objectContaining({ id: 5 })])
  })

  it("rolls the audit row back when the main write fails", async () => {
    const orm = createOrm(db, schema, {
      dialect: "sqlite",
      scope: { orgId: "a" },
      hooks: {
        beforeWrite: ({ operation, data }) => (operation === "create" ? auditFor(data) : undefined)
      }
    })

    await orm.note.create({ data: { id: 6, body: "good" } })
    const before = await db.selectFrom("audit").selectAll().execute()

    // Reusing a primary key fails the main insert and must undo the audit row too.
    await expect(orm.note.create({ data: { id: 6, body: "again" } })).rejects.toThrow()
    const after = await db.selectFrom("audit").selectAll().execute()
    expect(after).toEqual(before)
  })
})

describe("write hooks on D1", () => {
  it("joins the hook statement into one D1 batch", async () => {
    const d1 = {
      prepare: (sql: string) => ({ bind: (...p: unknown[]) => ({ sql, params: p }) }),
      batch: vi.fn(async (stmts: unknown[]) =>
        stmts.map((_s, i) => ({ results: i === 0 ? [{ id: 7 }] : [] }))
      )
    }
    const orm = createOrm(db, schema, {
      dialect: "d1",
      d1,
      scope: { orgId: "a" },
      hooks: {
        beforeWrite: ({ operation, data }) => (operation === "create" ? auditFor(data) : undefined)
      }
    })

    await orm.note.create({ data: { id: 7, body: "d1" } })
    expect(d1.batch).toHaveBeenCalledTimes(1)
    const stmts = d1.batch.mock.calls[0][0] as unknown[]
    expect(stmts).toHaveLength(2)
  })
})

describe("withScope", () => {
  it("derives a scoped orm from a base orm without leaking tenants", async () => {
    const base = createOrm(db, schema, { dialect: "sqlite" })

    const a = base.withScope({ orgId: "wa" })
    const b = base.withScope({ orgId: "wb" })

    await a.note.create({ data: { id: 20, body: "a-scoped" } })
    await b.note.create({ data: { id: 21, body: "b-scoped" } })

    expect(await a.note.findMany({})).toEqual([expect.objectContaining({ id: 20, orgId: "wa" })])
    expect(await b.note.findMany({})).toEqual([expect.objectContaining({ id: 21, orgId: "wb" })])

    // The base orm is unscoped and sees every tenant's rows.
    const all = await base.note.findMany({})
    expect(all.some((r) => r.orgId === "wa")).toBe(true)
    expect(all.some((r) => r.orgId === "wb")).toBe(true)
  })
})

describe("upsert scope", () => {
  it("stamps the scope tenant on insert", async () => {
    const orm = createOrm(db, schema, { dialect: "sqlite", scope: { orgId: "a" } })
    await orm.note.upsert({ on: "id", data: { id: 90, body: "stamped" } })
    expect(await orm.note.findOne({ where: { id: 90 } })).toMatchObject({ id: 90, orgId: "a" })
  })
})
