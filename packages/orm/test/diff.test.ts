import { Kysely, PostgresDialect, SqliteDialect, sql } from "kysely"
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite"
import { newDb } from "pg-mem"
import { describe, expect, it } from "vitest"
import { z } from "zod"
import { combine, defineTable } from "../src"
import { diffSql, generateSql, push, schemaSnapshot, splitStatements } from "../src/migration"

// node:sqlite's StatementSync lacks the `reader` flag Kysely's SqliteDriver
// uses to route reads vs writes. This shim infers it from the SQL.
type SqliteStatement = {
  reader: boolean
  all(parameters: readonly unknown[]): unknown[]
  run(parameters: readonly unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint }
  iterate(parameters: readonly unknown[]): IterableIterator<unknown>
}
function sqliteShim(path: string): { close(): void; prepare(sql: string): SqliteStatement } {
  const db = new DatabaseSync(path)
  return {
    close: () => db.close(),
    prepare: (sql: string): SqliteStatement => {
      const stmt: StatementSync = db.prepare(sql)
      return {
        reader: sql.trimStart().toLowerCase().startsWith("select"),
        all: (p) => stmt.all(...(p as SQLInputValue[])),
        run: (p) => stmt.run(...(p as SQLInputValue[])),
        iterate: (p) => stmt.iterate(...(p as SQLInputValue[]))
      }
    }
  }
}

function makePgDb(): { db: Kysely<any>; mem: ReturnType<typeof newDb> } {
  const mem = newDb()
  const { Pool } = mem.adapters.createPg()
  return { db: new Kysely<any>({ dialect: new PostgresDialect({ pool: new Pool() }) }), mem }
}

const base = {
  user: {
    columns: { id: z.number().int(), name: z.string() },
    columnsMeta: { id: { primaryKey: true, autoIncrement: true } },
    defaults: ["id"]
  }
}

describe("diffSql", () => {
  it("adds a column via ALTER TABLE", () => {
    const next = {
      ...base,
      user: { ...base.user, columns: { ...base.user.columns, email: z.string().nullable() } }
    }
    const sql = diffSql(base, next)
    expect(sql).toContain('alter table "user" add column "email" text')
  })

  it("drops a column", () => {
    const prev = {
      ...base,
      user: { ...base.user, columns: { ...base.user.columns, email: z.string().nullable() } }
    }
    const sql = diffSql(prev, base)
    expect(sql).toContain('alter table "user" drop column "email"')
  })

  it("changes a column type", () => {
    const next = {
      ...base,
      user: {
        ...base.user,
        columns: { ...base.user.columns, age: z.number().int() }
      }
    }
    const sql = diffSql(base, next)
    // base had no `age`; instead test type change on an existing column
    const prevWithAge = {
      ...base,
      user: { ...base.user, columns: { ...base.user.columns, age: z.string() } }
    }
    const sql2 = diffSql(prevWithAge, next)
    expect(sql2).toContain('alter table "user" alter column "age" type integer')
    expect(sql).toBeDefined()
  })

  it("creates and drops tables", () => {
    const withPost = {
      ...base,
      post: {
        columns: { id: z.number().int(), user_id: z.number().int() },
        columnsMeta: { id: { primaryKey: true, autoIncrement: true } },
        defaults: ["id"]
      }
    }
    const sql = diffSql(base, withPost)
    expect(sql).toContain('create table "post"')
    const dropSql = diffSql(withPost, base)
    expect(dropSql).toContain('drop table "post"')
  })

  it("emits no statements when schemas are equal", () => {
    expect(diffSql(base, base)).toBe("")
  })

  it("is idempotent against generateSql", () => {
    // diffing empty -> base produces the same tables generateSql does
    const fromEmpty = diffSql({}, base)
    expect(fromEmpty).toContain('create table "user"')
    expect(generateSql(base)).toContain('create table "user"')
  })
})

describe("push", () => {
  it("creates the full schema on first run, then applies a column add", async () => {
    const { db, mem } = makePgDb()

    const applied = await push(db, base)
    expect(applied.length).toBeGreaterThan(0)
    expect(applied.some((s) => s.includes('create table "user"'))).toBe(true)

    const next = {
      ...base,
      user: { ...base.user, columns: { ...base.user.columns, email: z.string().nullable() } }
    }
    const applied2 = await push(db, next)
    expect(applied2.some((s) => s.includes('add column "email"'))).toBe(true)

    // column now exists
    const cols = mem.public.many(
      `select column_name from information_schema.columns where table_name = 'user' order by column_name`
    )
    expect(cols.map((c) => c.column_name)).toEqual(["email", "id", "name"])

    // second push with no change is a no-op
    expect(await push(db, next)).toEqual([])
  })

  it("push works on sqlite", async () => {
    const db = new Kysely<any>({ dialect: new SqliteDialect({ database: sqliteShim(":memory:") }) })
    const applied = await push(db, base, { dialect: "sqlite" })
    expect(applied.some((s) => s.includes('create table "user"'))).toBe(true)

    const next = {
      ...base,
      user: { ...base.user, columns: { ...base.user.columns, email: z.string().nullable() } }
    }
    const applied2 = await push(db, next, { dialect: "sqlite" })
    expect(applied2.some((s) => s.includes('add column "email"'))).toBe(true)
    expect(await push(db, next, { dialect: "sqlite" })).toEqual([])
  })

  it("rolls back the whole migration when one statement fails", async () => {
    const db = new Kysely<any>({ dialect: new SqliteDialect({ database: sqliteShim(":memory:") }) })
    // "a" is created first; "b" fails on an invalid default expression.
    const bad = {
      a: { columns: { id: z.number().int() }, columnsMeta: { id: { primaryKey: true } } },
      b: {
        columns: { id: z.number().int(), broken: z.string() },
        columnsMeta: { broken: { default: "not a function()" } }
      }
    }

    // "a" must actually be applied before "b" fails, otherwise this proves nothing
    const ordered = splitStatements(diffSql({}, bad, { dialect: "sqlite" }))
    expect(ordered[0]).toContain('create table "a"')
    expect(ordered[1]).toContain('create table "b"')

    await expect(push(db, bad, { dialect: "sqlite" })).rejects.toThrow()

    // the first CREATE TABLE rolled back with the failing unit
    const tables = await sql<{ name: string }>`select name from sqlite_master where name = 'a'`.execute(db)
    expect(tables.rows).toEqual([])
    // the journal row is part of the same unit, so nothing was recorded
    const journal = await sql<{ id: number }>`select id from "_sati_schema"`.execute(db)
    expect(journal.rows).toEqual([])
  })

  it("push changes a column type on postgres", async () => {
    const { db, mem } = makePgDb()
    const prev = {
      ...base,
      user: { ...base.user, columns: { ...base.user.columns, age: z.string() } }
    }
    await push(db, prev)

    const next = {
      ...base,
      user: { ...base.user, columns: { ...base.user.columns, age: z.number().int() } }
    }
    const applied = await push(db, next)
    expect(applied.some((s) => s.includes('alter column "age" type integer'))).toBe(true)

    const col = mem.public.many(
      `select data_type from information_schema.columns where table_name='user' and column_name='age'`
    )
    expect(col[0].data_type).toBe("integer")
  })
})

describe("schemaSnapshot", () => {
  it("is JSON-serializable and round-trips", () => {
    const snap = schemaSnapshot(base)
    const json = JSON.stringify(snap)
    expect(JSON.parse(json)).toEqual(snap)
    expect(snap.user.columns.id).toMatchObject({
      type: "integer",
      autoIncrement: true,
      primaryKey: true
    })
  })

  it("carries checks and index expression/where", () => {
    const s = combine({
      m: defineTable({
        columns: { a: z.number().int(), code: z.string().nullable() },
        checks: [{ name: "m_a_positive", expr: "a >= 0" }],
        indexes: [{ name: "m_code", columns: ["a"], expression: "lower(code)", where: "code is not null" }]
      })
    })
    const snap = schemaSnapshot(s)
    expect(snap.m.checks).toEqual([{ name: "m_a_positive", expr: "a >= 0" }])
    expect(snap.m.indexes[0]).toMatchObject({
      name: "m_code",
      expression: "lower(code)",
      where: "code is not null"
    })
  })
})

describe("check and index diff", () => {
  it("adds and drops a check constraint", () => {
    const next = {
      ...base,
      user: { ...base.user, checks: [{ name: "user_name_len", expr: "length(name) > 0" }] }
    }
    expect(diffSql(base, next)).toContain(
      'alter table "user" add constraint "user_name_len" check (length(name) > 0)'
    )
    expect(diffSql(next, base)).toContain('alter table "user" drop constraint "user_name_len"')
  })

  it("recreates an index when its expression or where changes", () => {
    const withIndex = {
      ...base,
      user: {
        ...base.user,
        indexes: [{ name: "user_name", columns: ["name"], where: "name is not null", unique: true }]
      }
    }
    const changed = {
      ...base,
      user: {
        ...base.user,
        indexes: [{ name: "user_name", columns: ["name"], expression: "lower(name)", unique: true }]
      }
    }
    const sql = diffSql(withIndex, changed)
    expect(sql).toContain('drop index "user_name"')
    expect(sql).toContain('create unique index "user_name" on "user" ("name", lower(name))')
  })

  it("throws when altering checks on sqlite (needs rebuild)", () => {
    const next = {
      ...base,
      user: { ...base.user, checks: [{ name: "user_name_len", expr: "length(name) > 0" }] }
    }
    expect(() => diffSql(base, next, { dialect: "sqlite" })).toThrow(/table rebuild/)
    // postgres handles it
    expect(diffSql(base, next, { dialect: "postgres" })).toContain("add constraint")
  })
})
