import {
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type CompiledQuery,
  type DatabaseConnection,
  type DatabaseIntrospector,
  type Dialect,
  type DialectAdapter,
  type Driver,
  type KyselyConfig,
  type QueryCompiler,
  type QueryResult
} from "kysely"
import { Miniflare } from "miniflare"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { combine, createOrm, relations, defineTable, many } from "../src"

// Real D1 smoke test: Miniflare runs workerd, so `orm.batch` and value
// encoding are exercised against Cloudflare's actual D1 implementation
// instead of a stub.

type D1Statement = {
  bind(...values: unknown[]): D1Statement
  all(): Promise<{ results?: unknown[] }>
  run(): Promise<unknown>
  first(): Promise<unknown>
}

interface D1Like {
  prepare(sql: string): D1Statement
  batch(statements: readonly unknown[]): Promise<unknown[]>
  exec(sql: string): Promise<unknown>
}

class D1Connection implements DatabaseConnection {
  constructor(private readonly binding: D1Like) {}

  async executeQuery<R>(compiled: CompiledQuery): Promise<QueryResult<R>> {
    const stmt = this.binding.prepare(compiled.sql)
    const bound =
      compiled.parameters.length > 0 ? stmt.bind(...compiled.parameters) : stmt
    const result = await bound.all()
    return { rows: (result.results ?? []) as R[] }
  }

  async *streamQuery(): AsyncIterableIterator<never> {
    throw new Error("streaming not supported by D1")
  }
}

class D1Driver implements Driver {
  constructor(private readonly binding: D1Like) {}
  async init(): Promise<void> {}
  async acquireConnection(): Promise<DatabaseConnection> {
    return new D1Connection(this.binding)
  }
  async beginTransaction(): Promise<void> {}
  async commitTransaction(): Promise<void> {}
  async rollbackTransaction(): Promise<void> {}
  async releaseConnection(): Promise<void> {}
  async destroy(): Promise<void> {}
}

class D1Dialect implements Dialect {
  constructor(private readonly binding: D1Like) {}
  createAdapter(): DialectAdapter {
    return new SqliteAdapter()
  }
  createDriver(): Driver {
    return new D1Driver(this.binding)
  }
  createQueryCompiler(): QueryCompiler {
    return new SqliteQueryCompiler()
  }
  createIntrospector(db: Kysely<unknown>): DatabaseIntrospector {
    return new SqliteIntrospector(db)
  }
}

const article = defineTable({
  columns: {
    id: z.number().int(),
    authorId: z.number().int(),
    title: z.string(),
    published: z.boolean(),
    publishedAt: z.date().nullable(),
    tags: z.array(z.string())
  },
  defaults: ["id"],
  softDelete: false
})

const author = defineTable({
  columns: { id: z.number().int(), name: z.string() },
  defaults: ["id"],
  softDelete: false
})

const schema = combine({
  author: relations(author, { articles: many(article, { from: "id", to: "authorId" }) }),
  article
})

let mf: Miniflare
let binding: D1Like
let db: Kysely<any>
let orm: any

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok') } }",
    d1Databases: { DB: "sati-orm-smoke" }
  })
  // Miniflare's D1 object is a proxy, so spies need a plain wrapper.
  const native = (await mf.getD1Database("DB")) as unknown as D1Like
  binding = {
    prepare: (sql) => native.prepare(sql),
    batch: (stmts) => native.batch(stmts),
    exec: (sql) => native.exec(sql)
  }

  // D1 `exec` splits on newlines, so each statement must be one line.
  await binding.exec(
    [
      "create table author (id integer primary key, name text not null)",
      "create table article (id integer primary key, author_id integer, title text not null, published integer not null, published_at integer, tags text)"
    ].join("\n")
  )

  db = new Kysely<any>({ dialect: new D1Dialect(binding) as KyselyConfig["dialect"] })
  orm = createOrm(db, schema, { dialect: "d1", d1: binding as any })
})

afterAll(async () => {
  await mf?.dispose()
})

describe("d1 on miniflare", () => {
  it("creates a row through real D1 and reads it back", async () => {
    const row = await orm.article.create({
      data: {
        title: "hello",
        published: true,
        publishedAt: new Date(1700000000000),
        tags: ["a", "b"]
      }
    })
    expect(row.title).toBe("hello")
    expect(row.published).toBe(true)
    expect(row.publishedAt?.getTime()).toBe(1700000000000)

    const found: any = await orm.article.findOne({ where: { id: row.id } })
    expect(found.published).toBe(true)
    expect(found.tags).toEqual(["a", "b"])
  })

  it("stores boolean as 0/1 and date as integer ms in D1", async () => {
    const raw = (
      await binding
        .prepare("select published, published_at from article order by id desc limit 1")
        .all()
    ).results?.[0]
    expect(raw).toEqual({ published: 1, published_at: 1700000000000 })
  })

  it("nested create fills the child foreign key without a transaction", async () => {
    const tx = vi.spyOn(db, "transaction")
    const parent = await orm.author.create({
      data: { name: "kas", articles: { create: [{ title: "n1", published: false, tags: [] }] } }
    })
    expect(tx).not.toHaveBeenCalled()

    const children: any[] = await orm.article.findMany({
      where: { authorId: parent.id }
    })
    expect(children.map((c) => c.title)).toEqual(["n1"])
    expect(children[0].published).toBe(false)
  })

  it("orm.batch runs every statement through D1.batch", async () => {
    const spy = vi.spyOn(binding, "batch")
    const before = await orm.article.count({})

    await orm.batch([
      // raw Kysely bypasses the model's snake_case mapping, so name columns physically
      db.insertInto("article").values({
        title: "b1",
        published: 1,
        published_at: null,
        tags: JSON.stringify([])
      } as any),
      db.insertInto("article").values({
        title: "b2",
        published: 0,
        published_at: null,
        tags: JSON.stringify([])
      } as any)
    ])

    expect(spy).toHaveBeenCalledTimes(1)
    const after = await orm.article.count({})
    expect(after - before).toBe(2)

    const titles: any[] = await orm.article.findMany({
      where: { title: { in: ["b1", "b2"] } },
      select: { title: true }
    })
    expect(titles.map((t) => t.title).sort()).toEqual(["b1", "b2"])
  })
})
