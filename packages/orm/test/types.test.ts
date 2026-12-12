import { z } from "zod"
import { expect, it } from "vitest"
import {
  createZodSchema,
  defineSchema,
  type FindManyArgs,
  type FindManyResult,
  type FindOneResult,
  type InferDatabase
} from "../src"

const schema = defineSchema({
  user: {
    columns: { id: z.number().int(), name: z.string() },
    relations: {
      posts: { table: "post", type: "many", from: "id", to: "userId" },
      profile: { table: "profile", type: "one", from: "id", to: "userId" }
    }
  },
  post: {
    columns: { id: z.number().int(), userId: z.number().int(), title: z.string() },
    relations: {
      comments: { table: "comment", type: "many", from: "id", to: "postId" }
    }
  },
  profile: {
    columns: { id: z.number().int(), userId: z.number().int(), email: z.string() }
  },
  comment: {
    columns: { id: z.number().int(), postId: z.number().int(), body: z.string() }
  }
})

type DB = InferDatabase<typeof schema>

type Extends<A, B> = A extends B ? true : false

type Both<A, B> =
  Extends<A, B> extends true ? (Extends<B, A> extends true ? true : false) : false

function check<T extends true>(): void {
  void (0 as unknown as T)
}

it("infers the Kysely Database type from zod columns", () => {
  check<Both<DB["user"], { id: number; name: string }>>()
  check<Both<DB["post"], { id: number; userId: number; title: string }>>()
  expect(true).toBe(true)
})

it("findMany with no select returns full rows", () => {
  type R = FindManyResult<typeof schema, "user", {}>
  check<Both<R, Array<{ id: number; name: string }>>>()
  expect(true).toBe(true)
})

it("select narrows columns", () => {
  type R = FindManyResult<typeof schema, "user", { select: { name: true } }>
  check<Both<R, Array<{ name: string }>>>()
  expect(true).toBe(true)
})

it("select can pick a relation", () => {
  type R = FindManyResult<
    typeof schema,
    "user",
    { select: { name: true; posts: true } }
  >
  check<
    Both<
      R,
      Array<{
        name: string
        posts: Array<{ id: number; userId: number; title: string }>
      }>
    >
  >()
  expect(true).toBe(true)
})

it("include adds relations with correct cardinality", () => {
  type R = FindManyResult<
    typeof schema,
    "user",
    { include: { posts: true; profile: true } }
  >
  type Row = {
    id: number
    name: string
    posts: Array<{ id: number; userId: number; title: string }>
    profile: { id: number; userId: number; email: string } | null
  }
  check<Both<R, Array<Row>>>()
  expect(true).toBe(true)
})

it("nested include recurses", () => {
  type R = FindManyResult<
    typeof schema,
    "user",
    { include: { posts: { include: { comments: true } } } }
  >
  type Row = {
    id: number
    name: string
    posts: Array<{
      id: number
      userId: number
      title: string
      comments: Array<{ id: number; postId: number; body: string }>
    }>
  }
  check<Both<R, Array<Row>>>()
  expect(true).toBe(true)
})

it("findOne returns a single row or null", () => {
  type R = FindOneResult<typeof schema, "user", { where: { id: 1 } }>
  check<Both<R, { id: number; name: string } | null>>()
  expect(true).toBe(true)
})

it("where accepts equality, operators and logic", () => {
  type W = FindManyArgs<typeof schema, "user">["where"]
  const ok: W = {
    id: { in: [1, 2] },
    name: { contains: "a", startsWith: "b", endsWith: "c" },
    OR: [{ id: 1 }, { id: { gt: 5 } }],
    NOT: { id: { lte: 0 } },
    AND: [{ name: "x" }]
  }
  expect(ok).toBeDefined()
})

it("emits zod schemas with relations in the inferred output", () => {
  const zod = createZodSchema(schema)
  type UserOut = z.output<typeof zod.user>
  type Row = {
    id: number
    name: string
    posts?: Array<{ id: number; userId: number; title: string }>
    profile?: { id: number; userId: number; email: string } | null
  }
  check<Both<UserOut, Row>>()
  expect(true).toBe(true)
})

it("rejects unknown columns, relations and operators", () => {
  // @ts-expect-error unknown column
  const badCol: FindManyArgs<typeof schema, "user"> = { select: { nope: true } }

  // @ts-expect-error unknown relation
  const badRel: FindManyArgs<typeof schema, "user"> = { include: { nope: true } }

  // @ts-expect-error unknown operator
  const badOp: FindManyArgs<typeof schema, "user"> = { where: { id: { bogus: 1 } } }

  // @ts-expect-error wrong value type
  const badVal: FindManyArgs<typeof schema, "user"> = { where: { id: "not-a-number" } }

  expect([badCol, badRel, badOp, badVal]).toHaveLength(4)
})
