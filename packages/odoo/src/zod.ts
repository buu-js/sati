import { z } from "zod"
import { OdooModelMapBase, type Domain } from "@buujs/sati-odoo"

export function createZodSchema<ModelMap extends OdooModelMapBase>() {
  return function <
    Name extends keyof ModelMap & string,
    Body extends z.ZodTypeAny = z.ZodCustom<Partial<ModelMap[Name]["write"]>>
  >(_name: Name, body?: Body) {
    type Read = ModelMap[Name]["read"]

    const selectedBody = (body ?? z.any()) as Body

    function read<F extends ReadonlyArray<keyof Read & string>>() {
      return z.object({
        id: z.number(),
        fields: z.custom<F>()
      })
    }

    function searchRead<F extends ReadonlyArray<keyof Read & string>>() {
      return z.object({
        domain: z.custom<Domain<Read>>().optional(),
        fields: z.custom<F>().optional(),
        limit: z.number().optional(),
        order: z.string().optional(),
        offset: z.number().optional()
      })
    }

    function create() {
      return z.object({
        body: selectedBody
      })
    }

    function createMany() {
      return z.object({
        body: z.array(selectedBody)
      })
    }

    function write() {
      return z.object({
        id: z.number(),
        body: selectedBody
      })
    }

    function writeMany() {
      return z.object({
        id: z.number(),
        body: z.array(selectedBody)
      })
    }

    function unlink() {
      return z.object({
        id: z.number()
      })
    }

    function unlinkMany() {
      return z.object({
        ids: z.array(z.number())
      })
    }

    return {
      read,
      searchRead,
      create,
      createMany,
      write,
      writeMany,
      unlink,
      unlinkMany
    }
  }
}
