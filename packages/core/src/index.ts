import { Hono } from "hono"
import { compress } from "hono/compress"
import { cors } from "./middleware/cors"
import { errorHandler } from "./middleware/error-handler"
import { ip } from "./middleware/ip"
import { logger } from "./middleware/logger"
import { rateLimiter } from "./middleware/rate-limiter"
import { secureHeaders } from "hono/secure-headers"
import type { Env as HonoEnv, MiddlewareHandler } from "hono"

export interface MiddlewareFactory {
  compress: typeof compress
  secureHeaders: typeof secureHeaders
  cors: typeof cors
  ip: typeof ip
  logger: typeof logger
  rateLimiter: typeof rateLimiter
}

export interface CreateSatiOptions<Env extends HonoEnv = HonoEnv> {
  middlewares: (m: MiddlewareFactory) => (MiddlewareHandler<Env> | undefined)[]
}

export function createSati<Env extends HonoEnv = HonoEnv>(
  options: CreateSatiOptions<Env>
) {
  const instance = new Hono<Env>()

  const m: MiddlewareFactory = {
    compress,
    secureHeaders,
    cors,
    ip,
    logger,
    rateLimiter
  }

  const selected = options.middlewares(m)

  selected.forEach((middleware) => {
    if (middleware) instance.use(middleware)
  })

  instance.onError(errorHandler)

  return instance
}
