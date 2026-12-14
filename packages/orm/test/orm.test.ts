import { Kysely, PostgresDialect } from "kysely"
import { newDb } from "pg-mem"
import { beforeAll, describe, expect, it } from "vitest"
import { z } from "zod"
import { combine, createOrm, relations, defineTable, many, one, type OrmWithModels } from "../src"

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
const profile = defineTable({
  columns: { id: z.number().int(), user_id: z.number().int(), email: z.string() },
  defaults: ["id"],
  softDelete: false
})
const comment = defineTable({
  columns: { id: z.number().int(), post_id: z.number().int(), body: z.string() },
  defaults: ["id"],
  softDelete: false
})

const schema = combine({
  user: relations(user, {
    posts: many(post, { from: "id", to: "user_id" }),
    profile: one(profile, { from: "id", to: "user_id" })
  }),
  post: relations(post, {
    comments: many(comment, { from: "id", to: "post_id" })
  }),
  profile,
  comment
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

  it("negates a single filter and a list of filters", async () => {
    const single = await orm.user.findMany({ where: { NOT: { id: 1 } } })
    expect(single.map((u) => u.name)).toEqual(["bob"])

    // a list means NOT (a AND b), so alice is excluded and bob survives
    const list = await orm.user.findMany({ where: { NOT: [{ name: "alice" }, { id: 1 }] } })
    expect(list.map((u) => u.name)).toEqual(["bob"])
    const explicit = await orm.user.findMany({
      where: { NOT: { AND: [{ name: "alice" }, { id: 1 }] } }
    })
    expect(list).toEqual(explicit)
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

describe("write methods", () => {
  it("create inserts and returns the row", async () => {
    const row = await orm.user.create({ data: { name: "carol" } })
    expect(row).toMatchObject({ name: "carol" })
    expect(row.id).toBeGreaterThan(2)
    const found = await orm.user.findOne({ where: { id: row.id } })
    expect(found).toEqual(row)
  })

  it("createMany inserts several rows in one query", async () => {
    const rows = await orm.user.createMany({ data: [{ name: "d1" }, { name: "d2" }] })
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => r.name).sort()).toEqual(["d1", "d2"])
    const all = await orm.user.findMany()
    expect(all.some((u) => u.name === "d1")).toBe(true)
  })

  it("update changes matching rows and returns them", async () => {
    const rows = await orm.user.update({
      where: { name: "bob" },
      data: { name: "bob-renamed" }
    })
    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe("bob-renamed")
    const bob = await orm.user.findOne({ where: { name: "bob-renamed" } })
    expect(bob).not.toBeNull()
  })

  it("destroy hard-deletes matching rows", async () => {
    const rows = await orm.user.destroy({ where: { name: "d1" } })
    expect(rows).toHaveLength(1)
    const gone = await orm.user.findOne({ where: { name: "d1" } })
    expect(gone).toBeNull()
  })
})

describe("soft delete", () => {
  const user = defineTable({
    columns: { id: z.number().int(), name: z.string() },
    defaults: ["id"]
  })
  const post = defineTable({
    columns: { id: z.number().int(), user_id: z.number().int(), title: z.string() },
    defaults: ["id"]
  })

  const softSchema = combine({
    user: relations(user, { posts: many(post, { from: "id", to: "user_id" }) }),
    post
  })

  let softOrm: ReturnType<typeof createOrm<typeof softSchema>>

  beforeAll(async () => {
    const mem = newDb()
    const { Pool } = mem.adapters.createPg()
    const db = new Kysely<any>({ dialect: new PostgresDialect({ pool: new Pool() }) })

    await db.schema
      .createTable("user")
      .addColumn("id", "serial", (c) => c.primaryKey())
      .addColumn("name", "text")
      .addColumn("deleted_at", "timestamptz")
      .execute()
    await db.schema
      .createTable("post")
      .addColumn("id", "serial", (c) => c.primaryKey())
      .addColumn("user_id", "integer")
      .addColumn("title", "text")
      .addColumn("deleted_at", "timestamptz")
      .execute()

    softOrm = createOrm(db, softSchema)
  })

  it("remove soft-deletes and hides the row from reads", async () => {
    const created = await softOrm.user.create({ data: { name: "ghost" } })
    expect(created.deletedAt).toBeNull()

    const removed = await softOrm.user.remove({ where: { id: created.id } })
    expect(removed).toHaveLength(1)
    expect(removed[0].deletedAt).not.toBeNull()

    expect(await softOrm.user.findOne({ where: { id: created.id } })).toBeNull()
    expect(await softOrm.user.findMany()).toHaveLength(0)
  })

  it("restore clears the flag and makes the row visible again", async () => {
    const created = await softOrm.user.create({ data: { name: "phoenix" } })
    await softOrm.user.remove({ where: { id: created.id } })
    expect(await softOrm.user.findOne({ where: { id: created.id } })).toBeNull()

    const restored = await softOrm.user.restore({ where: { id: created.id } })
    expect(restored).toHaveLength(1)
    expect(restored[0].deletedAt).toBeNull()
    expect(await softOrm.user.findOne({ where: { id: created.id } })).not.toBeNull()
  })

  it("destroy hard-deletes even a soft-deleted row", async () => {
    const created = await softOrm.user.create({ data: { name: "doomed" } })
    await softOrm.user.remove({ where: { id: created.id } })
    const deleted = await softOrm.user.destroy({ where: { id: created.id } })
    expect(deleted).toHaveLength(1)
    // even a restore can't bring back a hard-deleted row
    expect(await softOrm.user.restore({ where: { id: created.id } })).toHaveLength(0)
  })

  it("filters soft-deleted rows out of relations", async () => {
    const user = await softOrm.user.create({ data: { name: "rel" } })
    const p1 = await softOrm.post.create({ data: { user_id: user.id, title: "keep" } })
    const p2 = await softOrm.post.create({ data: { user_id: user.id, title: "drop" } })
    await softOrm.post.remove({ where: { id: p2.id } })

    const rows = await softOrm.user.findMany({
      where: { id: user.id },
      include: { posts: true }
    })
    expect(rows[0].posts.map((p) => p.title)).toEqual(["keep"])
    expect(rows[0].posts.some((p) => p.id === p1.id)).toBe(true)
    expect(rows[0].posts.some((p) => p.id === p2.id)).toBe(false)
  })
})

describe("relation-level where", () => {
  it("filters a many relation by where", async () => {
    const rows = await orm.user.findMany({
      where: { name: "alice" },
      include: { posts: { where: { title: "a1" } } }
    })
    expect(rows).toHaveLength(1)
    expect(rows[0].posts).toHaveLength(1)
    expect(rows[0].posts[0].title).toBe("a1")
  })

  it("filters nested relation children", async () => {
    const rows = await orm.user.findMany({
      include: { posts: { include: { comments: { where: { body: "c1" } } } } }
    })
    const alice = rows.find((u) => u.name === "alice")!
    const a1 = alice.posts.find((p) => p.title === "a1")!
    expect(a1.comments.map((c) => c.body)).toEqual(["c1"])
  })

  it("relation where works with select on the child", async () => {
    const rows = await orm.user.findMany({
      where: { name: "alice" },
      include: { posts: { where: { title: "a1" }, select: { title: true } } }
    })
    expect(rows[0].posts).toEqual([{ title: "a1" }])
  })

  it("findOne supports relation where", async () => {
    const row = await orm.user.findOne({
      where: { name: "alice" },
      include: { posts: { where: { title: "a1" } } }
    })
    expect(row?.posts.map((p) => p.title)).toEqual(["a1"])
  })
})

describe("orderBy and count", () => {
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
  const comment = defineTable({
    columns: { id: z.number().int(), post_id: z.number().int(), body: z.string() },
    defaults: ["id"],
    softDelete: false
  })

  const sortSchema = combine({
    user: relations(user, { posts: many(post, { from: "id", to: "user_id" }) }),
    post: relations(post, { comments: many(comment, { from: "id", to: "post_id" }) }),
    comment
  })

  let so: ReturnType<typeof createOrm<typeof sortSchema>>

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
      .createTable("comment")
      .addColumn("id", "serial", (c) => c.primaryKey())
      .addColumn("post_id", "integer")
      .addColumn("body", "text")
      .execute()

    await db
      .insertInto("user")
      .values([{ name: "alice" }, { name: "bob" }, { name: "carol" }])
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
      .insertInto("comment")
      .values([
        { post_id: 1, body: "c1" },
        { post_id: 1, body: "c2" },
        { post_id: 3, body: "c3" }
      ])
      .execute()

    so = createOrm(db, sortSchema)
  })

  it("orders root rows ascending", async () => {
    const rows = await so.user.findMany({ orderBy: { name: "asc" } })
    expect(rows.map((u) => u.name)).toEqual(["alice", "bob", "carol"])
  })

  it("orders descending and accepts arrays", async () => {
    const rows = await so.user.findMany({ orderBy: [{ name: "desc" }] })
    expect(rows.map((u) => u.name)).toEqual(["carol", "bob", "alice"])
  })

  it("orders a relation's children", async () => {
    const rows = await so.user.findMany({
      where: { name: "alice" },
      include: { posts: { orderBy: { title: "desc" } } }
    })
    expect(rows[0].posts.map((p) => p.title)).toEqual(["a2", "a1"])
  })

  it("orders nested relation children", async () => {
    const rows = await so.user.findMany({
      where: { name: "alice" },
      include: { posts: { include: { comments: { orderBy: { body: "desc" } } } } }
    })
    const a1 = rows[0].posts.find((p) => p.title === "a1")!
    expect(a1.comments.map((c) => c.body)).toEqual(["c2", "c1"])
  })

  it("counts all rows", async () => {
    expect(await so.user.count()).toBe(3)
  })

  it("counts with a where filter", async () => {
    expect(await so.user.count({ where: { name: "alice" } })).toBe(1)
    expect(await so.user.count({ where: { name: { contains: "o" } } })).toBe(2)
  })
})

describe("aggregate", () => {
  const aggSchema = combine({
    post: defineTable({
      columns: {
        id: z.number().int(),
        user_id: z.number().int(),
        views: z.number().int()
      },
      defaults: ["id"],
      softDelete: false
    })
  })

  let ao: ReturnType<typeof createOrm<typeof aggSchema>>

  beforeAll(async () => {
    const mem = newDb()
    const { Pool } = mem.adapters.createPg()
    const db = new Kysely<any>({ dialect: new PostgresDialect({ pool: new Pool() }) })
    await db.schema
      .createTable("post")
      .addColumn("id", "serial", (c) => c.primaryKey())
      .addColumn("user_id", "integer")
      .addColumn("views", "integer")
      .execute()
    await db
      .insertInto("post")
      .values([
        { user_id: 1, views: 10 },
        { user_id: 1, views: 20 },
        { user_id: 2, views: 5 }
      ])
      .execute()
    ao = createOrm(db, aggSchema)
  })

  it("aggregates count, sum, avg, min, max", async () => {
    const r = await ao.post.aggregate({
      _count: { _all: true, views: true },
      _sum: { views: true },
      _avg: { views: true },
      _min: { views: true },
      _max: { views: true }
    })
    expect(r._count).toEqual({ _all: 3, views: 3 })
    expect(r._sum).toEqual({ views: 35 })
    expect(r._avg).toEqual({ views: 35 / 3 })
    expect(r._min).toEqual({ views: 5 })
    expect(r._max).toEqual({ views: 20 })
  })

  it("aggregate respects where", async () => {
    const r = await ao.post.aggregate({
      where: { user_id: 1 },
      _sum: { views: true },
      _count: { _all: true }
    })
    expect(r._sum).toEqual({ views: 30 })
    expect(r._count).toEqual({ _all: 2 })
  })

  it("groupBy returns one row per group with aggregates", async () => {
    const rows = await ao.post.groupBy({
      by: "user_id",
      _count: { _all: true },
      _sum: { views: true },
      orderBy: { user_id: "asc" }
    })
    expect(rows).toEqual([
      { user_id: 1, _count: { _all: 2 }, _sum: { views: 30 } },
      { user_id: 2, _count: { _all: 1 }, _sum: { views: 5 } }
    ])
  })

  it("groupBy supports multiple by columns", async () => {
    const rows = await ao.post.groupBy({
      by: ["user_id"],
      _max: { views: true }
    })
    expect(rows.find((r) => r.user_id === 1)?._max).toEqual({ views: 20 })
  })
})

describe("upsert and atomic updates", () => {
  const upSchema = combine({
    user: defineTable({
      columns: {
        id: z.number().int(),
        email: z.string(),
        name: z.string(),
        views: z.number().int()
      },
      defaults: ["id"],
      softDelete: false
    })
  })

  let uo: ReturnType<typeof createOrm<typeof upSchema>>

  beforeAll(async () => {
    const mem = newDb()
    const { Pool } = mem.adapters.createPg()
    const db = new Kysely<any>({ dialect: new PostgresDialect({ pool: new Pool() }) })
    await db.schema
      .createTable("user")
      .addColumn("id", "serial", (c) => c.primaryKey())
      .addColumn("email", "text", (c) => c.unique())
      .addColumn("name", "text")
      .addColumn("views", "integer")
      .execute()
    await db
      .insertInto("user")
      .values({ email: "a@x", name: "alice", views: 5 })
      .execute()
    uo = createOrm(db, upSchema)
  })

  it("upsert inserts when missing", async () => {
    const row = await uo.user.upsert({
      on: "email",
      data: { email: "b@x", name: "bob", views: 1 }
    })
    expect(row?.name).toBe("bob")
    expect(await uo.user.count({ where: { email: "b@x" } })).toBe(1)
  })

  it("upsert updates on conflict", async () => {
    const row = await uo.user.upsert({
      on: "email",
      data: { email: "a@x", name: "alice2", views: 5 }
    })
    expect(row?.name).toBe("alice2")
    expect(await uo.user.count({ where: { email: "a@x" } })).toBe(1)
  })

  it("upsert accepts a partial update on conflict", async () => {
    const row = await uo.user.upsert({
      on: "email",
      data: { email: "a@x", name: "ignored", views: 99 },
      update: { name: "kept" }
    })
    expect(row?.name).toBe("kept")
    expect(row?.views).toBe(5) // untouched by partial update
  })

  // Atomic arithmetic (increment/decrement/multiply/divide) runs via bound
  // params, which pg-mem cannot execute; covered in the real-Postgres smoke
  // suite (test/pg.smoke.test.ts).
})

describe("relation filters (some/every/none)", () => {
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

  const relSchema = combine({
    user: relations(user, { posts: many(post, { from: "id", to: "user_id" }) }),
    post
  })

  it("generates an EXISTS subquery for some and a NOT EXISTS for none/every", async () => {
    const mem = newDb()
    const { Pool } = mem.adapters.createPg()
    const captured: string[] = []
    const pool = new Proxy(new Pool(), {
      get(t, k) {
        if (k === "query")
          return (text: string, params: unknown[]) => {
            captured.push(text)
            return t.query(text, params)
          }
        return t[k]
      }
    })
    const db = new Kysely<any>({ dialect: new PostgresDialect({ pool }) })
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

    const orm = createOrm(db, relSchema)

    // capture only the findMany query (skip DDL/seed)
    captured.length = 0
    await orm.user
      .findMany({ where: { posts: { some: { title: "a1" } } } })
      .catch(() => {})
    const someSql = captured.find((s) => s.includes("exists")) ?? ""
    expect(someSql).toContain("exists")
    expect(someSql).toContain("select 1")
    expect(someSql).toContain('"post"."user_id" = "user"."id"')
    expect(someSql).toContain('"title" = $1')

    captured.length = 0
    await orm.user
      .findMany({ where: { posts: { none: { title: "a1" } } } })
      .catch(() => {})
    const noneSql = captured.find((s) => s.includes("exists")) ?? ""
    expect(noneSql).toContain("not exists")

    captured.length = 0
    await orm.user
      .findMany({ where: { posts: { every: { title: { startsWith: "a" } } } } })
      .catch(() => {})
    const everySql = captured.find((s) => s.includes("exists")) ?? ""
    expect(everySql).toContain("not exists")
    expect(everySql).toContain('not "title" like')
  })
})

describe("distinct and cursor", () => {
  const dcSchema = combine({
    user: defineTable({
      columns: { id: z.number().int(), name: z.string(), team: z.string() },
      defaults: ["id"],
      softDelete: false
    })
  })

  let dc: ReturnType<typeof createOrm<typeof dcSchema>>

  beforeAll(async () => {
    const mem = newDb()
    const { Pool } = mem.adapters.createPg()
    const db = new Kysely<any>({ dialect: new PostgresDialect({ pool: new Pool() }) })
    await db.schema
      .createTable("user")
      .addColumn("id", "serial", (c) => c.primaryKey())
      .addColumn("name", "text")
      .addColumn("team", "text")
      .execute()
    await db
      .insertInto("user")
      .values([
        { name: "a", team: "red" },
        { name: "b", team: "red" },
        { name: "c", team: "blue" }
      ])
      .execute()
    dc = createOrm(db, dcSchema)
  })

  it("distinct returns unique column values", async () => {
    const teams = await dc.user.findMany({
      distinct: ["team"],
      orderBy: { team: "asc" }
    })
    expect(teams.map((t) => t.team)).toEqual(["blue", "red"])
  })

  it("cursor paginates after a keyset value", async () => {
    const page1 = await dc.user.findMany({ orderBy: { id: "asc" }, limit: 2 })
    expect(page1.map((u) => u.id)).toEqual([1, 2])

    const last = page1[page1.length - 1].id
    const page2 = await dc.user.findMany({
      orderBy: { id: "asc" },
      cursor: { id: last },
      limit: 2
    })
    expect(page2.map((u) => u.id)).toEqual([3])
  })

  it("cursor respects descending order", async () => {
    const rows = await dc.user.findMany({
      orderBy: { id: "desc" },
      cursor: { id: 2 },
      limit: 10
    })
    expect(rows.map((u) => u.id)).toEqual([1])
  })

})

describe("cursor on a multi-word camelCase column", () => {
  const pSchema = combine({
    user: defineTable({
      columns: { id: z.number().int(), teamId: z.number().int() },
      defaults: ["id"],
      softDelete: false
    })
  })

  let p: OrmWithModels<typeof pSchema>

  beforeAll(async () => {
    const mem = newDb()
    const { Pool } = mem.adapters.createPg()
    const db = new Kysely<any>({ dialect: new PostgresDialect({ pool: new Pool() }) })
    await db.schema
      .createTable("user")
      .addColumn("id", "serial", (c) => c.primaryKey())
      .addColumn("team_id", "integer")
      .execute()
    await db.insertInto("user").values([{ team_id: 1 }, { team_id: 2 }, { team_id: 3 }]).execute()
    p = createOrm(db, pSchema)
  })

  it("resolves the camelCase cursor key against its snake physical column", async () => {
    const rows = await p.user.findMany({
      orderBy: { id: "asc" },
      cursor: { id: 1, teamId: 3 },
      limit: 10
    })
    expect(rows.map((u) => u.id)).toEqual([2, 3])
  })
})

describe("includeDeleted", () => {
  const softSchema = combine({
    user: defineTable({
      columns: { id: z.number().int(), name: z.string() },
      defaults: ["id"]
    })
  })

  let so: ReturnType<typeof createOrm<typeof softSchema>>

  beforeAll(async () => {
    const mem = newDb()
    const { Pool } = mem.adapters.createPg()
    const db = new Kysely<any>({ dialect: new PostgresDialect({ pool: new Pool() }) })
    await db.schema
      .createTable("user")
      .addColumn("id", "serial", (c) => c.primaryKey())
      .addColumn("name", "text")
      .addColumn("deleted_at", "timestamptz")
      .execute()
    await db
      .insertInto("user")
      .values([{ name: "alive" }, { name: "gone" }])
      .execute()
    so = createOrm(db, softSchema)
    await so.user.remove({ where: { name: "gone" } })
  })

  it("hides soft-deleted rows by default", async () => {
    expect(await so.user.count()).toBe(1)
    expect((await so.user.findMany()).map((u) => u.name)).toEqual(["alive"])
  })

  it("includeDeleted reveals them", async () => {
    expect(await so.user.count({ includeDeleted: true })).toBe(2)
    const rows = await so.user.findMany({
      includeDeleted: true,
      orderBy: { id: "asc" }
    })
    expect(rows.map((u) => u.name)).toEqual(["alive", "gone"])
  })
})

describe("nested writes", () => {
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
  const comment = defineTable({
    columns: { id: z.number().int(), post_id: z.number().int(), body: z.string() },
    defaults: ["id"],
    softDelete: false
  })

  const nsSchema = combine({
    user: relations(user, { posts: many(post, { from: "id", to: "user_id" }) }),
    post: relations(post, { comments: many(comment, { from: "id", to: "post_id" }) }),
    comment
  })

  let no: ReturnType<typeof createOrm<typeof nsSchema>>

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
      .createTable("comment")
      .addColumn("id", "serial", (c) => c.primaryKey())
      .addColumn("post_id", "integer")
      .addColumn("body", "text")
      .execute()
    no = createOrm(db, nsSchema)
  })

  it("creates a parent with nested children in one transaction", async () => {
    const user = await no.user.create({
      data: { name: "alice", posts: { create: [{ title: "p1" }, { title: "p2" }] } }
    })
    expect(user.name).toBe("alice")
    expect(user.id).toBeGreaterThan(0)

    const posts = await no.post.findMany({
      where: { user_id: user.id },
      orderBy: { id: "asc" }
    })
    expect(posts.map((p) => p.title)).toEqual(["p1", "p2"])
    expect(posts.every((p) => p.user_id === user.id)).toBe(true)
  })

  it("plain create still works without nested relations", async () => {
    const user = await no.user.create({ data: { name: "bob" } })
    expect(user.name).toBe("bob")
  })

  it("recurses into grandchildren", async () => {
    const user = await no.user.create({
      data: {
        name: "carol",
        posts: {
          create: [
            { title: "p1", comments: { create: [{ body: "c1" }, { body: "c2" }] } }
          ]
        }
      }
    })
    expect(user.name).toBe("carol")

    const posts = await no.post.findMany({
      where: { user_id: user.id },
      include: { comments: true }
    })
    const p1 = posts.find((p) => p.title === "p1")!
    expect(p1.comments.map((c) => c.body).sort()).toEqual(["c1", "c2"])
  })
})

// Array operators (has/hasEvery/hasSome) execute against real Postgres in
// test/pg.smoke.test.ts; pg-mem cannot create text[] columns.

describe("nested connect and createMany", () => {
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

  const csSchema = combine({
    user: relations(user, { posts: many(post, { from: "id", to: "user_id" }) }),
    post
  })

  let co: ReturnType<typeof createOrm<typeof csSchema>>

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
    // orphan posts to connect later
    await db
      .insertInto("post")
      .values([
        { user_id: 0, title: "p1" },
        { user_id: 0, title: "p2" }
      ])
      .execute()
    co = createOrm(db, csSchema)
  })

  it("createMany bulk-inserts children", async () => {
    const user = await co.user.create({
      data: {
        name: "alice",
        posts: { createMany: { data: [{ title: "x" }, { title: "y" }] } }
      }
    })
    const posts = await co.post.findMany({
      where: { user_id: user.id },
      orderBy: { id: "asc" }
    })
    expect(posts.map((p) => p.title)).toEqual(["x", "y"])
  })

  it("connect re-parents existing rows", async () => {
    const user = await co.user.create({
      data: { name: "bob", posts: { connect: [{ id: 1 }, { id: 2 }] } }
    })
    const posts = await co.post.findMany({
      where: { user_id: user.id },
      orderBy: { id: "asc" }
    })
    expect(posts.map((p) => p.title)).toEqual(["p1", "p2"])
  })
})

describe("nested disconnect", () => {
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

  const dsSchema = combine({
    user: relations(user, { posts: many(post, { from: "id", to: "user_id" }) }),
    post
  })

  let do_: ReturnType<typeof createOrm<typeof dsSchema>>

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
    // orphan posts to connect/disconnect later
    await db
      .insertInto("post")
      .values([
        { user_id: null, title: "a" },
        { user_id: null, title: "b" },
        { user_id: null, title: "c" }
      ])
      .execute()
    do_ = createOrm(db, dsSchema)
  })

  it("connect + create combine on the same relation", async () => {
    const user = await do_.user.create({
      data: {
        name: "alice",
        posts: { connect: [{ id: 1 }], create: [{ title: "new" }] }
      }
    })
    const posts = await do_.post.findMany({
      where: { user_id: user.id },
      orderBy: { id: "asc" }
    })
    expect(posts.map((p) => p.title).sort()).toEqual(["a", "new"])
  })

  it("disconnect clears specific children", async () => {
    const user = await do_.user.create({
      data: {
        name: "bob",
        posts: { connect: [{ id: 1 }, { id: 2 }], disconnect: [{ id: 2 }] }
      }
    })
    const posts = await do_.post.findMany({ where: { user_id: user.id } })
    expect(posts.map((p) => p.title)).toEqual(["a"])
  })

  it("disconnectAll clears all children", async () => {
    const user = await do_.user.create({
      data: { name: "carol", posts: { connect: [{ id: 1 }, { id: 2 }, { id: 3 }] } }
    })
    expect((await do_.post.findMany({ where: { user_id: user.id } })).length).toBe(3)

    await do_.user.create({
      data: { name: "dave", posts: { connect: [{ id: 3 }], disconnectAll: true } }
    })
    // post 3 was connected to dave then disconnected by disconnectAll
    expect((await do_.post.findMany({ where: { user_id: 4 } })).length).toBe(0)
  })
})

describe("aggregate and groupBy includeDeleted", () => {
  const aggSchema = combine({
    user: defineTable({
      columns: { id: z.number().int(), name: z.string() },
      defaults: ["id"]
    })
  })

  let ao: ReturnType<typeof createOrm<typeof aggSchema>>

  beforeAll(async () => {
    const mem = newDb()
    const { Pool } = mem.adapters.createPg()
    const db = new Kysely<any>({ dialect: new PostgresDialect({ pool: new Pool() }) })
    await db.schema
      .createTable("user")
      .addColumn("id", "serial", (c) => c.primaryKey())
      .addColumn("name", "text")
      .addColumn("deleted_at", "timestamptz")
      .execute()
    await db
      .insertInto("user")
      .values([{ name: "alive" }, { name: "gone" }])
      .execute()
    ao = createOrm(db, aggSchema)
    await ao.user.remove({ where: { name: "gone" } })
  })

  it("hides soft-deleted rows by default", async () => {
    const stats = await ao.user.aggregate({ _count: { _all: true } })
    expect(stats._count._all).toBe(1)
  })

  it("includeDeleted reveals them", async () => {
    const stats = await ao.user.aggregate({
      _count: { _all: true },
      includeDeleted: true
    })
    expect(stats._count._all).toBe(2)

    const groups = await ao.user.groupBy({
      by: ["name"],
      _count: { _all: true },
      includeDeleted: true
    })
    expect(groups).toHaveLength(2)
  })
})
