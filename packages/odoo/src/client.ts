import {
  AppAccess,
  GroupDetail,
  OdooConfig,
  OdooFetchOptions,
  OdooLogin,
  OdooParams,
  OdooResponse,
  OdooSession
} from "./types"
import { OdooError } from "./errors"
import { assert } from "@buujs/sati-utils"

export type OdooModelMapBase = Record<string, { read: any; write: any }>

export type DefaultModelMap = Record<
  string,
  { read: Record<string, any>; write: Record<string, any> }
>

// ---------------------------------------------------------------------------
// Domain helpers
// ---------------------------------------------------------------------------

type DomainOperator =
  | "="
  | "!="
  | ">"
  | ">="
  | "<"
  | "<="
  | "like"
  | "not like"
  | "ilike"
  | "not ilike"
  | "in"
  | "not in"
  | "child_of"
  | "parent_of"
  | "=like"
  | "=ilike"

type DomainLeaf<Read> = [keyof Read & string, DomainOperator, any]
type DomainLogical = "&" | "|" | "!"

export type Domain<Read> = Array<DomainLeaf<Read> | DomainLogical>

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

  const exec = async <T>({ params }: { params: OdooParams }): Promise<T> => {
    assert(
      auth?.type === "session" && !!auth.cookie,
      new OdooError({ code: 401, message: "Odoo unauthenticated" })
    )
    if (!params.args) params.args = []
    if (!params.kwargs) params.kwargs = {}

    const { result } = await odooFetch(`${host}/web/dataset/call_kw`, {
      params,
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
      }): Promise<Pick<Read, F[number]>> => {
        const result = await exec<Pick<Read, F[number]>[]>({
          params: {
            model: name,
            method: "read",
            args: [[options.id], options.fields as unknown as string[]]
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
      }): Promise<Pick<Read, F[number]>[]> =>
        exec({
          params: { model: name, method: "search_read", kwargs: options }
        }),

      create: async (options: { body: Partial<Write> }): Promise<number> =>
        exec({
          params: { model: name, method: "create", args: [options.body] }
        }),

      createMany: async (options: { body: Partial<Write>[] }): Promise<number[]> =>
        exec({
          params: { model: name, method: "create", args: [options.body] }
        }),

      write: async (options: { id: number; body: Partial<Write> }): Promise<boolean> =>
        exec({
          params: { model: name, method: "write", args: [[options.id], options.body] }
        }),

      writeMany: async (options: {
        ids: number[]
        body: Partial<Write>
      }): Promise<boolean> =>
        exec({
          params: { model: name, method: "write", args: [options.ids, options.body] }
        }),

      unlink: async (options: { id: number }): Promise<boolean> =>
        exec({
          params: { model: name, method: "unlink", args: [[options.id]] }
        }),

      unlinkMany: async (options: { ids: number[] }): Promise<boolean> =>
        exec({
          params: { model: name, method: "unlink", args: [options.ids] }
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
    model
  }
}
