import { DatabaseSync } from "node:sqlite"
import { newDb } from "pg-mem"
import { describe, expect, it } from "vitest"
import { z } from "zod"
import { combine, relations, defineTable, many, one } from "../src"
import { generateSql } from "../src/migration"

// Proves the generated DDL actually runs on both SQL engines, not just that
// the strings look right.
const user = defineTable({
  columns: { id: z.number().int(), name: z.string() },
  columnsMeta: { id: { primaryKey: true, autoIncrement: true }, name: { index: true } },
  defaults: ["id"]
})
const post = defineTable({
  columns: { id: z.number().int(), user_id: z.number().int(), title: z.string() },
  columnsMeta: { id: { primaryKey: true, autoIncrement: true } },
  defaults: ["id"]
})

const schema = combine({
  user: relations(user, {
    posts: many(post, { from: "id", to: "user_id", onDelete: "cascade" })
  }),
  post
})

describe("generated DDL runs on a real engine", () => {
  it("postgres DDL executes on pg-mem and inserts work", () => {
    const mem = newDb()
    mem.public.none(generateSql(schema))
    const tables = mem.public.many(
      "select table_name from information_schema.tables where table_name in ('user','post') order by table_name"
    )
    const names = new Set(tables.map((r) => r.table_name))
    expect(names.has("user")).toBe(true)
    expect(names.has("post")).toBe(true)

    mem.public.none(`insert into "user" (name) values ('a')`)
    mem.public.none(`insert into post (user_id, title) values (1, 't')`)
    expect(mem.public.many("select title from post")).toEqual([{ title: "t" }])
  })

  it("sqlite DDL executes on node:sqlite and inserts work", () => {
    const db = new DatabaseSync(":memory:")
    for (const st of generateSql(schema, { dialect: "sqlite" })
      .split(";")
      .filter((s) => s.trim())) {
      db.exec(st)
    }
    db.prepare("insert into user (name) values (?)").run("a")
    db.prepare("insert into post (user_id, title) values (?, ?)").run(1, "t")
    expect(db.prepare("select title from post").all()).toEqual([{ title: "t" }])
    db.close()
  })

  it("cyclic FK DDL runs on pg-mem and sqlite", () => {
    const a = defineTable({
      columns: { id: z.number().int(), b_id: z.number().int().nullable() },
      columnsMeta: { id: { primaryKey: true } }
    })
    const b = defineTable({
      columns: { id: z.number().int(), a_id: z.number().int().nullable() },
      columnsMeta: { id: { primaryKey: true } }
    })
    const cycle = combine({
      a: relations(a, { b: one(b, { from: "id", to: "a_id" }) }),
      b: relations(b, { a: one(a, { from: "id", to: "b_id" }) })
    })

    const mem = newDb()
    mem.public.none(generateSql(cycle))
    mem.public.none(`insert into "a" (id) values (1)`)
    mem.public.none(`insert into "b" (id, a_id) values (1, 1)`)
    mem.public.none(`update "a" set b_id = 1 where id = 1`)
    expect(mem.public.many("select id, b_id from a")).toEqual([{ id: 1, b_id: 1 }])

    const sq = new DatabaseSync(":memory:")
    for (const st of generateSql(cycle, { dialect: "sqlite" })
      .split(";")
      .filter((s) => s.trim())) {
      sq.exec(st)
    }
    sq.prepare("insert into a (id) values (?)").run(1)
    sq.prepare("insert into b (id, a_id) values (?, ?)").run(1, 1)
    expect(sq.prepare("select b_id from a").all()).toEqual([{ b_id: null }])
    sq.close()
  })

  it("composite primary key DDL runs on pg-mem", () => {
    const s = combine({
      m: defineTable({
        columns: { a: z.number().int(), b: z.number().int(), v: z.string() },
        primaryKey: ["a", "b"],
        indexes: [{ columns: ["b", "a"], unique: true, name: "ba_unique" }]
      })
    })
    const mem = newDb()
    mem.public.none(generateSql(s))
    mem.public.none(`insert into "m" (a, b, v) values (1, 2, 'x')`)
    // composite PK blocks a duplicate
    expect(() =>
      mem.public.none(`insert into "m" (a, b, v) values (1, 2, 'y')`)
    ).toThrow()
  })

  it("expression + partial index and CHECK run on both engines", () => {
    const s = combine({
      product: defineTable({
        columns: {
          id: z.number().int(),
          code: z.string().nullable(),
          price: z.number().int()
        },
        columnsMeta: { id: { primaryKey: true, autoIncrement: true } },
        defaults: ["id"],
        indexes: [
          { name: "product_code", columns: ["code"], unique: true, where: "code is not null" },
          { name: "product_lower_code", columns: [], expression: "lower(code)" }
        ],
        checks: [{ name: "product_price_positive", expr: "price >= 0" }]
      })
    })

    // postgres: DDL parses and executes on pg-mem
    const mem = newDb()
    mem.public.none(generateSql(s))
    mem.public.none(`insert into "product" (code, price) values ('A', 5)`)
    expect(mem.public.many("select code from product")).toEqual([{ code: "A" }])

    // sqlite: DDL executes, CHECK enforces, partial unique index allows nulls
    const sq = new DatabaseSync(":memory:")
    for (const st of generateSql(s, { dialect: "sqlite" })
      .split(";")
      .filter((x) => x.trim())) {
      sq.exec(st)
    }
    sq.prepare("insert into product (code, price) values (?, ?)").run("A", 5)
    // CHECK rejects a negative price
    expect(() =>
      sq.prepare("insert into product (code, price) values (?, ?)").run("B", -1)
    ).toThrow()
    // partial unique index: two NULL codes are allowed
    sq.prepare("insert into product (code, price) values (?, ?)").run(null, 1)
    sq.prepare("insert into product (code, price) values (?, ?)").run(null, 2)
    // ...but a duplicate non-null code is rejected
    expect(() =>
      sq.prepare("insert into product (code, price) values (?, ?)").run("A", 3)
    ).toThrow()
    sq.close()
  })
})
