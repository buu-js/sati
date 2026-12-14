import { Kysely, SqliteDialect } from "kysely"
import { beforeAll, describe, expect, it } from "vitest"
import { z } from "zod"
import { combine, createOrm, defineTable, type WriteContext } from "../src"
import { sqliteShim } from "./sqlite-shim"

const note = defineTable({
  columns: { id: z.number().int(), body: z.string() },
  softDelete: false
})
const audit = defineTable({
  columns: { id: z.number().int(), noteId: z.number().int(), kind: z.string() },
  softDelete: false
})

const schema = combine({ note, audit })
let db: Kysely<any>

beforeAll(async () => {
  db = new Kysely<any>({ dialect: new SqliteDialect({ database: sqliteShim(":memory:") }) })
  await db.schema
    .createTable("note")
    .addColumn("id", "integer", (c) => c.primaryKey())
    .addColumn("body", "text")
    .execute()
  await db.schema
    .createTable("audit")
    .addColumn("id", "integer", (c) => c.primaryKey())
    .addColumn("note_id", "integer")
    .addColumn("kind", "text")
    .execute()
})

describe("beforeWrite context", () => {
  it("receives where and per-call meta", async () => {
    let captured: WriteContext | undefined
    const orm = createOrm(db, schema, {
      dialect: "sqlite",
      hooks: {
        beforeWrite: (context) => {
          captured = context
          return undefined
        }
      }
    })

    await orm.note.create({ data: { id: 1, body: "a" } })
    await orm.note.update({ where: { id: 1 }, data: { body: "b" }, meta: { outboxId: "o1" } })

    expect(captured?.operation).toBe("update")
    expect(captured?.where).toEqual({ id: 1 })
    expect(captured?.meta).toEqual({ outboxId: "o1" })
  })
})

describe("before/after ordering", () => {
  it("runs a before statement before a hard delete", async () => {
    const orm = createOrm(db, schema, {
      dialect: "sqlite",
      hooks: {
        beforeWrite: ({ operation, where }) => {
          if (operation !== "destroy") return undefined
          const id = (where as { id: number }).id
          return {
            before: db.insertInto("audit").values({ id: id * 100, note_id: id, kind: "gone" })
          }
        }
      }
    })

    await orm.note.create({ data: { id: 2, body: "to-delete" } })
    await orm.note.destroy({ where: { id: 2 } })

    const gone = await db.selectFrom("note").selectAll().where("id", "=", 2).execute()
    expect(gone).toEqual([])
    const trail = await db.selectFrom("audit").selectAll().where("note_id", "=", 2).execute()
    expect(trail).toEqual([expect.objectContaining({ note_id: 2, kind: "gone" })])
  })

  it("treats a bare returned statement as after", async () => {
    const orm = createOrm(db, schema, {
      dialect: "sqlite",
      hooks: {
        beforeWrite: ({ operation, data }) =>
          operation === "create"
            ? db
                .insertInto("audit")
                .values({
                  id: (data as { id: number }).id + 1000,
                  note_id: (data as { id: number }).id,
                  kind: "made"
                })
            : undefined
      }
    })

    await orm.note.create({ data: { id: 3, body: "kept" } })
    const trail = await db.selectFrom("audit").selectAll().where("note_id", "=", 3).execute()
    expect(trail).toEqual([expect.objectContaining({ note_id: 3, kind: "made" })])
  })
})
