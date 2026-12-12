import { Kysely, PostgresDialect } from "kysely"
import { newDb } from "pg-mem"
import { beforeAll, describe, expect, it } from "vitest"
import { z } from "zod"
import { createOrm, defineSchema } from "../src"

const schema = defineSchema({
  user: {
    columns: { id: z.number().int(), name: z.string() },
    relations: {
      posts: { table: "post", type: "many", from: "id", to: "user_id" },
      profile: { table: "profile", type: "one", from: "id", to: "user_id" }
    }
  },
  post: {
    columns: { id: z.number().int(), user_id: z.number().int(), title: z.string() },
    relations: {
      comments: { table: "comment", type: "many", from: "id", to: "post_id" }
    }
  },
  profile: {
    columns: { id: z.number().int(), user_id: z.number().int(), email: z.string() }
  },
  comment: {
    columns: { id: z.number().int(), post_id: z.number().int(), body: z.string() }
  }
})

let orm: ReturnType<typeof createOrm<typeof schema>>

beforeAll(async () => {
  const mem = newDb()
  const { Pool } = mem.adapters.createPg()
  const db = new Kysely<any>({ dialect: new PostgresDialect({ pool: new Pool() }) })

  await db.schema
    .createTable("user")
    .addColumn("id", "serial", (c) => c.primaryKey())
    .addColumn("name", "text")
    .execute()
  await db.schema
    .createTable("post")
    .addColumn("id", "serial", (c) => c.primaryKey())
    .addColumn("user_id", "integer")
    .addColumn("title", "text")
    .execute()
  await db.schema
    .createTable("profile")
    .addColumn("id", "serial", (c) => c.primaryKey())
    .addColumn("user_id", "integer")
    .addColumn("email", "text")
    .execute()
  await db.schema
    .createTable("comment")
    .addColumn("id", "serial", (c) => c.primaryKey())
    .addColumn("post_id", "integer")
    .addColumn("body", "text")
    .execute()

  await db
    .insertInto("user")
    .values([{ name: "alice" }, { name: "bob" }])
    .execute()
  await db
    .insertInto("post")
    .values([
      { user_id: 1, title: "a1" },
      { user_id: 1, title: "a2" },
      { user_id: 2, title: "b1" }
    ])
    .execute()
  await db
    .insertInto("profile")
    .values([{ user_id: 1, email: "alice@x.com" }])
    .execute()
  await db
    .insertInto("comment")
    .values([
      { post_id: 1, body: "c1" },
      { post_id: 1, body: "c2" },
      { post_id: 3, body: "c3" }
    ])
    .execute()

  orm = createOrm(db, schema)
})

describe("findMany", () => {
  it("returns full rows with no args", async () => {
    const rows = await orm.user.findMany()
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual({ id: 1, name: "alice" })
  })

  it("applies where with equality and operators", async () => {
    const rows = await orm.user.findMany({ where: { id: { in: [1, 2] } } })
    expect(rows).toHaveLength(2)

    const one = await orm.user.findMany({ where: { name: { contains: "lic" } } })
    expect(one.map((u) => u.name)).toEqual(["alice"])

    const gt = await orm.user.findMany({ where: { id: { gt: 1 } } })
    expect(gt.map((u) => u.name)).toEqual(["bob"])
  })

  it("supports OR logic", async () => {
    const rows = await orm.user.findMany({
      where: { OR: [{ name: "alice" }, { name: "bob" }] }
    })
    expect(rows).toHaveLength(2)
  })

  it("applies select and limit", async () => {
    const rows = await orm.user.findMany({ select: { name: true }, limit: 1 })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual({ name: "alice" })
  })
})

describe("relations", () => {
  it("loads a many relation", async () => {
    const rows = await orm.user.findMany({ include: { posts: true } })
    const alice = rows.find((u) => u.name === "alice")!
    expect(alice.posts).toHaveLength(2)
    expect(alice.posts.map((p) => p.title)).toEqual(["a1", "a2"])
  })

  it("loads a one relation as object or null", async () => {
    const rows = await orm.user.findMany({ include: { profile: true } })
    const alice = rows.find((u) => u.name === "alice")!
    const bob = rows.find((u) => u.name === "bob")!
    expect(alice.profile).toEqual({ id: 1, user_id: 1, email: "alice@x.com" })
    expect(bob.profile).toBeNull()
  })

  it("nests includes recursively", async () => {
    const rows = await orm.user.findMany({
      include: { posts: { include: { comments: true } } }
    })
    const alice = rows.find((u) => u.name === "alice")!
    const a1 = alice.posts.find((p) => p.title === "a1")!
    expect(a1.comments).toHaveLength(2)
    expect(a1.comments.map((c) => c.body)).toEqual(["c1", "c2"])
  })

  it("select can pick a relation subset", async () => {
    const rows = await orm.user.findMany({
      select: { name: true, posts: { select: { title: true } } }
    })
    const alice = rows.find((u) => u.name === "alice")!
    expect(alice.posts[0]).toEqual({ title: "a1" })
    expect(Object.prototype.hasOwnProperty.call(alice.posts[0], "id")).toBe(false)
  })
})

describe("findOne", () => {
  it("returns a single row", async () => {
    const row = await orm.user.findOne({ where: { id: 1 } })
    expect(row).toEqual({ id: 1, name: "alice" })
  })

  it("returns null when no match", async () => {
    const row = await orm.user.findOne({ where: { id: 999 } })
    expect(row).toBeNull()
  })
})

describe("transaction", () => {
  it("runs queries inside a transaction scope", async () => {
    const result = await orm.transaction(async (tx) => {
      const users = await tx.user.findMany({ include: { posts: true } })
      return users.map((u) => u.posts.length)
    })
    expect(result).toEqual([2, 1])
  })
})

describe("zod", () => {
  it("emits a reusable zod object per model", () => {
    const parsed = orm.zod.user.parse({ id: 1, name: "x" })
    expect(parsed).toEqual({ id: 1, name: "x" })
  })

  it("validates nested relations recursively", () => {
    const parsed = orm.zod.user.parse({
      id: 1,
      name: "x",
      posts: [
        {
          id: 1,
          user_id: 1,
          title: "t",
          comments: [{ id: 1, post_id: 1, body: "c" }]
        }
      ],
      profile: { id: 1, user_id: 1, email: "e" }
    })
    expect(parsed.posts?.[0]?.comments?.[0]?.body).toBe("c")
    expect(parsed.profile?.email).toBe("e")
  })

  it("allows missing relations (optional) and one-relation null", () => {
    const parsed = orm.zod.user.parse({ id: 1, name: "x", profile: null })
    expect(parsed.profile).toBeNull()
    expect(parsed.posts).toBeUndefined()
  })

  it("rejects invalid data", () => {
    expect(() => orm.zod.user.parse({ id: "no", name: "x" })).toThrow()
  })

  it("rejects an invalid nested relation", () => {
    expect(() =>
      orm.zod.user.parse({ id: 1, name: "x", posts: [{ id: "bad", user_id: 1 }] })
    ).toThrow()
  })
})
