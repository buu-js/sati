import fc from "fast-check"
import { Kysely, PostgresDialect } from "kysely"
import { newDb } from "pg-mem"
import { describe, expect, it } from "vitest"
import { z } from "zod"
import { combine, createOrm, defineTable } from "../src"

// ---------------------------------------------------------------------------
// Property tests encoding the invariants from the ORM bug-fix history:
//   - scalar `not` operator was silently `=` (now `!=`)
//   - multi-field keyset cursor with tie-breaking
//   - array ::cast derived from the zod column type (not the runtime value)
//   - atomic arithmetic via bound params (not inlined literals)
// Each test compares the observable result against an independent oracle, so a
// regression in any one of them is a property violation, not a snapshot miss.
// ---------------------------------------------------------------------------

type UserRow = { id: number; name: string }

async function makeDb(rows: UserRow[]) {
  const mem = newDb()
  const { Pool } = mem.adapters.createPg()
  const db = new Kysely<any>({ dialect: new PostgresDialect({ pool: new Pool() }) })
  await db.schema
    .createTable("user")
    .addColumn("id", "integer")
    .addColumn("name", "text")
    .execute()
  if (rows.length > 0) {
    await db.insertInto("user").values(rows as never).execute()
  }
  return db
}

const schema = combine({
  user: defineTable({ columns: { id: z.number().int(), name: z.string() }, softDelete: false })
})

// ASCII-only so SQL LIKE and pg-mem text ordering match JS semantics exactly.
const ascii = fc.stringMatching(/^[0-9a-f]{1,8}$/)

describe("scalar where operators", () => {
  // Reference implementation of each scalar operator over a plain array.
  const oracle: Record<string, (name: string, v: string) => boolean> = {
    equals: (n, v) => n === v,
    not: (n, v) => n !== v,
    contains: (n, v) => n.includes(v),
    startsWith: (n, v) => n.startsWith(v),
    endsWith: (n, v) => n.endsWith(v)
  }

  it("matches a JS oracle for equals/not/contains/startsWith/endsWith", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(ascii, { minLength: 1, maxLength: 12 }),
        fc.oneof(...(Object.keys(oracle) as (keyof typeof oracle)[]).map((k) => fc.constant(k))),
        ascii,
        async (names, op, value) => {
          const rows = names.map((name, i) => ({ id: i + 1, name }))
          const db = await makeDb(rows)
          const orm = createOrm(db, schema)

          const got = await orm.user.findMany({
            where: { name: { [op]: value } },
            orderBy: { id: "asc" }
          })
          const expected = rows.filter((r) => oracle[op](r.name, value))
          expect(got.map((r) => r.id)).toEqual(expected.map((r) => r.id))
        }
      ),
      { numRuns: 200 }
    )
  })
})

describe("keyset cursor tie-breaking", () => {
  // Single-letter names force ties on the first sort field, so the id
  // tie-break in the cursor is actually exercised.
  const letter = fc.constantFrom("a", "b", "c", "d")

  it("returns exactly the rows after the cursor in lexicographic order", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(letter, { minLength: 0, maxLength: 20 }),
        letter,
        fc.integer({ min: 0, max: 25 }),
        fc.oneof(fc.constant("asc"), fc.constant("desc")),
        async (names, cursorName, cursorId, dir) => {
          const rows = names.map((name, i) => ({ id: i + 1, name }))
          const db = await makeDb(rows)
          const orm = createOrm(db, schema)

          const got = await orm.user.findMany({
            orderBy: [{ name: dir }, { id: dir }],
            cursor: { name: cursorName, id: cursorId },
            limit: 100
          })
          const expected = rows
            .filter((r) => {
              const c1 = r.name.localeCompare(cursorName)
              if (c1 !== 0) return dir === "asc" ? c1 > 0 : c1 < 0
              const c2 = Math.sign(r.id - cursorId)
              return dir === "asc" ? c2 > 0 : c2 < 0
            })
            .sort((x, y) => {
              const c1 = x.name.localeCompare(y.name)
              if (c1 !== 0) return dir === "asc" ? c1 : -c1
              return dir === "asc" ? x.id - y.id : y.id - x.id
            })
          expect(got.map((r) => r.id)).toEqual(expected.map((r) => r.id))
        }
      ),
      { numRuns: 100 }
    )
  })
})

describe("array cast derives from zod column type", () => {
  // SQL capture: assert the ::cast text emitted for hasEvery/hasSome matches
  // the zod column type, not the runtime operand type.
  async function captureSql(
    column: z.ZodTypeAny,
    op: "hasEvery" | "hasSome",
    value: unknown[]
  ): Promise<string> {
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
    const s = combine({
      item: defineTable({ columns: { id: z.number().int(), col: column }, softDelete: false })
    })
    await db.schema
      .createTable("item")
      .addColumn("id", "integer")
      .addColumn("col", "text")
      .execute()
    const orm = createOrm(db, s)
    captured.length = 0
    await orm.item
      .findMany({ where: { col: { [op]: value } } })
      .catch(() => {})
    return captured.find((q) => q.includes("::")) ?? ""
  }

  const cases: Array<[z.ZodTypeAny, string]> = [
    [z.array(z.number()), "numeric[]"],
    [z.array(z.number().int()), "integer[]"],
    [z.array(z.boolean()), "boolean[]"],
    [z.array(z.date()), "timestamptz[]"],
    [z.array(z.string()), "text[]"],
    [z.array(z.uuid()), "uuid[]"],
    [z.array(z.string().uuid()), "uuid[]"],
    [z.array(z.object({ k: z.string() })), "jsonb[]"]
  ]

  it.each(cases)("emits ::%s for the zod column type", async (column, cast) => {
    const sqlText = await captureSql(column, "hasEvery", ["x"])
    expect(sqlText).toContain(`::${cast}`)
  })
})

describe("atomic arithmetic via bound params", () => {
  it("emits parameters, never inlined literals", async () => {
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
    const s = combine({
      item: defineTable({ columns: { id: z.number().int(), n: z.number() }, softDelete: false })
    })
    await db.schema
      .createTable("item")
      .addColumn("id", "integer")
      .addColumn("n", "integer")
      .execute()
    const orm = createOrm(db, s)

    captured.length = 0
    await orm.item
      .update({ where: { id: 1 }, data: { n: { increment: 5 } } })
      .catch(() => {})
    const sqlText = captured.find((q) => q.includes('"n"')) ?? ""
    // A bound parameter reference must appear; the literal 5 must not be inlined.
    expect(sqlText).toMatch(/\$\d/)
    expect(sqlText).not.toContain("+ 5")
  })
})
