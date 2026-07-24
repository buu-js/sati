import { createMiddleware } from "hono/factory"
import { createOdooClient } from "./client"
import { OdooConfig, DefaultModelMap, OdooModelMapBase } from "./types"
import { OdooError } from "./errors"
import { HTTPException } from "hono/http-exception"
import { type Context } from "hono"

export type OdooEnv<ModelMap extends OdooModelMapBase = DefaultModelMap> = {
  Variables: {
    odoo: ReturnType<typeof createOdooClient<ModelMap>>
  }
}

export type OdooRefreshAuth<
  ModelMap extends OdooModelMapBase = DefaultModelMap,
  Env extends OdooEnv<ModelMap> = OdooEnv<ModelMap>
> = (
  c: Context<Env>,
  client: ReturnType<typeof createOdooClient<ModelMap>>
) => Promise<void> | void

export const odoo = <
  ModelMap extends OdooModelMapBase = DefaultModelMap,
  Env extends OdooEnv<ModelMap> = OdooEnv<ModelMap>
>(
  config: OdooConfig,
  onRefreshAuth: OdooRefreshAuth<ModelMap, Env>
) =>
  createMiddleware<Env>(async (c, next) => {
    const client = createOdooClient<ModelMap>(config)
    if (onRefreshAuth) await onRefreshAuth(c, client)
    c.set("odoo", client)

    try {
      await next()
    } catch (error) {
      if (error instanceof OdooError) {
        const status = error.code === 401 ? 401 : 400
        throw new HTTPException(status, {
          message: error.message,
          cause: error
        })
      }
      throw error
    }
  })
