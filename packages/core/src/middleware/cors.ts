import { cors as CORS } from "hono/cors"

export type CorsOptions =
  | {
      baseDomain: string
    }
  | NonNullable<Parameters<typeof CORS>[0]>["origin"]

export const cors = (options: CorsOptions) => {
  if (typeof options === "object" && options !== null && "baseDomain" in options) {
    const escapedDomain = options.baseDomain.replace(/\./g, "\\.")
    const allowedDomainRegex = new RegExp(
      `^https?:\\/\\/([^\\/]+\\.)?${escapedDomain}$`,
      "i"
    )

    return CORS({
      credentials: true,
      origin: (origin: string) => {
        return allowedDomainRegex.test(origin) ? origin : undefined
      }
    })
  }

  return CORS({
    credentials: true,
    origin: options
  })
}
