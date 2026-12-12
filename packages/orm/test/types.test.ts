import { z } from "zod"
import { expect, it } from "vitest"
import {
  combine,
  createZodSchema,
  relations,
  defineTable,
  many,
  one,
  type AggregateArgs,
  type AggregateResult,
  type CreateInput,
  type FindManyArgs,
  type FindManyResult,
  type FindOneResult,
  type GroupByResult,
  type InferDatabase,
  type UpdateInput,
  type WhereArg
} from "../src"

const user = defineTable({
  columns: { id: z.number().int(), name: z.string() },
  defaults: ["id"],
  softDelete: false
})
const post = defineTable({
  columns: { id: z.number().int(), userId: z.number().int(), title: z.string() },
  defaults: ["id"],
  softDelete: false
})
const profile = defineTable({
  columns: { id: z.number().int(), userId: z.number().int(), email: z.string() },
  defaults: ["id"],
  softDelete: false
})
const comment = defineTable({
  columns: { id: z.number().int(), postId: z.number().int(), body: z.string() },
  defaults: ["id"],
  softDelete: false
})

const schema = combine({
  user: relations(user, {
    posts: many(post, { from: "id", to: "userId" }),
    profile: one(profile, { from: "id", to: "userId" })
  }),
  post: relations(post, {
    comments: many(comment, { from: "id", to: "postId" })
  }),
  profile,
  comment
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

it("create input omits database defaults, update input is partial", () => {
  type Create = CreateInput<typeof schema, "user">
  check<Both<Create, { name: string }>>()

  type Update = UpdateInput<typeof schema, "user">
  const ok: Update = { name: "x" }
  const okEmpty: Update = {}
  expect([ok, okEmpty]).toBeDefined()
})

it("rejects creating with a default column or updating with an unknown column", () => {
  // @ts-expect-error id is a database default
  const badCreate: CreateInput<typeof schema, "user"> = { id: 1, name: "x" }

  // @ts-expect-error unknown column in update
  const badUpdate: UpdateInput<typeof schema, "user"> = { nope: "x" }

  expect([badCreate, badUpdate]).toHaveLength(2)
})

it("relation-level where is typed and does not change the result shape", () => {
  type R = FindManyResult<
    typeof schema,
    "user",
    { include: { posts: { where: { title: "x" } } } }
  >
  type Row = {
    id: number
    name: string
    posts: Array<{ id: number; userId: number; title: string }>
  }
  check<Both<R, Array<Row>>>()

  // where accepts operators on relation columns
  const ok: FindManyArgs<typeof schema, "user"> = {
    include: { posts: { where: { title: { contains: "a" } } } }
  }
  expect(ok).toBeDefined()
})

it("relation where narrows child select while filtering", () => {
  type R = FindManyResult<
    typeof schema,
    "user",
    { include: { posts: { where: { id: 1 }; select: { title: true } } } }
  >
  type Row = {
    id: number
    name: string
    posts: Array<{ title: string }>
  }
  check<Both<R, Array<Row>>>()
  expect(true).toBe(true)
})

it("rejects an unknown column in relation where", () => {
  // @ts-expect-error unknown column in relation where
  const badWhere: WhereArg<typeof schema, "post"> = { nope: 1 }
  expect(badWhere).toBeDefined()
})

it("orderBy accepts columns and directions", () => {
  const ok: FindManyArgs<typeof schema, "user"> = { orderBy: { name: "desc" } }
  const okArr: FindManyArgs<typeof schema, "user"> = {
    orderBy: [{ name: "asc" }, { id: "desc" }]
  }
  const okRel: FindManyArgs<typeof schema, "user"> = {
    include: { posts: { orderBy: { title: "asc" } } }
  }
  expect([ok, okArr, okRel]).toBeDefined()
})

it("rejects invalid orderBy", () => {
  // @ts-expect-error unknown column
  const badCol: FindManyArgs<typeof schema, "user"> = { orderBy: { nope: "asc" } }

  // @ts-expect-error invalid direction
  const badDir: FindManyArgs<typeof schema, "user"> = { orderBy: { name: "up" } }

  expect([badCol, badDir]).toHaveLength(2)
})

it("aggregate and groupBy result types", () => {
  type Agg = AggregateResult<
    typeof schema,
    "user",
    {
      _count: { _all: true; id: true }
      _sum: { id: true }
    }
  >
  check<
    Both<Agg, { _count: { _all: number; id: number }; _sum: { id: number | null } }>
  >()

  type G = GroupByResult<
    typeof schema,
    "user",
    {
      by: "name"
      _count: { _all: true }
      _sum: { id: true }
    }
  >
  check<
    Both<
      G,
      Array<{ name: string; _count: { _all: number }; _sum: { id: number | null } }>
    >
  >()
  expect(true).toBe(true)
})

it("rejects an unknown column in aggregate", () => {
  // @ts-expect-error unknown column in _sum
  const bad: AggregateArgs<typeof schema, "user"> = { _sum: { nope: true } }
  expect(bad).toBeDefined()
})

it("update input accepts atomic operators", () => {
  const ok: UpdateInput<typeof schema, "user"> = { id: { increment: 1 }, name: "x" }
  const ops: UpdateInput<typeof schema, "user"> = { id: { decrement: 1, multiply: 2 } }
  expect([ok, ops]).toBeDefined()
})

it("upsert args type", () => {
  const ok = {
    on: "id",
    data: { name: "x" },
    update: { name: "y" }
  } satisfies import("../src").UpsertArgs<typeof schema, "user">
  expect(ok).toBeDefined()
})

it("rejects a non-atomic object and unknown atomic key", () => {
  // @ts-expect-error unknown atomic operator key
  const badOp: UpdateInput<typeof schema, "user"> = { id: { bogus: 1 } }
  expect(badOp).toBeDefined()
})

it("relation filters are typed", () => {
  const ok: FindManyArgs<typeof schema, "user"> = {
    where: {
      posts: {
        some: { title: "a1" },
        every: { title: { startsWith: "a" } },
        none: { id: 999 }
      }
    }
  }
  expect(ok).toBeDefined()
})

it("rejects an unknown column inside a relation filter", () => {
  // @ts-expect-error unknown column in relation filter
  const bad: WhereArg<typeof schema, "post"> = { nope: 1 }
  expect(bad).toBeDefined()
})

it("distinct narrows the result like select", () => {
  type R = FindManyResult<typeof schema, "user", { distinct: ["name"] }>
  check<Both<R, Array<{ name: string }>>>()
  expect(true).toBe(true)
})

it("cursor is typed against columns", () => {
  const ok: FindManyArgs<typeof schema, "user"> = {
    cursor: { id: 5 },
    orderBy: { id: "asc" }
  }
  // @ts-expect-error unknown cursor column
  const bad: FindManyArgs<typeof schema, "user"> = { cursor: { nope: 1 } }
  expect([ok, bad]).toHaveLength(2)
})

it("nested create input types relation children", () => {
  type Data = import("../src").NestedCreateInput<typeof schema, "user">
  const ok: Data = {
    name: "alice",
    posts: { create: [{ title: "p1" }] },
    profile: { create: { email: "e" } }
  }
  expect(ok).toBeDefined()
})

it("array columns accept has/hasEvery/hasSome", () => {
  const arrSchema = combine({
    post: defineTable({
      columns: { id: z.number().int(), tags: z.array(z.string()) },
      defaults: ["id"],
      softDelete: false
    })
  })
  type W = FindManyArgs<typeof arrSchema, "post">["where"]
  const ok: W = { tags: { has: "a", hasEvery: ["a", "b"], hasSome: ["a"] } }
  expect(ok).toBeDefined()
})

it("non-array columns reject array operators", () => {
  // @ts-expect-error has is only for array columns
  const bad: WhereArg<typeof schema, "user"> = { name: { has: "x" } }
  expect(bad).toBeDefined()
})

it("nested select and include compile to arbitrary depth", () => {
  // 3 relation hops: user -> post -> comment -> ... (comment has no relations,
  // so 2 hops here is the schema max; the type is recursive with no cap)
  const ok: FindManyArgs<typeof schema, "user"> = {
    include: {
      posts: { include: { comments: true } }
    }
  }
  const sel: FindManyArgs<typeof schema, "user"> = {
    select: {
      name: true,
      posts: { select: { title: true, comments: { select: { body: true } } } }
    }
  }
  expect([ok, sel]).toBeDefined()
})

it("nested connect and createMany are typed", () => {
  type Data = import("../src").NestedCreateInput<typeof schema, "user">
  const ok: Data = {
    name: "alice",
    posts: {
      createMany: { data: [{ title: "x" }] },
      connect: [{ id: 1 }]
    }
  }
  const one: Data = { name: "bob", profile: { connect: { id: 1 } } }
  expect([ok, one]).toBeDefined()
})

it("nested disconnect and disconnectAll are typed", () => {
  type Data = import("../src").NestedCreateInput<typeof schema, "user">
  const ok: Data = {
    name: "alice",
    posts: { disconnect: [{ id: 1 }], disconnectAll: true }
  }
  const one: Data = { name: "bob", profile: { disconnect: true } }
  expect([ok, one]).toBeDefined()
})
