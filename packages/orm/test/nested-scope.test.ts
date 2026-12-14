import { Kysely, SqliteDialect } from "kysely"
import { beforeAll, describe, expect, it } from "vitest"
import { z } from "zod"
import { combine, createOrm, defineTable, many, relations } from "../src"
import { sqliteShim } from "./sqlite-shim"

const user = defineTable({
  columns: { id: z.number().int(), orgId: z.string(), name: z.string() },
  softDelete: false
})
const post = defineTable({
  columns: { id: z.number().int(), orgId: z.string(), userId: z.number().int(), title: z.string() },
  softDelete: false
})

const schema = combine({
  user: relations(user, { posts: many(post, { from: "id", to: "userId" }) }),
  post
})

let db: Kysely<any>

beforeAll(async () => {
  db = new Kysely<any>({ dialect: new SqliteDialect({ database: sqliteShim(":memory:") }) })

  await db.schema
    .createTable("user")
    .addColumn("id", "integer", (c) => c.primaryKey())
    .addColumn("org_id", "text")
    .addColumn("name", "text")
    .execute()
  await db.schema
    .createTable("post")
    .addColumn("id", "integer", (c) => c.primaryKey())
    .addColumn("org_id", "text")
    .addColumn("user_id", "integer")
    .addColumn("title", "text")
    .execute()
})

describe("nested create through the pipeline", () => {
  it("stamps scope on the parent and every child row", async () => {
    const orm = createOrm(db, schema, { dialect: "sqlite", scope: { orgId: "a" } })

    await orm.user.create({
      data: { id: 1, name: "alice", posts: { create: [{ id: 10, title: "first" }] } }
    })

    expect(await orm.user.findMany({})).toEqual([expect.objectContaining({ id: 1, orgId: "a" })])
    expect(await orm.post.findMany({})).toEqual([
      expect.objectContaining({ id: 10, orgId: "a", userId: 1 })
    ])
  })

  it("fires beforeWrite for the parent and each child", async () => {
    const seen: string[] = []
    const orm = createOrm(db, schema, {
      dialect: "sqlite",
      scope: { orgId: "a" },
      hooks: {
        beforeWrite: ({ table }) => {
          seen.push(table)
          return undefined
        }
      }
    })

    await orm.user.create({
      data: {
        id: 2,
        name: "bob",
        posts: { create: [{ id: 20, title: "x" }, { id: 21, title: "y" }] }
      }
    })

    expect(seen).toEqual(["user", "post", "post"])
  })
})

describe("UniqueViolation", () => {
  it("throws a typed error on a duplicate key", async () => {
    const orm = createOrm(db, schema, { dialect: "sqlite", scope: { orgId: "a" } })

    await orm.user.create({ data: { id: 5, name: "carol" } })

    await expect(orm.user.create({ data: { id: 5, name: "carol-dup" } })).rejects.toMatchObject({
      kind: "UniqueViolation"
    })
    expect((await orm.user.create({ data: { id: 6, name: "dave" } })).id).toBe(6)
  })
})

describe("nested create meta", () => {
  it("forwards the caller's meta to every child hook", async () => {
    const seen: { table: string; outbox?: unknown }[] = []
    const orm = createOrm(db, schema, {
      dialect: "sqlite",
      scope: { orgId: "a" },
      hooks: {
        beforeWrite: ({ table, meta }) => {
          seen.push({ table, outbox: meta?.outboxId })
          return undefined
        }
      }
    })

    await orm.user.create({
      data: { id: 30, name: "meta", posts: { create: [{ id: 31, title: "m1" }] } },
      meta: { outboxId: "o-nested" }
    })

    expect(seen).toEqual([
      { table: "user", outbox: "o-nested" },
      { table: "post", outbox: "o-nested" }
    ])
  })
})
