import {
  AppAccess,
  DefaultModelMap,
  Domain,
  GroupDetail,
  OdooConfig,
  OdooContext,
  OdooFetchOptions,
  OdooLogin,
  OdooModelMapBase,
  OdooParams,
  OdooResponse,
  OdooSession
} from "./types"
import { OdooError } from "./errors"
import { assert } from "@buujs/sati-utils"

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export const createOdooClient = <ModelMap extends OdooModelMapBase = DefaultModelMap>(
  config: OdooConfig
) => {
  const { host, dispatcher } = config
  let auth: OdooSession | OdooLogin | null = null

  async function odooFetch<T>(
    url: string,
    { params, cookie, dispatcher: reqDispatcher }: OdooFetchOptions
  ) {
    const options = {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(cookie && { Cookie: cookie })
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "call",
        params
      }),
      dispatcher: reqDispatcher ?? dispatcher
    }

    const response = await fetch(url, options)
    const data = (await response.json()) as OdooResponse<T>

    assert(!data?.error, new OdooError({ ...data.error!, code: 400 }))
    const setCookie = response.headers.get("set-cookie")!

    return { result: data.result, cookie: setCookie }
  }

  async function login({ login, password, db }: Omit<OdooLogin, "type">) {
    const { result, cookie } = (await odooFetch(`${host}/web/session/authenticate`, {
      params: { login, password, db },
      dispatcher
    })) as { result: Record<string, any>; cookie?: string }

    return {
      cookie,
      username: result.username,
      name: result.name,
      uid: result.uid
    }
  }

  async function accessControl(): Promise<AppAccess[]> {
    assert(
      auth?.type === "session" && !!auth.uid,
      new OdooError({ code: 401, message: "Odoo unauthenticated" })
    )

    const userResult: any = await exec({
      params: {
        model: "res.users",
        method: "read",
        args: [[auth?.uid], ["groups_id"]]
      }
    })

    const groupIds: number[] = userResult[0].groups_id
    const groups: any = await exec({
      params: {
        model: "res.groups",
        method: "search_read",
        kwargs: {
          domain: [["id", "in", groupIds]],
          fields: ["name", "category_id", "implied_ids"]
        }
      }
    })

    return computeAccessControl(groups)

    function computeAccessControl(groups: GroupDetail[]): AppAccess[] {
      const byCategory: Record<number, GroupDetail[]> = {}

      for (const g of groups) {
        if (!g.category_id) continue // technical group without an app, skip
        const catId = g.category_id[0]
        ;(byCategory[catId] ??= []).push(g)
      }

      const result: AppAccess[] = []

      for (const [catIdStr, groupsInCat] of Object.entries(byCategory)) {
        const catId = Number(catIdStr)

        const impliedSet = new Set<number>()
        for (const g of groupsInCat) {
          g.implied_ids.forEach((id) => impliedSet.add(id))
        }

        const topGroups = groupsInCat.filter((g) => !impliedSet.has(g.id))

        result.push({
          appId: catId,
          appName: (groupsInCat[0].category_id as [number, string])[1],
          level: topGroups.map((g) => g.name).join(" / "),
          allLevels: groupsInCat.map((g) => g.name)
        })
      }

      return result
    }
  }

  function setAuth<Session extends OdooSession>(_auth: Omit<Session, "type">) {
    auth = { type: "session", ..._auth }
  }

  let defaultContext: OdooContext = {}

  function setContext(context: OdooContext) {
    defaultContext = { ...defaultContext, ...context }
  }

  const exec = async <T>({ params }: { params: OdooParams }): Promise<T> => {
    assert(
      auth?.type === "session" && !!auth.cookie,
      new OdooError({ code: 401, message: "Odoo unauthenticated" })
    )

    const kwargs = { ...params.kwargs }
    const context = { ...defaultContext, ...kwargs.context } as OdooContext
    if (Object.keys(context).length > 0) kwargs.context = context
    else delete kwargs.context

    const { result } = await odooFetch(`${host}/web/dataset/call_kw`, {
      params: { ...params, args: params.args ?? [], kwargs },
      cookie: auth.cookie
    })

    return result as T
  }

  function model<M extends keyof ModelMap & string>(name: M) {
    type Read = ModelMap[M]["read"]
    type Write = ModelMap[M]["write"]

    return {
      read: async <F extends ReadonlyArray<keyof Read & string>>(options: {
        id: number
        fields: F
        context?: OdooContext
      }): Promise<Pick<Read, F[number]>> => {
        const result = await exec<Pick<Read, F[number]>[]>({
          params: {
            model: name,
            method: "read",
            args: [[options.id], options.fields as unknown as string[]],
            kwargs: { context: options.context }
          }
        })
        return result[0]
      },

      searchRead: async <F extends ReadonlyArray<keyof Read & string>>(options: {
        fields: F
        domain?: Domain<Read>
        limit?: number
        order?: string
        offset?: number
        context?: OdooContext
      }): Promise<Pick<Read, F[number]>[]> =>
        exec({
          params: { model: name, method: "search_read", kwargs: options }
        }),

      create: async (options: {
        body: Partial<Write>
        context?: OdooContext
      }): Promise<number> =>
        exec({
          params: {
            model: name,
            method: "create",
            args: [options.body],
            kwargs: { context: options.context }
          }
        }),

      createMany: async (options: {
        body: Partial<Write>[]
        context?: OdooContext
      }): Promise<number[]> =>
        exec({
          params: {
            model: name,
            method: "create",
            args: [options.body],
            kwargs: { context: options.context }
          }
        }),

      write: async (options: {
        id: number
        body: Partial<Write>
        context?: OdooContext
      }): Promise<boolean> =>
        exec({
          params: {
            model: name,
            method: "write",
            args: [[options.id], options.body],
            kwargs: { context: options.context }
          }
        }),

      writeMany: async (options: {
        ids: number[]
        body: Partial<Write>
        context?: OdooContext
      }): Promise<boolean> =>
        exec({
          params: {
            model: name,
            method: "write",
            args: [options.ids, options.body],
            kwargs: { context: options.context }
          }
        }),

      unlink: async (options: {
        id: number
        context?: OdooContext
      }): Promise<boolean> =>
        exec({
          params: {
            model: name,
            method: "unlink",
            args: [[options.id]],
            kwargs: { context: options.context }
          }
        }),

      unlinkMany: async (options: {
        ids: number[]
        context?: OdooContext
      }): Promise<boolean> =>
        exec({
          params: {
            model: name,
            method: "unlink",
            args: [options.ids],
            kwargs: { context: options.context }
          }
        })
    }
  }

  return {
    login,
    accessControl,
    get auth() {
      return auth
    },
    exec,
    setAuth,
    setContext,
    model
  }
}
