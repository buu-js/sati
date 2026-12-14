import { Kysely, SqliteDialect } from "kysely"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { combine, createOrm, relations, defineTable, many, type OrmWithModels } from "../src"
import { sqliteShim } from "./sqlite-shim"

// D1 is Cloudflare's SQLite: it has no interactive transactions. `dialect:
// "d1"` compiles SQL like sqlite but skips `db.transaction()` in nested
// `create` and the `transaction()` helper (D1 auto-commits each statement).
// Runs on node:sqlite, the same engine D1 uses, so column types and value
// encoding are exercised for real.

const user = defineTable({
  columns: { id: z.number().int(), name: z.string() },
  defaults: ["id"],
  softDelete: false
})
const post = defineTable({
  columns: { id: z.number().int(), user_id: z.number().int(), title: z.string() },
  defaults: ["id"],
  softDelete: false
})

const schema = combine({
  user: relations(user, { posts: many(post, { from: "id", to: "user_id" }) }),
  post
})

let db: Kysely<any>
let orm: OrmWithModels<typeof schema>

beforeAll(async () => {
  db = new Kysely<any>({ dialect: new SqliteDialect({ database: sqliteShim(":memory:") }) })

  await db.schema
    .createTable("user")
    .addColumn("id", "integer", (c) => c.primaryKey())
    .addColumn("name", "text")
    .execute()
  await db.schema
    .createTable("post")
    .addColumn("id", "integer", (c) => c.primaryKey())
    .addColumn("user_id", "integer")
    .addColumn("title", "text")
    .execute()

  orm = createOrm(db, schema, { dialect: "d1" })
})

describe("d1", () => {
  it("nested create writes parent and children without opening a transaction", async () => {
    const tx = vi.spyOn(db, "transaction")
    const user = await orm.user.create({
      data: { name: "alice", posts: { create: [{ title: "p1" }, { title: "p2" }] } }
    })
    expect(tx).not.toHaveBeenCalled()
    expect(user.name).toBe("alice")

    const posts = await orm.post.findMany({ orderBy: { id: "asc" } })
    expect(posts).toEqual([
      { id: 1, user_id: 1, title: "p1" },
      { id: 2, user_id: 1, title: "p2" }
    ])
  })

  it("transaction() runs the callback without a real transaction", async () => {
    const tx = vi.spyOn(db, "transaction")
    const name = await orm.transaction(async (t) => {
      await t.user.create({ data: { name: "bob" } })
      return (await t.user.findOne({ where: { name: "bob" } }))!.name
    })
    expect(tx).not.toHaveBeenCalled()
    expect(name).toBe("bob")
  })
})

describe("batch", () => {
  it("throws on D1 without a binding", async () => {
    await expect(orm.batch([db.selectFrom("user").selectAll()])).rejects.toThrow(/d1: env\.DB/)
  })

  it("delegates to D1.batch with compiled statements", async () => {
    const d1 = {
      prepare: (sql: string) => ({ bind: (...p: unknown[]) => ({ sql, params: p }) }),
      batch: vi.fn(async (stmts: unknown[]) => stmts)
    }
    const d1orm = createOrm(db, schema, { dialect: "d1", d1 })
    await d1orm.batch([
      db.selectFrom("user").selectAll(),
      db.insertInto("post").values({ user_id: 1, title: "x" })
    ])
    expect(d1.batch).toHaveBeenCalledTimes(1)
    const stmts = d1.batch.mock.calls[0][0] as { sql: string; params: unknown[] }[]
    expect(stmts).toHaveLength(2)
    expect(stmts[0].sql).toContain('from "user"')
  })

  it("passes an already-prepared D1 statement through untouched", async () => {
    const prepared = { bind: (...p: unknown[]) => ({ bound: p }) }
    const d1 = {
      prepare: (sql: string) => ({ bind: (...p: unknown[]) => ({ sql, params: p }) }),
      batch: vi.fn(async (stmts: unknown[]) => stmts)
    }
    const d1orm = createOrm(db, schema, { dialect: "d1", d1 })
    await d1orm.batch([prepared, db.selectFrom("user").selectAll()])
    expect(d1.batch.mock.calls[0][0][0]).toBe(prepared)
  })

  it("runs in a transaction on non-D1 dialects", async () => {
    const pgOrm = createOrm(db, schema) // default postgres
    const tx = vi.spyOn(db, "transaction")
    await pgOrm.batch([db.selectFrom("user").selectAll()])
    expect(tx).toHaveBeenCalled()
  })
})
