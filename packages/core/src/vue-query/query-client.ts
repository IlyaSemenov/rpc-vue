import {
  type QueryClient,
  type QueryKey,
  type QueryKeyHashFunction,
  useQueryClient,
  VUE_QUERY_CLIENT,
} from "@tanstack/vue-query"
import { type App, hasInjectionContext, inject } from "vue"

import { registerQueryKeyHash } from "./query-hash"
import type { QueryClientSource } from "./types"

/**
 * Find the QueryClient installed by Vue Query, with or without an active injection context.
 * An application is read directly, so a component providing its own cache cannot shadow the one
 * a plugin captured for the whole application.
 * Without an application, the active injection context is the only source.
 *
 * @param app - The application to read, whatever context the call happens in.
 * @returns The installed QueryClient, or undefined when Vue Query is unavailable.
 */
export function resolveQueryClient(app?: App): QueryClient | undefined {
  if (app) return app.runWithContext(injectQueryClient)
  return hasInjectionContext() ? injectQueryClient() : undefined
}

function injectQueryClient() {
  return inject<QueryClient | undefined>(VUE_QUERY_CLIENT, undefined)
}

/** A getter for a client's captured QueryClient. */
export type CapturedQueryClient = (() => QueryClient) & {
  /** Return the QueryClient if it is already captured, without capturing it. */
  peek(): QueryClient | undefined
}

/**
 * Capture the QueryClient that a decorated client's composables and invalidation share.
 * An explicit cache is captured at once.
 * A function is called on the first use of the cache, because it may read an application that does
 * not exist yet.
 * Without a source, the cache comes from Vue injection: at once when injection is available,
 * because mutation callbacks and event handlers run outside setup, and otherwise on first use.
 * Registers the namespace's hashing on whichever cache is captured.
 *
 * @param source - An explicit cache, or a function called once to return it; either takes
 *   precedence over Vue injection.
 * @param namespace - The client's key prefix, or undefined to keep the cache's hashing defaults.
 * @param queryKeyHashFn - Hashing for query keys inside the namespace.
 * @returns A getter that returns the same QueryClient on every call.
 */
export function captureQueryClient(
  source: QueryClientSource | undefined,
  namespace: QueryKey | undefined,
  queryKeyHashFn: QueryKeyHashFunction<QueryKey>,
): CapturedQueryClient {
  let captured = typeof source === "function" ? undefined : (source ?? resolveQueryClient())
  if (captured) registerHash(captured)

  function registerHash(cache: QueryClient) {
    if (namespace) registerQueryKeyHash(cache, namespace, queryKeyHashFn)
  }

  function getQueryClient() {
    if (!captured) {
      captured = typeof source === "function" ? source() : useQueryClient()
      registerHash(captured)
    }
    return captured
  }

  return Object.assign(getQueryClient, { peek: () => captured })
}
