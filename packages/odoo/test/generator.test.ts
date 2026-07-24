import { describe, it, expect, vi, beforeEach } from "vitest"
import { generateOdooTypes } from "../src/generator"

const mockExec = vi.fn()
const mockLogin = vi.fn()
const mockSetAuth = vi.fn()

vi.mock("../src/client", () => ({
  createOdooClient: vi.fn(() => ({
    login: mockLogin,
    setAuth: mockSetAuth,
    exec: mockExec
  }))
}))

vi.mock("@buujs/sati-utils", () => ({
  assert: vi.fn((condition: unknown, msg: string) => {
    if (!condition) throw new Error(msg)
  })
}))

const mockSession = {
  cookie: "session_id=abc123;",
  username: "admin",
  name: "Admin",
  uid: 1
}

const baseConfig = {
  host: "https://odoo.example.com",
  login: "admin",
  password: "secret",
  db: "testdb",
  models: ["res.partner"]
}

beforeEach(() => {
  vi.clearAllMocks()
  mockLogin.mockResolvedValue(mockSession)
})

describe("generateOdooTypes()", () => {
  describe("authentication flow", () => {
    it("calls login with correct credentials", async () => {
      mockExec.mockResolvedValue({})

      await generateOdooTypes(baseConfig)

      expect(mockLogin).toHaveBeenCalledWith({
        login: "admin",
        password: "secret",
        db: "testdb"
      })
    })

    it("calls setAuth with the session cookie and info", async () => {
      mockExec.mockResolvedValue({})

      await generateOdooTypes(baseConfig)

      expect(mockSetAuth).toHaveBeenCalledWith(mockSession)
    })

    it("throws when login returns no session", async () => {
      mockLogin.mockResolvedValue(null)

      await expect(generateOdooTypes(baseConfig)).rejects.toThrow("Odoo login failed")
    })

    it("throws when login returns a session without a cookie", async () => {
      mockLogin.mockResolvedValue({
        uid: 1,
        username: "admin",
        name: "Admin",
        cookie: undefined
      })

      await expect(generateOdooTypes(baseConfig)).rejects.toThrow("Odoo login failed")
    })
  })

  describe("fields_get call", () => {
    it("calls fields_get for each model with the expected attributes", async () => {
      mockExec.mockResolvedValue({})

      await generateOdooTypes({ ...baseConfig, models: ["res.partner", "sale.order"] })

      expect(mockExec).toHaveBeenCalledTimes(2)
      expect(mockExec).toHaveBeenCalledWith({
        params: {
          model: "res.partner",
          method: "fields_get",
          args: [],
          kwargs: {
            attributes: [
              "string",
              "type",
              "required",
              "readonly",
              "relation",
              "selection",
              "help"
            ]
          }
        }
      })
      expect(mockExec).toHaveBeenCalledWith({
        params: {
          model: "sale.order",
          method: "fields_get",
          args: [],
          kwargs: {
            attributes: [
              "string",
              "type",
              "required",
              "readonly",
              "relation",
              "selection",
              "help"
            ]
          }
        }
      })
    })
  })

  describe("output structure", () => {
    it("includes auto-generated file header", async () => {
      mockExec.mockResolvedValue({})

      const output = await generateOdooTypes(baseConfig)

      expect(output).toContain("AUTO-GENERATED")
      expect(output).toContain("do not edit by hand")
      expect(output).toContain("https://odoo.example.com")
      expect(output).toContain("testdb")
      expect(output).toContain("res.partner")
    })

    it("includes OdooCommand type definition", async () => {
      mockExec.mockResolvedValue({})

      const output = await generateOdooTypes(baseConfig)

      expect(output).toContain("export type OdooCommand = [number, number, ...any[]]")
    })

    it("includes OdooModelMap type with correct model entry", async () => {
      mockExec.mockResolvedValue({})

      const output = await generateOdooTypes(baseConfig)

      expect(output).toContain("export type OdooModelMap = {")
      expect(output).toContain(
        '"res.partner": { read: ResPartnerRead; write: ResPartnerWrite }'
      )
    })

    it("generates PascalCase interface names from dot-separated model names", async () => {
      mockExec.mockResolvedValue({})

      const output = await generateOdooTypes({
        ...baseConfig,
        models: ["sale.order.line"]
      })

      expect(output).toContain("SaleOrderLineRead")
      expect(output).toContain("SaleOrderLineWrite")
    })
  })

  describe("field type mapping", () => {
    const makeConfig = () => ({
      ...baseConfig,
      models: ["test.model"]
    })

    const setupFields = (fields: Record<string, any>) => {
      mockExec.mockResolvedValue(fields)
    }

    it("maps char to string", async () => {
      setupFields({ name: { type: "char" } })
      const output = await generateOdooTypes(makeConfig())
      expect(output).toContain("name?: string")
    })

    it("maps text to string", async () => {
      setupFields({ description: { type: "text" } })
      const output = await generateOdooTypes(makeConfig())
      expect(output).toContain("description?: string")
    })

    it("maps date and datetime to string", async () => {
      setupFields({ birth_date: { type: "date" }, created_at: { type: "datetime" } })
      const output = await generateOdooTypes(makeConfig())
      expect(output).toContain("birth_date?: string")
      expect(output).toContain("created_at?: string")
    })

    it("maps integer and float to number", async () => {
      setupFields({ qty: { type: "integer" }, price: { type: "float" } })
      const output = await generateOdooTypes(makeConfig())
      expect(output).toContain("price?: number")
      expect(output).toContain("qty?: number")
    })

    it("maps monetary to number", async () => {
      setupFields({ amount: { type: "monetary" } })
      const output = await generateOdooTypes(makeConfig())
      expect(output).toContain("amount?: number")
    })

    it("maps boolean to boolean", async () => {
      setupFields({ active: { type: "boolean" } })
      const output = await generateOdooTypes(makeConfig())
      expect(output).toContain("active?: boolean")
    })

    it("maps selection with known values to a literal union", async () => {
      setupFields({
        state: {
          type: "selection",
          selection: [
            ["draft", "Draft"],
            ["done", "Done"]
          ]
        }
      })
      const output = await generateOdooTypes(makeConfig())
      expect(output).toContain('"draft" | "done"')
    })

    it("maps selection with empty array to string (dynamic selection)", async () => {
      setupFields({ state: { type: "selection", selection: [] } })
      const output = await generateOdooTypes(makeConfig())
      expect(output).toContain("state?: string")
    })

    it("maps selection with non-array value to string (dynamic selection)", async () => {
      setupFields({ state: { type: "selection", selection: "compute_states" } })
      const output = await generateOdooTypes(makeConfig())
      expect(output).toContain("state?: string")
    })

    it("maps many2one to [number, string] for read and number | false for write", async () => {
      setupFields({ partner_id: { type: "many2one" } })
      const output = await generateOdooTypes(makeConfig())
      expect(output).toContain("partner_id?: [number, string]")
      expect(output).toContain("partner_id?: number | false")
    })

    it("maps one2many to number[] for read and OdooCommand[] for write", async () => {
      setupFields({ order_line: { type: "one2many" } })
      const output = await generateOdooTypes(makeConfig())
      expect(output).toContain("order_line?: number[]")
      expect(output).toContain("order_line?: OdooCommand[]")
    })

    it("maps many2many to number[] for read and OdooCommand[] for write", async () => {
      setupFields({ tag_ids: { type: "many2many" } })
      const output = await generateOdooTypes(makeConfig())
      expect(output).toContain("tag_ids?: number[]")
      expect(output).toContain("tag_ids?: OdooCommand[]")
    })

    it("maps unknown field type to any", async () => {
      setupFields({ weird_field: { type: "reference" } })
      const output = await generateOdooTypes(makeConfig())
      expect(output).toContain("weird_field?: any")
    })
  })

  describe("required and readonly modifiers", () => {
    it("omits ? for required fields", async () => {
      mockExec.mockResolvedValue({ name: { type: "char", required: true } })
      const output = await generateOdooTypes(baseConfig)
      expect(output).toContain("name: string")
      expect(output).not.toContain("name?: string")
    })

    it("excludes readonly fields from the Write interface", async () => {
      mockExec.mockResolvedValue({ display_name: { type: "char", readonly: true } })
      const output = await generateOdooTypes(baseConfig)

      // Read interface must declare the field
      expect(output).toContain("display_name?: string")
      // Write interface omits it via Omit<> and has no body declaration
      expect(output).toMatch(
        /ResPartnerWrite extends Omit<ResPartnerRead, "display_name"> \{\}/
      )
    })

    it("excludes id field from the Write interface", async () => {
      mockExec.mockResolvedValue({ id: { type: "integer" } })
      const output = await generateOdooTypes(baseConfig)

      // Read interface must declare id
      expect(output).toContain("id?: number")
      // Write interface omits it via Omit<> and has no body declaration
      expect(output).toMatch(/ResPartnerWrite extends Omit<ResPartnerRead, "id"> \{\}/)
    })
  })

  describe("field comments", () => {
    it("generates JSDoc comment from the string label", async () => {
      mockExec.mockResolvedValue({ name: { type: "char", string: "Customer Name" } })
      const output = await generateOdooTypes(baseConfig)
      expect(output).toContain("/** Customer Name */")
    })

    it("includes relation in the comment", async () => {
      mockExec.mockResolvedValue({
        partner_id: { type: "many2one", string: "Partner", relation: "res.partner" }
      })
      const output = await generateOdooTypes(baseConfig)
      expect(output).toContain("/** Partner — relation: res.partner */")
    })

    it("includes help text in the comment", async () => {
      mockExec.mockResolvedValue({
        vat: { type: "char", string: "VAT", help: "Tax identification number" }
      })
      const output = await generateOdooTypes(baseConfig)
      expect(output).toContain("/** VAT — Tax identification number */")
    })

    it("omits comment when there is no string, relation, or help", async () => {
      mockExec.mockResolvedValue({ name: { type: "char" } })
      const output = await generateOdooTypes(baseConfig)
      // Extract only the Read interface body to avoid the file header / OdooModelMap comments
      const match = output.match(/export interface ResPartnerRead \{([^}]*)\}/)
      expect(match).not.toBeNull()
      expect(match![1]).not.toContain("/**")
    })
  })

  describe("field ordering", () => {
    it("sorts fields alphabetically in the generated interface", async () => {
      mockExec.mockResolvedValue({
        zzz: { type: "char" },
        aaa: { type: "char" },
        mmm: { type: "char" }
      })
      const output = await generateOdooTypes(baseConfig)
      const aaaIdx = output.indexOf("aaa")
      const mmmIdx = output.indexOf("mmm")
      const zzzIdx = output.indexOf("zzz")
      expect(aaaIdx).toBeLessThan(mmmIdx)
      expect(mmmIdx).toBeLessThan(zzzIdx)
    })
  })
})
