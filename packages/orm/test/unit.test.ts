import { Kysely, SqliteDialect } from "kysely"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { combine, createOrm, defineTable } from "../src"
import { sqliteShim } from "./sqlite-shim"

// `unit()` collects deferred model writes and runs them all in one atomic unit.
// On sqlite that is one transaction; on d1 it is one D1.batch.

const account = defineTable({
  columns: { id: z.number().int(), orgId: z.string(), balance: z.number().int() },
  defaults: ["id"],
  softDelete: false
})
const ledger = defineTable({
  columns: { id: z.number().int(), accountId: z.number().int(), delta: z.number().int() },
  defaults: ["id"],
  softDelete: false
})

const schema = combine({ account, ledger })
let db: Kysely<any>

beforeAll(async () => {
  db = new Kysely<any>({ dialect: new SqliteDialect({ database: sqliteShim(":memory:") }) })
  await db.schema
    .createTable("account")
    .addColumn("id", "integer", (c) => c.primaryKey())
    .addColumn("org_id", "text", (c) => c.unique())
    .addColumn("balance", "integer")
    .execute()
  await db.schema
    .createTable("ledger")
    .addColumn("id", "integer", (c) => c.primaryKey())
    .addColumn("account_id", "integer")
    .addColumn("delta", "integer")
    .execute()
})

describe("unit", () => {
  it("queues writes and runs them in one unit", async () => {
    const orm = createOrm(db, schema, { dialect: "sqlite" })

    const unit = orm.unit()
    unit.account.create({ data: { orgId: "org-a", balance: 10 } })
    unit.ledger.createMany({
      data: [
        { accountId: 1, delta: 10 },
        { accountId: 1, delta: -2 }
      ]
    })
    unit.account.update({ where: { id: 1 }, data: { balance: 8 } })

    const results = await unit.commit()

    expect(results).toHaveLength(3)
    expect(results[0]?.[0]?.id).toBe(1)
    expect(results[2]?.[0]?.balance).toBe(8)

    expect(await orm.account.findOne({ where: { id: 1 } })).toEqual({
      id: 1,
      orgId: "org-a",
      balance: 8
    })
    expect(await orm.ledger.count()).toBe(2)
  })

  it("stamps scope onto every queued write", async () => {
    const orm = createOrm(db, schema, { dialect: "sqlite", scope: { orgId: "org-b" } })

    const unit = orm.unit()
    unit.account.create({ data: { balance: 5 } })
    await unit.commit()

    expect(await orm.account.findOne({ where: { id: { gt: 0 } } })).toMatchObject({
      orgId: "org-b"
    })
  })

  it("rolls back every write when one fails", async () => {
    const orm = createOrm(db, schema, { dialect: "sqlite" })
    const accountsBefore = await orm.account.count()
    const ledgerBefore = await orm.ledger.count()

    const unit = orm.unit()
    unit.account.create({ data: { orgId: "org-rollback", balance: 1 } })
    unit.ledger.create({ data: { accountId: 1, delta: 1 } })
    // Duplicate orgId violates the unique constraint and must abort the whole unit.
    unit.account.create({ data: { orgId: "org-rollback", balance: 2 } })

    await expect(unit.commit()).rejects.toThrow()
    expect(await orm.account.count()).toBe(accountsBefore)
    expect(await orm.ledger.count()).toBe(ledgerBefore)
  })

  it("delegates every queued write to one D1.batch", async () => {
    const d1 = {
      prepare: (sql: string) => ({ bind: (...p: unknown[]) => ({ sql, params: p }) }),
      batch: vi.fn(async (stmts: unknown[]) => stmts)
    }
    const orm = createOrm(db, schema, { dialect: "d1", d1 })

    const unit = orm.unit()
    unit.account.create({ data: { orgId: "org-d", balance: 1 } })
    unit.ledger.create({ data: { accountId: 1, delta: 1 } })
    await unit.commit()

    expect(d1.batch).toHaveBeenCalledTimes(1)
    const stmts = d1.batch.mock.calls[0][0] as { sql: string }[]
    expect(stmts).toHaveLength(2)
    expect(stmts[0].sql).toContain('into "account"')
    expect(stmts[1].sql).toContain('into "ledger"')
  })
})
