import { describe, expect, it } from "vitest"
import { z } from "zod"
import { combine, relations, defineTable, many, one } from "../src"
import { generateSql } from "../src/migration"

const user = defineTable({
  columns: {
    id: z.number().int(),
    email: z.string().nullable(),
    name: z.string(),
    createdAt: z.date()
  },
  columnsMeta: {
    id: { primaryKey: true, autoIncrement: true },
    email: { unique: true },
    name: { index: true },
    createdAt: { default: "now()" }
  },
  defaults: ["id", "createdAt"]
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

describe("generateSql", () => {
  it("emits postgres DDL with FK and metadata", () => {
    const sql = generateSql(schema)
    // parent before child (FK dependency ordering)
    expect(sql.indexOf("user")).toBeLessThan(sql.indexOf("post"))
    expect(sql).toContain('"id" serial not null primary key')
    expect(sql).toContain('"email" text unique')
    expect(sql).toContain('"created_at" timestamptz not null default now()')
    expect(sql).toContain(
      'foreign key ("user_id") references "user" ("id") on delete cascade'
    )
    expect(sql).toContain('create index "user_name_idx" on "user" ("name")')
  })

  it("emits sqlite DDL with integer pk and no pg types", () => {
    const sql = generateSql(schema, { dialect: "sqlite" })
    expect(sql).toContain('"id" integer not null primary key autoincrement')
    expect(sql).toContain('"created_at" integer not null default now()')
    expect(sql).not.toContain("timestamptz")
    expect(sql).not.toContain("jsonb")
  })

  it("maps zod types to sql types", () => {
    const s = combine({
      m: defineTable({
        columns: {
          i: z.number().int(),
          f: z.number(),
          b: z.boolean(),
          t: z.string(),
          u: z.string().uuid(),
          d: z.date(),
          j: z.object({ a: z.string() }),
          big: z.bigint(),
          arr: z.array(z.number().int())
        }
      })
    })
    const sql = generateSql(s)
    expect(sql).toContain('"i" integer not null')
    expect(sql).toContain('"f" numeric not null')
    expect(sql).toContain('"b" boolean not null')
    expect(sql).toContain('"t" text not null')
    expect(sql).toContain('"u" uuid not null')
    expect(sql).toContain('"d" timestamptz not null')
    expect(sql).toContain('"j" jsonb not null')
    expect(sql).toContain('"big" bigint not null')
    expect(sql).toContain('"arr" integer[] not null')
  })

  it("respects type override and nullable columns", () => {
    const s = combine({
      m: defineTable({
        columns: { v: z.string().nullable() },
        columnsMeta: { v: { type: "varchar(255)" } }
      })
    })
    const sql = generateSql(s)
    expect(sql).toContain('"v" varchar(255)')
    expect(sql).not.toContain("not null")
  })
})

describe("composite primary key and indexes", () => {
  it("emits a table-level composite primary key", () => {
    const s = combine({
      m: defineTable({
        columns: { a: z.number().int(), b: z.number().int(), v: z.string() },
        primaryKey: ["a", "b"]
      })
    })
    const sql = generateSql(s)
    expect(sql).toContain('primary key ("a", "b")')
    expect(sql).not.toContain('"a" integer not null primary key')
  })

  it("emits a composite unique index", () => {
    const s = combine({
      m: defineTable({
        columns: { a: z.number().int(), b: z.number().int() },
        indexes: [{ columns: ["a", "b"], unique: true, name: "ab_unique" }]
      })
    })
    const sql = generateSql(s)
    expect(sql).toContain('create unique index "ab_unique" on "m" ("a", "b")')
  })

  it("rejects a composite key on an unknown column", () => {
    // @ts-expect-error unknown column in primaryKey
    combine({ m: defineTable({ columns: { a: z.string() }, primaryKey: ["nope"] }) })
    // @ts-expect-error unknown column in index
    combine({ m: defineTable({ columns: { a: z.string() }, indexes: [{ columns: ["nope"] }] }) })
    expect(true).toBe(true)
  })
})

describe("cyclic foreign keys", () => {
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

  it("postgres emits cyclic FKs as ALTER TABLE", () => {
    const sql = generateSql(cycle)
    // a -> b is cyclic (b is created later), so it is deferred to ALTER
    expect(sql).toContain('alter table "a" add constraint "a_b_id_fkey"')
    // b -> a is inline: a is created first in schema order
    expect(sql).toContain('foreign key ("a_id") references "a" ("id")')
    expect(sql).not.toContain('alter table "b"')
  })

  it("sqlite inlines cyclic FKs via forward references", () => {
    const sql = generateSql(cycle, { dialect: "sqlite" })
    expect(sql).toContain('foreign key ("b_id") references "b" ("id")')
    expect(sql).toContain('foreign key ("a_id") references "a" ("id")')
    expect(sql).not.toContain("alter table")
  })
})

describe("pipe types", () => {
  it("maps a coerced pipe to its output type", () => {
    const s = combine({
      m: defineTable({ columns: { n: z.string().pipe(z.coerce.number()) } })
    })
    expect(generateSql(s)).toContain('"n" numeric not null')
  })
})

describe("columnsMeta validation", () => {
  it("rejects metadata on an unknown column", () => {
    // @ts-expect-error unknown column in columnsMeta
    combine({ m: defineTable({ columns: { a: z.string() }, columnsMeta: { nope: {} } }) })
    expect(true).toBe(true)
  })
})

describe("expression and partial indexes", () => {
  it("emits a partial unique index with a WHERE predicate", () => {
    const s = combine({
      m: defineTable({
        columns: { org_id: z.string(), code: z.string().nullable(), deleted_at: z.date().nullable() },
        indexes: [
          {
            name: "m_code",
            columns: ["org_id"],
            where: "code is not null and deleted_at is null",
            unique: true
          }
        ]
      })
    })
    const sql = generateSql(s)
    expect(sql).toContain(
      'create unique index "m_code" on "m" ("org_id") where code is not null and deleted_at is null'
    )
  })

  it("emits an expression index (column + raw expression)", () => {
    const s = combine({
      m: defineTable({
        columns: { org_id: z.string(), code: z.string().nullable() },
        indexes: [{ name: "m_lower_code", columns: ["org_id"], expression: "lower(code)", unique: true }]
      })
    })
    const sql = generateSql(s)
    expect(sql).toContain('create unique index "m_lower_code" on "m" ("org_id", lower(code))')
  })

  it("derives a name for an expression-only index", () => {
    const s = combine({
      m: defineTable({
        columns: { code: z.string() },
        indexes: [{ columns: [], expression: "lower(code)" }]
      })
    })
    expect(generateSql(s)).toContain('index "m_lower_code__idx" on "m" (lower(code))')
  })
})

describe("snake_case physical columns", () => {
  it("emits snake DDL on both dialects for multi-word columns", () => {
    const s = combine({
      t: defineTable({
        columns: {
          id: z.number().int(),
          idCardNumber: z.string(),
          organizationId: z.number().int()
        },
        columnsMeta: { id: { primaryKey: true } }
      })
    })
    const pg = generateSql(s)
    expect(pg).toContain('"id_card_number" text not null')
    expect(pg).toContain('"organization_id" integer not null')
    const sq = generateSql(s, { dialect: "sqlite" })
    expect(sq).toContain('"id_card_number" text not null')
    expect(sq).toContain('"organization_id" integer not null')
  })
})

describe("check constraints", () => {
  it("emits named and unnamed table-level checks", () => {
    const s = combine({
      m: defineTable({
        columns: { total: z.number().int(), subtotal: z.number().int() },
        checks: [
          { name: "m_total_positive", expr: "total >= 0" },
          { expr: "total >= subtotal" }
        ]
      })
    })
    const sql = generateSql(s)
    expect(sql).toContain('constraint "m_total_positive" check (total >= 0)')
    expect(sql).toContain('check (total >= subtotal)')
  })
})
