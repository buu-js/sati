import { describe, it, expect } from "vitest"
import { z } from "zod"
import { createZodSchema } from "../src/zod"

type TestModelMap = {
  partner: {
    read: { id: number; name: string; email: string; active: boolean }
    write: { name: string; email: string; active: boolean }
  }
  product: {
    read: { id: number; name: string; price: number }
    write: { name: string; price: number }
  }
}

const schema = createZodSchema<TestModelMap>()("partner")

describe("createZodSchema", () => {
  describe("read()", () => {
    it("should validate a valid read input", () => {
      const readSchema = schema.read()
      const result = readSchema.safeParse({ id: 1, fields: ["name", "email"] })
      expect(result.success).toBe(true)
    })

    it("should fail when id is missing", () => {
      const readSchema = schema.read()
      const result = readSchema.safeParse({ fields: ["name"] })
      expect(result.success).toBe(false)
    })

    it("should fail when id is not a number", () => {
      const readSchema = schema.read()
      const result = readSchema.safeParse({ id: "abc", fields: ["name"] })
      expect(result.success).toBe(false)
    })
  })

  describe("searchRead()", () => {
    it("should validate with all optional fields omitted", () => {
      const searchReadSchema = schema.searchRead()
      const result = searchReadSchema.safeParse({})
      expect(result.success).toBe(true)
    })

    it("should validate with domain and fields", () => {
      const searchReadSchema = schema.searchRead()
      const result = searchReadSchema.safeParse({
        domain: [["name", "=", "Test"]],
        fields: ["name", "email"],
        limit: 10,
        order: "name asc",
        offset: 0
      })
      expect(result.success).toBe(true)
    })

    it("should fail when limit is not a number", () => {
      const searchReadSchema = schema.searchRead()
      const result = searchReadSchema.safeParse({ limit: "ten" })
      expect(result.success).toBe(false)
    })

    it("should fail when offset is not a number", () => {
      const searchReadSchema = schema.searchRead()
      const result = searchReadSchema.safeParse({ offset: "five" })
      expect(result.success).toBe(false)
    })

    it("should fail when order is not a string", () => {
      const searchReadSchema = schema.searchRead()
      const result = searchReadSchema.safeParse({ order: 123 })
      expect(result.success).toBe(false)
    })
  })

  describe("create()", () => {
    it("should validate a valid create input with default body (z.any())", () => {
      const createSchema = schema.create()
      const result = createSchema.safeParse({ body: { name: "Test" } })
      expect(result.success).toBe(true)
    })

    it("should fail when body is missing", () => {
      const createSchema = schema.create()
      const result = createSchema.safeParse({})
      expect(result.success).toBe(false)
    })

    it("should validate with a custom body schema", () => {
      const customSchema = createZodSchema<TestModelMap>()(
        "partner",
        z.object({ name: z.string(), email: z.string().email() })
      )
      const createSchema = customSchema.create()
      const valid = createSchema.safeParse({
        body: { name: "Alice", email: "alice@example.com" }
      })
      expect(valid.success).toBe(true)

      const invalid = createSchema.safeParse({
        body: { name: "Alice", email: "not-an-email" }
      })
      expect(invalid.success).toBe(false)
    })
  })

  describe("createMany()", () => {
    it("should validate an array of bodies", () => {
      const createManySchema = schema.createMany()
      const result = createManySchema.safeParse({
        body: [{ name: "A" }, { name: "B" }]
      })
      expect(result.success).toBe(true)
    })

    it("should fail when body is not an array", () => {
      const createManySchema = schema.createMany()
      const result = createManySchema.safeParse({ body: { name: "A" } })
      expect(result.success).toBe(false)
    })

    it("should fail when body is missing", () => {
      const createManySchema = schema.createMany()
      const result = createManySchema.safeParse({})
      expect(result.success).toBe(false)
    })
  })

  describe("write()", () => {
    it("should validate a valid write input", () => {
      const writeSchema = schema.write()
      const result = writeSchema.safeParse({ id: 1, body: { name: "Updated" } })
      expect(result.success).toBe(true)
    })

    it("should fail when id is missing", () => {
      const writeSchema = schema.write()
      const result = writeSchema.safeParse({ body: { name: "Updated" } })
      expect(result.success).toBe(false)
    })

    it("should fail when id is not a number", () => {
      const writeSchema = schema.write()
      const result = writeSchema.safeParse({ id: "one", body: { name: "X" } })
      expect(result.success).toBe(false)
    })

    it("should fail when body is missing", () => {
      const writeSchema = schema.write()
      const result = writeSchema.safeParse({ id: 1 })
      expect(result.success).toBe(false)
    })
  })

  describe("writeMany()", () => {
    it("should validate a valid writeMany input", () => {
      const writeManySchema = schema.writeMany()
      const result = writeManySchema.safeParse({
        id: 1,
        body: [{ name: "A" }, { name: "B" }]
      })
      expect(result.success).toBe(true)
    })

    it("should fail when body is not an array", () => {
      const writeManySchema = schema.writeMany()
      const result = writeManySchema.safeParse({ id: 1, body: { name: "A" } })
      expect(result.success).toBe(false)
    })

    it("should fail when id is missing", () => {
      const writeManySchema = schema.writeMany()
      const result = writeManySchema.safeParse({ body: [{ name: "A" }] })
      expect(result.success).toBe(false)
    })
  })

  describe("unlink()", () => {
    it("should validate a valid unlink input", () => {
      const unlinkSchema = schema.unlink()
      const result = unlinkSchema.safeParse({ id: 42 })
      expect(result.success).toBe(true)
    })

    it("should fail when id is missing", () => {
      const unlinkSchema = schema.unlink()
      const result = unlinkSchema.safeParse({})
      expect(result.success).toBe(false)
    })

    it("should fail when id is not a number", () => {
      const unlinkSchema = schema.unlink()
      const result = unlinkSchema.safeParse({ id: "42" })
      expect(result.success).toBe(false)
    })
  })

  describe("unlinkMany()", () => {
    it("should validate a valid unlinkMany input", () => {
      const unlinkManySchema = schema.unlinkMany()
      const result = unlinkManySchema.safeParse({ ids: [1, 2, 3] })
      expect(result.success).toBe(true)
    })

    it("should validate an empty ids array", () => {
      const unlinkManySchema = schema.unlinkMany()
      const result = unlinkManySchema.safeParse({ ids: [] })
      expect(result.success).toBe(true)
    })

    it("should fail when ids is not an array", () => {
      const unlinkManySchema = schema.unlinkMany()
      const result = unlinkManySchema.safeParse({ ids: 1 })
      expect(result.success).toBe(false)
    })

    it("should fail when ids contains non-numbers", () => {
      const unlinkManySchema = schema.unlinkMany()
      const result = unlinkManySchema.safeParse({ ids: ["a", "b"] })
      expect(result.success).toBe(false)
    })

    it("should fail when ids is missing", () => {
      const unlinkManySchema = schema.unlinkMany()
      const result = unlinkManySchema.safeParse({})
      expect(result.success).toBe(false)
    })
  })

  describe("returned schema object shape", () => {
    it("should expose all expected methods", () => {
      const s = createZodSchema<TestModelMap>()("product")
      expect(typeof s.read).toBe("function")
      expect(typeof s.searchRead).toBe("function")
      expect(typeof s.create).toBe("function")
      expect(typeof s.createMany).toBe("function")
      expect(typeof s.write).toBe("function")
      expect(typeof s.writeMany).toBe("function")
      expect(typeof s.unlink).toBe("function")
      expect(typeof s.unlinkMany).toBe("function")
    })
  })
})
