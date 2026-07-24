import { createOdooClient } from "./client"
import { assert } from "@buujs/sati-utils"
import { OdooLogin } from "./types"

type GenerateOdooTypesConfig = {
  host: string
  models: string[]
} & Omit<OdooLogin, "type">

interface OdooFieldDef {
  string?: string
  type: string
  required?: boolean
  readonly?: boolean
  relation?: string
  selection?: [string, string][] | string
  help?: string
}

interface MappedType {
  read: string
  write: string
}

function mapFieldType(field: OdooFieldDef): MappedType {
  switch (field.type) {
    case "char":
    case "text":
    case "html":
    case "date":
    case "datetime":
    case "binary":
      return { read: "string", write: "string" }

    case "integer":
    case "float":
    case "monetary":
      return { read: "number", write: "number" }

    case "boolean":
      return { read: "boolean", write: "boolean" }

    case "selection": {
      if (Array.isArray(field.selection) && field.selection.length > 0) {
        const literal = field.selection
          .map(([value]) => JSON.stringify(value))
          .join(" | ")
        return { read: literal, write: literal }
      }
      // dynamic selection (options computed by a Python method) — Odoo can't
      // tell us the possible values without calling that method, fall back
      // to string
      return { read: "string", write: "string" }
    }

    case "many2one":
      // read: [id, display_name]; write: an id, or false to unset
      return { read: "[number, string]", write: "number | false" }

    case "one2many":
    case "many2many":
      // read: array of related ids; write: Odoo command tuples,
      // e.g. [[6, 0, [ids]]] to replace all links
      return { read: "number[]", write: "OdooCommand[]" }

    default:
      return { read: "any", write: "any" }
  }
}

// -----------------------------------------------------------------------------
// 3. Interface generation
// -----------------------------------------------------------------------------

function pascalCase(model: string) {
  return model
    .split(".")
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join("")
}

function buildFieldComment(def: OdooFieldDef): string | null {
  const parts: string[] = []
  if (def.string) parts.push(def.string)
  if (def.relation) parts.push(`relation: ${def.relation}`)
  if (def.help) parts.push(def.help)
  if (parts.length === 0) return null
  return `  /** ${parts.join(" — ")} */`
}

function generateModelTypes(model: string, fields: Record<string, OdooFieldDef>) {
  const name = pascalCase(model)
  const readLines: string[] = []
  const writeOverrideLines: string[] = []
  const omitFieldNames: string[] = []

  const sortedFields = Object.entries(fields).sort(([a], [b]) => a.localeCompare(b))

  for (const [fieldName, def] of sortedFields) {
    const { read, write } = mapFieldType(def)
    const optional = def.required ? "" : "?"
    const comment = buildFieldComment(def)

    if (comment) readLines.push(comment)
    readLines.push(`  ${fieldName}${optional}: ${read}`)

    // read-only fields (computed, related, id, etc.) don't belong on Write
    if (def.readonly || fieldName === "id") {
      omitFieldNames.push(fieldName)
      continue
    }

    // relational fields have a write shape that differs from the read shape
    // (e.g. many2one read: [id, name] vs write: id | false) — these can't just
    // be inherited via Omit, they need to be omitted AND redeclared
    if (write !== read) {
      omitFieldNames.push(fieldName)
      if (comment) writeOverrideLines.push(comment)
      writeOverrideLines.push(`  ${fieldName}${optional}: ${write}`)
    }
  }

  const readInterface = `export interface ${name}Read {\n${readLines.join("\n")}\n}`

  const base =
    omitFieldNames.length > 0
      ? `Omit<${name}Read, ${omitFieldNames.map((f) => JSON.stringify(f)).join(" | ")}>`
      : `${name}Read`

  const writeBody =
    writeOverrideLines.length > 0 ? `\n${writeOverrideLines.join("\n")}\n` : ""
  const writeInterface = `export interface ${name}Write extends ${base} {${writeBody}}`

  return { name, readInterface, writeInterface }
}

export async function generateOdooTypes(config: GenerateOdooTypesConfig) {
  const { host, models, ...loginOptions } = config
  const odoo = createOdooClient({ host })
  const session = await odoo.login(loginOptions)

  assert(session && session.cookie, "Odoo login failed")
  odoo.setAuth({ ...session, cookie: session.cookie })

  const modelBlocks: string[] = []
  const mapEntries: string[] = []

  for (const model of models) {
    const fields = await odoo.exec<Record<string, OdooFieldDef>>({
      params: {
        model,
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
    const { name, readInterface, writeInterface } = generateModelTypes(model, fields)

    modelBlocks.push(readInterface, writeInterface)
    mapEntries.push(`  "${model}": { read: ${name}Read; write: ${name}Write }`)
  }

  const output = `/**
 * AUTO-GENERATED by @buujs/sati-odoo/generator — do not edit by hand.
 * Generated: ${new Date().toISOString()}
 * Source: ${host} (db: ${loginOptions.db})
 * Models: ${models.join(", ")}
 *
 * Usage:
 *   import type { OdooModelMap } from "./odoo-generated-models"
 *   const odoo = createOdooClient<OdooModelMap>({ host, dispatcher })
 */

export type OdooCommand = [number, number, ...any[]]

${modelBlocks.join("\n\n")}

/** Pass this as createOdooClient<OdooModelMap>(...) to get typed model() calls. */
export type OdooModelMap = {
${mapEntries.join("\n")}
}
`
  return output
}
