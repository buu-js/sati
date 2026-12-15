import { z } from "zod"
import { combine, defineTable } from "../../src"

const user = defineTable({
  columns: { id: z.number().int(), email: z.string() },
  columnsMeta: { id: { primaryKey: true } },
  softDelete: false
})

export const schema = combine({ user })
