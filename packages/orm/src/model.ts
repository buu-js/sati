import type { Kysely } from "kysely"
import { runAggregate, runGroupBy } from "./aggregate"
import { applyOrderBy } from "./include"
import { loadRows } from "./include"
import { applyWhere } from "./where"
import type {
  AggregateArgs,
  AggregateResult,
  CountArgs,
  CreateArgs,
  CreateManyArgs,
  DeleteArgs,
  FindManyArgs,
  GroupByArgs,
  GroupByResult,
  Model,
  OrmSchema,
  TableName,
  UpdateArgs
} from "./types"

export function createModel<const S extends OrmSchema, T extends TableName<S>>(
  db: Kysely<any>,
  schema: S,
  table: T,
  softDelete?: string
): Model<S, T> {
  const filterActive = (qb: any) => (softDelete ? qb.where(softDelete, "is", null) : qb)

  return {
    findMany: async (args?: FindManyArgs<S, T>) => {
      return (await loadRows(
        db,
        schema,
        table,
        (args ?? {}) as never,
        softDelete
      )) as never
    },
    findOne: async (args?: FindManyArgs<S, T>) => {
      const rows = await loadRows(
        db,
        schema,
        table,
        { ...(args ?? {}), limit: 1 } as never,
        softDelete
      )
      return (rows[0] ?? null) as never
    },
    count: async (args?: CountArgs<S, T>) => {
      let qb: any = db.selectFrom(table)
      qb = qb.select(db.fn.countAll().as("count"))
      qb = applyWhere(qb, (args?.where ?? {}) as never)
      qb = filterActive(qb)
      const rows = await qb.execute()
      return Number(rows[0]?.count ?? 0)
    },
    aggregate: async (args: AggregateArgs<S, T>) => {
      return (await runAggregate(
        db,
        table,
        args as never,
        applyWhere as never,
        filterActive as never
      )) as AggregateResult<S, T, never> as never
    },
    groupBy: async (args: GroupByArgs<S, T>) => {
      return (await runGroupBy(
        db,
        table,
        args as never,
        applyWhere as never,
        filterActive as never,
        applyOrderBy as never
      )) as GroupByResult<S, T, never> as never
    },
    create: async ({ data }: CreateArgs<S, T>) => {
      const rows = await db
        .insertInto(table)
        .values(data as never)
        .returningAll()
        .execute()
      return rows[0] as never
    },
    createMany: async ({ data }: CreateManyArgs<S, T>) => {
      return (await db
        .insertInto(table)
        .values(data as never)
        .returningAll()
        .execute()) as never
    },
    update: async ({ where, data }: UpdateArgs<S, T>) => {
      let qb: any = db.updateTable(table).set(data as never)
      qb = applyWhere(qb, where as never)
      qb = filterActive(qb)
      return (await qb.returningAll().execute()) as never
    },
    remove: async ({ where }: DeleteArgs<S, T>) => {
      if (!softDelete) {
        throw new Error(
          `remove() requires softDelete config: defineSchema(schema, { softDelete: "deletedAt" })`
        )
      }
      let qb: any = db.updateTable(table).set({ [softDelete]: new Date() } as never)
      qb = applyWhere(qb, where as never)
      qb = qb.where(softDelete, "is", null)
      return (await qb.returningAll().execute()) as never
    },
    restore: async ({ where }: DeleteArgs<S, T>) => {
      if (!softDelete) {
        throw new Error(
          `restore() requires softDelete config: defineSchema(schema, { softDelete: "deletedAt" })`
        )
      }
      let qb: any = db.updateTable(table).set({ [softDelete]: null } as never)
      qb = applyWhere(qb, where as never)
      qb = qb.where(softDelete, "is not", null)
      return (await qb.returningAll().execute()) as never
    },
    destroy: async ({ where }: DeleteArgs<S, T>) => {
      let qb: any = db.deleteFrom(table)
      qb = applyWhere(qb, where as never)
      return (await qb.returningAll().execute()) as never
    }
  } as Model<S, T>
}
