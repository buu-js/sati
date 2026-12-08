export type OdooModelMapBase = Record<string, { read: any; write: any }>

export type DefaultModelMap = Record<
  string,
  { read: Record<string, any>; write: Record<string, any> }
>

export type DomainOperator =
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

export type DomainLeaf<Read> = [keyof Read & string, DomainOperator, any]
export type DomainLogical = "&" | "|" | "!"

export type Domain<Read> = Array<DomainLeaf<Read> | DomainLogical>

export type OdooContext = Record<string, any>

export type OdooSession = {
  type: "session"
  cookie: string
  username: string
  name: string
  uid: number
}

export type OdooLogin = {
  type: "login"
  login: string
  password: string
  db: string
}

export interface OdooConfig {
  host: string
  dispatcher?: unknown
}

export type GroupDetail = {
  id: number
  name: string
  category_id: [number, string] | false
  implied_ids: number[]
}

export type AppAccess = {
  appId: number
  appName: string
  level: string
  allLevels: string[]
}

export type OdooFetchOptions = {
  params: Record<string, any>
  cookie?: string
  dispatcher?: unknown
}

export interface OdooParams {
  model: string
  method: string
  args?: any[]
  kwargs?: Record<string, any>
}

export interface OdooResponse<T = any> {
  jsonrpc: string
  id: number | null
  result?: T
  error?: {
    code: number
    message: string
    data: any
  }
}

export type OdooCreate<T> = (
  model: string,
  options: {
    body: Record<string, any>
  }
) => Promise<OdooResponse<T>>

export type OdooFind<T> = (
  model: string,
  options: { fields: string[]; limit: number; query: string[] }
) => Promise<OdooResponse<T>>

export type OdooUpdate<T> = (
  model: string,
  { id, body }: { id: number; body: Record<string, any> }
) => Promise<OdooResponse<T>>
