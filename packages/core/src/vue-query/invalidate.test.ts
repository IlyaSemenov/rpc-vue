import { afterEach, expect, test } from "bun:test"

import { QueryClient, QueryObserver } from "@tanstack/vue-query"

import { invalidateQueries } from "./invalidate"

const clients: QueryClient[] = []
const cleanups: (() => void)[] = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  for (const client of clients.splice(0)) client.clear()
})

/**
 * Create a cache and a counter query whose fetches read the server version when they start
 * and respond only when told to.
 */
function setup() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  clients.push(queryClient)
  const server = { version: 1 }
  const responses: { resolve: () => void; reject: () => void }[] = []
  const queryKey = ["counter"]
  const queryFn = () => {
    const version = server.version
    return new Promise<number>((resolve, reject) =>
      responses.push({
        resolve: () => resolve(version),
        reject: () => reject(new Error("Failed")),
      }),
    )
  }
  return {
    queryClient,
    server,
    queryKey,
    queryFn,
    /** Wait for queued callbacks, then return the number of fetches started so far. */
    async fetches() {
      await new Promise(resolve => setTimeout(resolve))
      return responses.length
    },
    /** Settle the fetch with this index, counting from 0. */
    respond(index: number, outcome: "resolve" | "reject" = "resolve") {
      responses[index]![outcome]()
    },
    observe(staleTime?: "static") {
      const observer = new QueryObserver(queryClient, { queryKey, queryFn, staleTime })
      cleanups.push(observer.subscribe(() => {}))
      return observer
    },
  }
}

test("an active query refetches after its initial response", async () => {
  const { queryClient, server, queryKey, queryFn, fetches, respond, observe } = setup()
  observe()
  const initial = queryClient.fetchQuery({ queryKey, queryFn })
  server.version = 2
  let invalidated = false
  const invalidation = invalidateQueries(queryClient, { queryKey }).then(() => {
    invalidated = true
  })
  respond(0)
  // Waiters of the initial fetch receive its result.
  expect(await initial).toBe(1)
  expect(await fetches()).toBe(2)
  expect(invalidated).toBe(false)
  respond(1)
  await invalidation
  expect(queryClient.getQueryState(queryKey)).toMatchObject({ data: 2, isInvalidated: false })
})

test("invalidations during the same initial fetch share one refetch", async () => {
  const { queryClient, queryKey, fetches, respond, observe } = setup()
  observe()
  const invalidations = [1, 2, 3].map(() => invalidateQueries(queryClient, { queryKey }))
  respond(0)
  expect(await fetches()).toBe(2)
  respond(1)
  await Promise.all(invalidations)
  expect(await fetches()).toBe(2)
})

test("an active query with data replaces its running fetch", async () => {
  const { queryClient, server, queryKey, fetches, respond, observe } = setup()
  const observer = observe()
  respond(0)
  await observer.refetch({ cancelRefetch: false })
  void observer.refetch()
  server.version = 2
  const invalidation = invalidateQueries(queryClient, { queryKey })
  expect(await fetches()).toBe(3)
  respond(2)
  await invalidation
  expect(queryClient.getQueryData(queryKey)).toBe(2)
})

test("a failed initial fetch keeps its error without a refetch", async () => {
  const { queryClient, queryKey, fetches, respond, observe } = setup()
  observe()
  const invalidation = invalidateQueries(queryClient, { queryKey })
  respond(0, "reject")
  await invalidation
  expect(await fetches()).toBe(1)
  expect(queryClient.getQueryState(queryKey)).toMatchObject({
    status: "error",
    isInvalidated: true,
  })
})

test("a cache write failure preserves the initial error without a refetch", async () => {
  const { queryClient, queryKey, fetches, respond, observe } = setup()
  const error = new Error("Not stored")
  queryClient.setQueryDefaults(queryKey, {
    structuralSharing() {
      throw error
    },
  })
  observe()
  const invalidation = invalidateQueries(queryClient, { queryKey })
  respond(0)
  await invalidation
  expect(await fetches()).toBe(1)
  expect(queryClient.getQueryState(queryKey)?.error).toBe(error)
})

test("a cancelled initial fetch is not refetched", async () => {
  const { queryClient, queryKey, fetches, observe } = setup()
  observe()
  const invalidation = invalidateQueries(queryClient, { queryKey })
  // TanStack's refetch joins the initial fetch a microtask later; cancelling earlier would restart it.
  await Promise.resolve()
  await queryClient.cancelQueries({ queryKey })
  await invalidation
  expect(await fetches()).toBe(1)
})

test("a static query's initial fetch is not awaited", async () => {
  const { queryClient, queryKey, fetches, observe } = setup()
  observe("static")
  await invalidateQueries(queryClient, { queryKey })
  expect(await fetches()).toBe(1)
})

test.each([
  ["without data", undefined],
  ["with data", 0],
])("an inactive query %s stays invalidated after the response", async (_, cached) => {
  const { queryClient, server, queryKey, queryFn, fetches, respond } = setup()
  if (cached !== undefined) queryClient.setQueryData(queryKey, cached)
  const prefetch = queryClient.prefetchQuery({ queryKey, queryFn, staleTime: 0 })
  server.version = 2
  // Resolves without waiting for an inactive query.
  await invalidateQueries(queryClient, { queryKey })
  respond(0)
  await prefetch
  expect(await fetches()).toBe(1)
  expect(queryClient.getQueryState(queryKey)).toMatchObject({ data: 1, isInvalidated: true })
})

test("a query that becomes active before the response refetches after it", async () => {
  const { queryClient, server, queryKey, queryFn, fetches, respond, observe } = setup()
  void queryClient.prefetchQuery({ queryKey, queryFn })
  server.version = 2
  await invalidateQueries(queryClient, { queryKey })
  observe()
  respond(0)
  expect(await fetches()).toBe(2)
  respond(1)
  await fetches()
  expect(queryClient.getQueryData(queryKey)).toBe(2)
})
