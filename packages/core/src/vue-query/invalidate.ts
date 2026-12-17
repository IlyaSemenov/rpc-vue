import type { QueryClient, QueryKey } from "@tanstack/vue-query"

/** The queries that an invalidation targets. */
interface InvalidateFilters {
  queryKey: QueryKey
  /** Match only the exact key instead of every key it prefixes. */
  exact?: boolean
}

/**
 * Mark matching queries as stale and refetch the active ones, like `QueryClient.invalidateQueries()`,
 * and reapply invalidation after a successful response to a request that was already in progress.
 * For an active query still loading its first result, any refetch starts after the initial request succeeds.
 * An inactive query is marked as stale again after its request in progress succeeds.
 *
 * @param queryClient - The cache that owns the queries.
 * @param filters - The key to match.
 * @returns A promise that settles like TanStack's and also waits for the refetches of active
 * queries that were loading their first result.
 */
export async function invalidateQueries(
  queryClient: QueryClient,
  filters: InvalidateFilters,
): Promise<void> {
  // TanStack replaces a running fetch only for an active query with data; otherwise the running
  // fetch, which may have read the server before the change, settles as a fresh result.
  // Cancelling it instead would reject the promise that suspense() and SSR prefetching wait for.
  // A paused fetch calls the server again when it resumes, so only a fetching one is outdated.
  const awaited: Promise<void>[] = []
  for (const query of queryClient.getQueryCache().findAll(filters)) {
    const { promise } = query
    const active = query.isActive()
    if (query.state.fetchStatus !== "fetching" || !promise || query.isStatic()) continue
    if (active && query.state.data !== undefined) continue
    const settled = promise.then(
      () => {
        // The retryer can resolve even when storing the response fails.
        // Preserve the resulting error state, which already marks the query as stale.
        if (query.state.status !== "success") return
        // Refetch a query that is active by now.
        // Invalidations waiting for this fetch share the next refetch.
        return queryClient.invalidateQueries(
          { predicate: candidate => candidate === query },
          { cancelRefetch: false },
        )
      },
      // A failed request already leaves the query stale; a cancellation must not be undone.
      () => {},
    )
    // The returned promise covers active queries only, like TanStack's.
    if (active) awaited.push(settled)
  }
  await Promise.all([queryClient.invalidateQueries(filters), ...awaited])
}
