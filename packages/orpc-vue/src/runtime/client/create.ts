import type { AnyNestedClient } from "@orpc/client"
import { createTanstackQueryUtils } from "@orpc/tanstack-query"
import { invalidateQueries } from "@rpc-vue/core/vue-query/invalidate"
import { useReactiveMutation } from "@rpc-vue/core/vue-query/mutation"
import { useReactiveQuery } from "@rpc-vue/core/vue-query/query"
import { type CapturedQueryClient, captureQueryClient } from "@rpc-vue/core/vue-query/query-client"
import type { QueryClientSource } from "@rpc-vue/core/vue-query/types"
import { hashKey, type QueryKey } from "@tanstack/vue-query"

import type { ORPCUnexpectedErrorContext, ORPCVueQueryClient, ORPCVueQueryOptions } from "../types"

import { decorateClient } from "./decorate"
import { catchDefinedErrors, isDefinedORPCError, toDefinedErrorResult } from "./error"
import { createUnexpectedErrorReporter } from "./unexpected-error"
import { createProcedureOptions } from "./utils"

/**
 * Add reactive query and mutation composables while preserving oRPC's TanStack utilities.
 * Accepts either an HTTP client or a server client bound to the current request context.
 * Creating the wrapper does not start requests or require a Vue effect scope;
 * calling its composables does require an active scope.
 *
 * @param client - The application-owned oRPC client whose router types are preserved.
 * @param options - Cache ownership, key prefix, serializer and unexpected browser error reporting.
 */
export function createORPCVueQuery<TClient extends AnyNestedClient>(
  client: TClient,
  options: ORPCVueQueryOptions = {},
): ORPCVueQueryClient<TClient> {
  return decorateORPCClient(client, options, options.queryClient).client
}

/**
 * Implement {@link createORPCVueQuery} with a cache that may be resolved on first use, which the
 * testing entrypoint needs for a cache installed after the test client is created.
 *
 * @param queryClient - The cache, a function called once on first use to return it, or undefined
 *   for Vue injection.
 * @returns The decorated client and its cache accessor, which registers the client's key hashing
 *   on the cache it resolves.
 */
export function decorateORPCClient<TClient extends AnyNestedClient>(
  client: TClient,
  options: Omit<ORPCVueQueryOptions, "queryClient">,
  queryClient: QueryClientSource | undefined,
): { client: ORPCVueQueryClient<TClient>; getQueryClient: CapturedQueryClient } {
  const utils = createTanstackQueryUtils(client, {
    prefix: options.prefix,
    serializer: options.serializer,
  })
  const reporter =
    options.onUnexpectedError && createUnexpectedErrorReporter(options.onUnexpectedError)
  // oRPC namespaces keys even for an empty prefix; unprefixed keys keep the cache's global hashing.
  // oRPC serializes typed input values, including custom serializer types, into JSON keys,
  // so TanStack's JSON hashing distinguishes them.
  const getQueryClient = captureQueryClient(
    queryClient,
    options.prefix === undefined ? undefined : utils.key(),
    hashKey,
  )

  /** Resolve the app cache and install reporting before the first observer starts fetching. */
  function observedQueryClient() {
    const cache = getQueryClient()
    reporter?.observe(cache)
    return cache
  }

  /** Bind composables to one utility node without invoking Vue hooks during traversal. */
  function createMethods(target: object, path: readonly string[]) {
    const procedure = target as {
      call: (input: unknown, options: unknown) => Promise<unknown>
      key: () => QueryKey
    }
    const { queryOptions, mutationOptions } = createProcedureOptions(target)
    /** Call the procedure, apply `handle` to its promise and report what still rejects. */
    async function call(
      input: unknown,
      callOptions: unknown,
      source: Extract<ORPCUnexpectedErrorContext["source"], "call" | "callCatching" | "callResult">,
      handle: (promise: Promise<unknown>) => Promise<unknown> = promise => promise,
    ) {
      try {
        return await handle(procedure.call(input, callOptions))
      } catch (error) {
        reporter?.report(
          error,
          { source, path, input },
          (callOptions as { signal?: AbortSignal } | undefined)?.signal,
        )
        throw error
      }
    }
    return {
      call: (input: unknown, callOptions: unknown) => call(input, callOptions, "call"),
      useQuery: (input: unknown, settings: unknown) =>
        useReactiveQuery(input, settings, {
          buildOptions: (input, settings) => {
            const built = queryOptions(input, settings)
            reporter?.trackQuery(built, path, input)
            return built
          },
          queryClient: observedQueryClient(),
          shouldRetryError: error => !isDefinedORPCError(error),
        }),
      useMutation: (settings: unknown) =>
        useReactiveMutation(
          settings => {
            const built = mutationOptions(settings)
            reporter?.trackMutation(built, path)
            return built
          },
          settings,
          observedQueryClient(),
        ),
      callCatching: (input: unknown, handlers: Record<string, unknown>, callOptions: unknown) =>
        call(input, callOptions, "callCatching", promise => catchDefinedErrors(promise, handlers)),
      callResult: (input: unknown, codes: readonly string[], callOptions: unknown) =>
        call(input, callOptions, "callResult", promise => toDefinedErrorResult(promise, codes)),
      invalidate: () => invalidateQueries(getQueryClient(), { queryKey: procedure.key() }),
    }
  }

  return {
    client: decorateClient(utils, createMethods) as ORPCVueQueryClient<TClient>,
    getQueryClient,
  }
}
