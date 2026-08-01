import { describe, it, expect, vi, beforeEach } from "vitest"
import { Hono } from "hono"
import { createBoot, BootConfig, Server } from "../src/boot"

describe("createBoot", () => {
  let mockLogger: any
  let mockGracefulShutdown: any
  let mockServe: any
  let mockServerInstance: Server
  let app: Hono

  beforeEach(() => {
    vi.clearAllMocks()

    // 1. Mock Logger
    mockLogger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn()
    }

    // 2. Mock GracefulShutdown (invokes the callback immediately for testing)
    mockGracefulShutdown = vi.fn()

    // 3. Mock Server Instance returned by serve
    mockServerInstance = {
      close: vi.fn((callback) => {
        if (callback) callback()
      })
    }

    // 4. Mock the serve function
    mockServe = vi.fn((options, onListen) => {
      // Simulate the underlying framework calling the onListen callback
      onListen({ port: options.port, address: "0.0.0.0" })
      return mockServerInstance
    })

    app = new Hono()
  })

  it("should start the server with the correct configurations", () => {
    const boot = createBoot({
      logger: mockLogger,
      serve: mockServe,
      gracefulShutdown: mockGracefulShutdown
    })

    const config: BootConfig = {
      name: "TestApp",
      port: 3000
    }

    boot(app, config)

    // Verify serve was called with the right arguments
    expect(mockServe).toHaveBeenCalledWith(
      {
        fetch: app.fetch,
        port: 3000,
        hostname: "0.0.0.0"
      },
      expect.any(Function)
    )

    expect(mockLogger.info).toHaveBeenCalledWith("TestApp running on 0.0.0.0:3000")
  })

  it("should call the scheduler callback after server starts", () => {
    const boot = createBoot({
      logger: mockLogger,
      serve: mockServe,
      gracefulShutdown: mockGracefulShutdown
    })

    const schedulerCallback = vi.fn()
    const mockSchedulerInstance = { register: vi.fn(), trigger: vi.fn(), stop: vi.fn() } as any
    const config: BootConfig = {
      name: "TestApp",
      port: 4000,
      scheduler: [mockSchedulerInstance, schedulerCallback]
    }
    boot(app, config)

    expect(schedulerCallback).toHaveBeenCalledTimes(1)
    expect(schedulerCallback).toHaveBeenCalledWith(mockSchedulerInstance)
  })

  it("should not call scheduler if scheduler callback is not provided", () => {
    const boot = createBoot({
      logger: mockLogger,
      serve: mockServe,
      gracefulShutdown: mockGracefulShutdown
    })

    const config: BootConfig = {
      name: "TestApp",
      port: 4000
      // no scheduler property
    }

    boot(app, config)

    // Just verify the server started without errors
    expect(mockLogger.info).toHaveBeenCalledWith("TestApp running on 0.0.0.0:4000")
  })

  it("should handle graceful shutdown completely and log outcomes", async () => {
    // Override gracefulShutdown mock to immediately trigger the shutdown sequence hook
    let registeredShutdownHook: Array<() => Promise<void>> = []
    mockGracefulShutdown.mockImplementation((fn: () => Promise<void>) => {
      registeredShutdownHook.push(fn)
    })

    const boot = createBoot({
      logger: mockLogger,
      serve: mockServe,
      gracefulShutdown: mockGracefulShutdown
    })

    boot(app, { name: "ShutdownApp", port: 5000 })

    // Verify hook was registered
    expect(mockGracefulShutdown).toHaveBeenCalled()

    // Manually execute the registered shutdown callback
    await registeredShutdownHook[0]()

    // Assert shutdown workflow actions
    expect(mockLogger.warn).toHaveBeenCalledWith("Closing ShutdownApp server...")
    expect(mockServerInstance.close).toHaveBeenCalled()
    expect(mockLogger.info).toHaveBeenCalledWith("Server gracefully stopped.")
  })

  it("should catch and log errors if server.close fails during shutdown", async () => {
    let registeredShutdownHook: Array<() => Promise<void>> = []
    mockGracefulShutdown.mockImplementation((fn: () => Promise<void>) => {
      registeredShutdownHook.push(fn)
    })

    // Simulate an error during server closure
    const expectedError = new Error("Failed to close sockets")
    mockServerInstance.close = vi.fn((callback) => {
      if (callback) callback(expectedError)
    })

    const boot = createBoot({
      logger: mockLogger,
      serve: mockServe,
      gracefulShutdown: mockGracefulShutdown
    })

    boot(app, { name: "ErrorApp", port: 6000 })

    // Fire the shutdown hook
    await registeredShutdownHook[0]()

    // Verify error was logged gracefully without crashing the process
    expect(mockLogger.error).toHaveBeenCalledWith(expectedError)
    expect(mockLogger.info).toHaveBeenCalledWith("Server gracefully stopped.")
  })
})
