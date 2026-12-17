import { invalidateQueries } from "@rpc-vue/core/vue-query/invalidate"
import { useReactiveMutation } from "@rpc-vue/core/vue-query/mutation"
import { useReactiveQuery } from "@rpc-vue/core/vue-query/query"
import { type CapturedQueryClient, captureQueryClient } from "@rpc-vue/core/vue-query/query-client"
import type { QueryClientSource } from "@rpc-vue/core/vue-query/types"
import { hashKey } from "@tanstack/vue-query"
import { getUntypedClient, type TRPCClient } from "@trpc/client"
import type { AnyTRPCRouter } from "@trpc/server"

import type { TRPCVueQueryClient, TRPCVueQueryOptions } from "../types"

import { decorateClient } from "./decorate"
import { createProcedureUtils } from "./utils"

/**
 * Add reactive query and mutation composables and TanStack Query utilities to a tRPC client.
 * The native client methods keep their behavior, and the server router is never loaded at runtime.
 * Creating the wrapper does not start requests or require a Vue effect scope;
 * calling its composables does require an active scope.
 *
 * @param client - The application-owned tRPC client whose router types are preserved.
 * @param options - Cache key prefix and an optional QueryClient for standalone usage.
 */
export function createTRPCVueQuery<TRouter extends AnyTRPCRouter>(
  client: TRPCClient<TRouter>,
  options: TRPCVueQueryOptions = {},
): TRPCVueQueryClient<TRouter> {
  return decorateTRPCClient(client, options, options.queryClient).client
}

/**
 * Implement {@link createTRPCVueQuery} with a cache that may be resolved on first use, which the
 * testing entrypoint needs for a cache installed after the test client is created.
 *
 * @param queryClient - The cache, a function called once on first use to return it, or undefined
 *   for Vue injection.
 * @returns The decorated client and its cache accessor, which registers the client's key hashing
 *   on the cache it resolves.
 */
export function decorateTRPCClient<TRouter extends AnyTRPCRouter>(
  client: TRPCClient<TRouter>,
  options: Omit<TRPCVueQueryOptions, "queryClient">,
  queryClient: QueryClientSource | undefined,
): { client: TRPCVueQueryClient<TRouter>; getQueryClient: CapturedQueryClient } {
  const raw = getUntypedClient(client)
  // tRPC omits an empty prefix from keys; unprefixed keys keep the cache's global hashing.
  const getQueryClient = captureQueryClient(
    queryClient,
    options.prefix ? [[options.prefix]] : undefined,
    hashKey,
  )

  /** Bind protocol utilities and Vue composables without invoking hooks during traversal. */
  function createMethods(path: string[]) {
    const name = path.join(".")
    const utils = createProcedureUtils(raw, path, options.prefix)
    return {
      ...utils,
      useQuery: (input: unknown, settings: unknown) =>
        useReactiveQuery(input, settings, {
          buildOptions: utils.queryOptions,
          queryClient: getQueryClient(),
        }),
      useMutation: (settings: unknown) =>
        useReactiveMutation(utils.mutationOptions, settings, getQueryClient()),
      invalidate: () => invalidateQueries(getQueryClient(), { queryKey: utils.pathKey() }),
      query: raw.query.bind(raw, name),
      mutate: raw.mutation.bind(raw, name),
      subscribe: raw.subscription.bind(raw, name),
    }
  }

  return {
    client: decorateClient(client, createMethods) as TRPCVueQueryClient<TRouter>,
    getQueryClient,
  }
}
