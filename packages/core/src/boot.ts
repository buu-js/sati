import { Hono } from "hono"
import { createLogger } from "./logger"
import { GracefulShutdown } from "./shutdown"
import { type Env as HonoEnv } from "hono"
import { Scheduler } from "./scheduler"

export interface Server {
  close: (callback?: (err?: Error) => void) => void
}
export type ServeFunction<Env extends HonoEnv> = (
  option: {
    fetch: Hono<Env>["fetch"]
    port: number
    hostname: string
  },
  onListen: (info: { port: number; address: string }) => void
) => Server

export interface BootFactoryConfig {
  logger: ReturnType<typeof createLogger>
  gracefulShutdown: GracefulShutdown
  serve: ServeFunction<HonoEnv>
}

export type BootConfig = {
  name: string
  port: number
  scheduler?: [Scheduler, (scheduler: Scheduler) => void | Promise<void>]
}

export const createBoot = ({
  logger,
  serve,
  gracefulShutdown
}: BootFactoryConfig) => {
  function boot(instance: Hono<any>, config: BootConfig) {
    const server = serve(
      {
        fetch: instance.fetch,
        port: config.port,
        hostname: "0.0.0.0"
      },
      (info) => {
        logger.info(`${config.name} running on ${info.address}:${info.port}`)
        if (config.scheduler) {
          const [instance, setup] = config.scheduler
          setup(instance)
        }
      }
    )

    gracefulShutdown(async () => {
      logger.warn(`Closing ${config.name} server...`)
      await new Promise<void>((resolve, reject) => {
        server.close((error: unknown) => {
          if (error) return reject(error)
          resolve()
        })
      }).catch((error) => {
        logger.error(error)
      })
      logger.info("Server gracefully stopped.")
    })
  }
  return boot
}
