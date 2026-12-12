import { Kysely, PostgresDialect, sql } from "kysely"
import pg from "pg"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { z } from "zod"
import { combine, createMigrator, createOrm, relations, defineTable, many } from "../src"

// Real Postgres smoke test. Set SMOKE_PG_URL to run; otherwise the suite skips.
const url = process.env.SMOKE_PG_URL

let pool: pg.Pool | undefined
let db: Kysely<any>

const user = defineTable({
  columns: { id: z.number().int(), name: z.string() },
  defaults: ["id"],
  softDelete: false
})
const post = defineTable({
  columns: {
    id: z.number().int(),
    user_id: z.number().int(),
    title: z.string(),
    tags: z.array(z.string())
  },
  defaults: ["id"],
  softDelete: false
})
const comment = defineTable({
  columns: { id: z.number().int(), post_id: z.number().int(), body: z.string() },
  defaults: ["id"],
  softDelete: false
})

const schema = combine({
  user: relations(user, { posts: many(post, { from: "id", to: "user_id" }) }),
  post: relations(post, {
    comments: many(comment, { from: "id", to: "post_id" })
  }),
  comment
})

describe.skipIf(!url)("postgres smoke", () => {
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    await pool.query("SELECT 1")
    db = new Kysely<any>({ dialect: new PostgresDialect({ pool }) })

    await db.schema.dropTable("comment").ifExists().execute()
    await db.schema.dropTable("post").ifExists().execute()
    await db.schema.dropTable("user").ifExists().execute()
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
      .addColumn("tags", sql`text[]`)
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
        { user_id: 1, title: "a1", tags: ["red", "blue"] },
        { user_id: 1, title: "a2", tags: ["blue"] },
        { user_id: 2, title: "b1", tags: ["green"] },
        { user_id: 3, title: "c1", tags: ["red"] }
      ])
      .execute()
    await db
      .insertInto("comment")
      .values([
        { post_id: 1, body: "c1" },
        { post_id: 1, body: "c2" },
        { post_id: 2, body: "c3" }
      ])
      .execute()
  })

  afterAll(async () => {
    await pool?.end()
  })

  it("relation filter: some", async () => {
    const orm = createOrm(db, schema)
    const rows = await orm.user.findMany({
      where: { posts: { some: { title: "a1" } } },
      orderBy: { id: "asc" }
    })
    expect(rows.map((u) => u.name)).toEqual(["alice"])
  })

  it("relation filter: none", async () => {
    const orm = createOrm(db, schema)
    const rows = await orm.user.findMany({
      where: { posts: { none: { tags: { has: "green" } } } },
      orderBy: { id: "asc" }
    })
    expect(rows.map((u) => u.name)).toEqual(["alice", "carol"])
  })

  it("relation filter: every", async () => {
    const orm = createOrm(db, schema)
    const rows = await orm.user.findMany({
      where: { posts: { every: { title: { startsWith: "a" } } } },
      orderBy: { id: "asc" }
    })
    expect(rows.map((u) => u.name)).toEqual(["alice"])
  })

  it("relation filter: every is vacuously true for empty relations", async () => {
    // carol has posts (c1), bob has posts (b1); a user with no posts matches every.
    await db.insertInto("user").values({ name: "empty" }).execute()
    const orm = createOrm(db, schema)
    const rows = await orm.user.findMany({
      where: { posts: { every: { title: { startsWith: "z" } } } },
      orderBy: { id: "asc" }
    })
    // "empty" has no posts -> vacuous truth, matches. No one else has all posts starting with 'z'.
    expect(rows.map((u) => u.name)).toEqual(["empty"])
  })

  it("like operators treat % and _ literally", async () => {
    await db.schema.dropTable("like_test").ifExists().execute()
    await db.schema
      .createTable("like_test")
      .addColumn("id", "serial", (c) => c.primaryKey())
      .addColumn("name", "text")
      .execute()
    await db
      .insertInto("like_test")
      .values([
        { name: "100%" },
        { name: "10x" },
        { name: "a_b" },
        { name: "axb" }
      ])
      .execute()

    const likeSchema = combine({
      like_test: defineTable({
        columns: { id: z.number().int(), name: z.string() },
        defaults: ["id"],
        softDelete: false
      })
    })
    const orm = createOrm(db, likeSchema)

    const pct = await orm.like_test.findMany({ where: { name: { contains: "0%" } } })
    expect(pct.map((r) => r.name)).toEqual(["100%"])

    const underscore = await orm.like_test.findMany({
      where: { name: { contains: "_" } }
    })
    expect(underscore.map((r) => r.name)).toEqual(["a_b"])

    const start = await orm.like_test.findMany({
      where: { name: { startsWith: "a_" } }
    })
    expect(start.map((r) => r.name)).toEqual(["a_b"])

    const end = await orm.like_test.findMany({ where: { name: { endsWith: "%" } } })
    expect(end.map((r) => r.name)).toEqual(["100%"])

    await db.schema.dropTable("like_test").execute()
  })

  it("array operators", async () => {
    const orm = createOrm(db, schema)
    const hasRed = await orm.post.findMany({
      where: { tags: { has: "red" } },
      orderBy: { id: "asc" }
    })
    expect(hasRed.map((p) => p.title)).toEqual(["a1", "c1"])

    const hasSome = await orm.post.findMany({
      where: { tags: { hasSome: ["red", "green"] } },
      orderBy: { id: "asc" }
    })
    expect(hasSome.map((p) => p.title)).toEqual(["a1", "b1", "c1"])

    const hasEvery = await orm.post.findMany({
      where: { tags: { hasEvery: ["red", "blue"] } },
      orderBy: { id: "asc" }
    })
    expect(hasEvery.map((p) => p.title)).toEqual(["a1"])
  })

  it("array operators on uuid[] use the zod-derived cast", async () => {
    await db.schema.dropTable("doc").ifExists().execute()
    await db.schema
      .createTable("doc")
      .addColumn("id", "serial", (c) => c.primaryKey())
      .addColumn("refs", sql`uuid[]`)
      .execute()
    await db
      .insertInto("doc")
      .values([
        {
          refs: [
            "11111111-1111-1111-1111-111111111111",
            "22222222-2222-2222-2222-222222222222"
          ]
        },
        { refs: ["22222222-2222-2222-2222-222222222222"] }
      ])
      .execute()

    const docSchema = combine({
      doc: defineTable({
        columns: { id: z.number().int(), refs: z.array(z.uuid()) },
        defaults: ["id"],
        softDelete: false
      })
    })
    const orm = createOrm(db, docSchema)
    const rows = await orm.doc.findMany({
      where: {
        refs: {
          hasEvery: [
            "11111111-1111-1111-1111-111111111111",
            "22222222-2222-2222-2222-222222222222"
          ]
        }
      }
    })
    expect(rows).toHaveLength(1)

    await db.schema.dropTable("doc").execute()
  })

  it("jsonb[] array cast", async () => {
    await db.schema.dropTable("meta").ifExists().execute()
    await db.schema
      .createTable("meta")
      .addColumn("id", "serial", (c) => c.primaryKey())
      .addColumn("props", sql`jsonb[]`)
      .execute()
    await db
      .insertInto("meta")
      .values([{ props: [{ k: "a" }, { k: "b" }] }, { props: [{ k: "c" }] }])
      .execute()

    const metaSchema = combine({
      meta: defineTable({
        columns: { id: z.number().int(), props: z.array(z.object({ k: z.string() })) },
        defaults: ["id"],
        softDelete: false
      })
    })
    const orm = createOrm(db, metaSchema)
    const rows = await orm.meta.findMany({
      where: { props: { hasEvery: [{ k: "a" }, { k: "b" }] } }
    })
    expect(rows).toHaveLength(1)

    await db.schema.dropTable("meta").execute()
  })

  it("createMigrator applies migrations from a folder", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "sati-mig-"))
    try {
      await writeFile(
        path.join(dir, "001_create_tbl.mjs"),
        `export async function up(db) {
  await db.schema.createTable("mig_test").addColumn("id", "serial", (c) => c.primaryKey()).execute()
}
export async function down(db) {
  await db.schema.dropTable("mig_test").execute()
}
`
      )
      const migrator = createMigrator(db, dir)
      const { error, results } = await migrator.migrateToLatest()
      expect(error).toBeUndefined()
      expect(
        results?.some(
          (r) => r.migrationName === "001_create_tbl" && r.status === "Success"
        )
      ).toBe(true)

      const exists = await db
        .selectFrom("kysely_migration")
        .select("name")
        .where("name", "=", "001_create_tbl")
        .executeTakeFirst()
      expect(exists).toBeTruthy()

      await db.schema.dropTable("mig_test").execute()
      await db.schema.dropTable("kysely_migration").execute()
      await db.schema.dropTable("kysely_migration_lock").execute()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it("atomic updates via bound params", async () => {
    const orm = createOrm(db, schema)
    await db
      .insertInto("post")
      .values({ user_id: 1, title: "count", tags: [] })
      .execute()
    const [inc] = await orm.post.update({
      where: { title: "count" },
      data: { user_id: { increment: 10 } }
    })
    expect(inc.user_id).toBe(11)
    const [dec] = await orm.post.update({
      where: { title: "count" },
      data: { user_id: { decrement: 3 } }
    })
    expect(dec.user_id).toBe(8)
  })

  it("multi-field cursor with tie-breaking", async () => {
    // posts by user then title desc; cursor { user_id: 1, title: "a2" }
    // should yield rows strictly after (1, "a2") in the sort order
    const orm = createOrm(db, schema)
    const rows = await orm.post.findMany({
      where: { title: { not: "count" } },
      orderBy: [{ user_id: "asc" }, { title: "desc" }],
      cursor: { user_id: 1, title: "a2" },
      limit: 10
    })
    const keys = rows.map((p) => `${p.user_id}:${p.title}`)
    expect(keys).toEqual(["1:a1", "2:b1", "3:c1"])
  })

  it("deep nested include and select", async () => {
    const orm = createOrm(db, schema)
    const rows = await orm.user.findMany({
      where: { id: 1 },
      include: { posts: { include: { comments: true } } }
    })
    expect(rows[0].posts.find((p) => p.title === "a1")?.comments).toHaveLength(2)

    const sel = await orm.user.findMany({
      where: { id: 1 },
      select: { name: true, posts: { select: { title: true, comments: true } } }
    })
    expect(sel[0].posts.find((p) => p.title === "a1")?.comments).toHaveLength(2)
  })
})
