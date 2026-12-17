import { QueryClient } from "@tanstack/vue-query"
import { type Mock, vi } from "vitest"

import { cloneQueryInput } from "../vue-query/input"
import type { CapturedQueryClient } from "../vue-query/query-client"
import type { QueryClientSource } from "../vue-query/types"

type Handler = (input: unknown, options: unknown) => unknown

/** Options for a test client that are independent of its protocol. */
export interface TestClientOptions {
  /**
   * A cache to use instead of an owned one with query retries off by default, or a function that
   * returns it.
   * The client calls the function once, when it first needs the cache, so it can read a cache that
   * an application installs after the test client is created.
   */
  queryClient?: QueryClientSource
  /**
   * Copy each procedure input before the handler and its mock receive it, replacing the default
   * copy; `false` turns copying off.
   */
  copyInput?: ((input: unknown) => unknown) | false
}

/** Options for one handler registration, typed by the procedure input. */
export interface TestHandleOptions<TInput> {
  /** Replace the test client's `copyInput` for this procedure; `false` disables the test client's copying. */
  copyInput?: ((input: TInput) => TInput) | false
}

/** Options for {@link createTestRegistry}. */
export interface TestRegistryOptions extends Pick<TestClientOptions, "copyInput"> {
  /** Build the second handler argument for each registration. */
  createHandlerOptions?: () => unknown
}

/** The isolated client, procedure registry and cleanup function created for a test suite. */
export interface TestClient<TClient, TProcedures> {
  /** The decorated client to provide to a component or return from a mocked client composable. */
  client: TClient
  /** Register typed implementations and receive Vitest mocks for call assertions. */
  procedures: TProcedures
  /**
   * The cache the client reads and writes, to seed or inspect from a test.
   * Reading it resolves a `queryClient` function passed to the test client.
   */
  readonly queryClient: QueryClient
  /**
   * Remove every registered procedure implementation and clear the query cache.
   * A cache from a `queryClient` function is cleared only once the client has used it.
   */
  reset: () => void
}

/** Create the cache a test client owns without a `queryClient` option. */
export function createTestQueryClient() {
  return new QueryClient({
    // Retries turn a failing procedure into a test timeout instead of a reported failure.
    defaultOptions: { queries: { retry: false } },
  })
}

/**
 * Create the handler registry behind an adapter's test client.
 * `procedures` is a router-shaped tree built lazily from property access, because the client has
 * no router at runtime; calling `.handle(handler)` on a path registers that procedure's handler.
 *
 * @param protocol - Names the protocol in error messages, such as oRPC or tRPC.
 */
export function createTestRegistry(
  protocol: string,
  {
    // Applications pass reactive state at any depth, and handlers and mock call assertions need its
    // values as the call delivered them.
    copyInput = cloneQueryInput,
    createHandlerOptions = () => undefined,
  }: TestRegistryOptions = {},
) {
  const handlers = new Map<
    string,
    { mock: Mock<(input: unknown) => unknown>; copyInput: TestHandleOptions<unknown>["copyInput"] }
  >()

  function node(path: string[]): unknown {
    const children = new Map<string, unknown>()
    return new Proxy(
      (handler: Handler, handleOptions?: TestHandleOptions<unknown>) => {
        if (path.at(-1) !== "handle" || typeof handler !== "function") {
          throw new TypeError(
            `Register a ${protocol} test handler with procedure.handle(function).`,
          )
        }
        const options = createHandlerOptions()
        // Keep the public mock's call tuples limited to procedure input while the handler gets options.
        const mock = vi.fn((input: unknown) => handler(input, options))
        handlers.set(path.slice(0, -1).join("."), {
          mock,
          copyInput: handleOptions?.copyInput ?? copyInput,
        })
        return mock
      },
      {
        get(target, property, receiver) {
          // Promise resolution and reflection must not create synthetic router paths.
          if (typeof property !== "string" || property === "then") {
            return Reflect.get(target, property, receiver)
          }
          if (!children.has(property)) children.set(property, node([...path, property]))
          return children.get(property)
        },
      },
    )
  }

  return {
    procedures: node([]),
    /** Run the handler registered for a dot-separated procedure path. */
    call(path: string, input: unknown) {
      const handler = handlers.get(path)
      if (!handler) {
        throw new Error(`No test handler is registered for ${protocol} procedure "${path}"`)
      }
      // Copy before invoking the mock so its call history records the handler's input.
      return handler.mock(handler.copyInput ? handler.copyInput(input) : input)
    },
    /** Remove every registered handler. */
    clear() {
      handlers.clear()
    },
  }
}

/** The handler registry behind an adapter's test client. */
type TestRegistry = ReturnType<typeof createTestRegistry>

/**
 * Combine a decorated client, its handler registry and its cache into a test client.
 *
 * @param getQueryClient - The decorated client's own cache accessor, so a test that reaches the
 *   cache first still finds the client's key hashing registered on it.
 */
export function createTestClient<TClient, TProcedures>(
  client: TClient,
  registry: TestRegistry,
  getQueryClient: CapturedQueryClient,
): TestClient<TClient, TProcedures> {
  return {
    client,
    procedures: registry.procedures as TProcedures,
    get queryClient() {
      return getQueryClient()
    },
    reset() {
      registry.clear()
      // Tests outside the Nuxt environment can share the setup file, so an application's cache that
      // the client has not used yet is left alone rather than resolved without an application.
      getQueryClient.peek()?.clear()
    },
  }
}
