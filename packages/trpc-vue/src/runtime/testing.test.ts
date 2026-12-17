import { describe, expect, test } from "bun:test"

import { createGloballyHashedQueryClient } from "@rpc-vue/core/test-utils/query-client"
import { hashKey } from "@tanstack/vue-query"
import { TRPCClientError } from "@trpc/client"
import { initTRPC } from "@trpc/server"
import { reactive } from "vue"
import * as z from "zod"

import { createTestTRPCClient } from "./testing"

const t = initTRPC.create()
const router = t.router({
  blog: t.router({
    posts: t.router({
      list: t.procedure.query(() => [{ id: 1, title: "First post" }]),
      update: t.procedure
        .input(z.object({ id: z.number(), title: z.string() }))
        .mutation(({ input }) => input),
      events: t.procedure.subscription(async function* () {
        yield "event"
      }),
    }),
  }),
})

function setup() {
  return createTestTRPCClient<typeof router>()
}

describe("createTestTRPCClient()", () => {
  test("dispatches typed handlers and exposes decorated client methods", async () => {
    const { client, procedures } = setup()
    const list = procedures.blog.posts.list.handle(() => [{ id: 1, title: "First post" }])

    expect(await client.blog.posts.list.query()).toEqual([{ id: 1, title: "First post" }])
    expect(list.mock.calls).toEqual([[undefined]])
    expect(typeof client.blog.posts.list.useQuery).toBe("function")
    expect(typeof client.blog.posts.update.useMutation).toBe("function")
    expect(typeof client.blog.posts.invalidate).toBe("function")
  })

  test("keeps the recorded reactive input unchanged after the call completes", async () => {
    const { client, procedures } = setup()
    const update = procedures.blog.posts.update.handle(input => ({ ...input }))
    const fields = reactive({ id: 1, title: "Post" })

    await client.blog.posts.update.mutate(fields)
    fields.title = ""

    expect(update.mock.calls).toEqual([[{ id: 1, title: "Post" }]])
  })

  test("reports the full path of an unregistered procedure", async () => {
    const { client } = setup()

    await expect(client.blog.posts.update.mutate({ id: 1, title: "Updated" })).rejects.toThrow(
      'No test handler is registered for tRPC procedure "blog.posts.update"',
    )
  })

  test("preserves a TRPCClientError thrown by a handler", async () => {
    const { client, procedures } = setup()
    const error = new TRPCClientError("Missing post")
    procedures.blog.posts.list.handle(() => {
      throw error
    })

    await expect(client.blog.posts.list.query()).rejects.toBe(error)
  })

  test("rejects subscriptions instead of mocking them", async () => {
    const { client } = setup()

    await expect(
      new Promise((resolve, reject) => {
        client.blog.posts.events.subscribe(undefined, { onData: resolve, onError: reject })
      }),
    ).rejects.toThrow("does not mock subscriptions")
  })

  test("registers prefixed key hashing on a cache passed as an instance when created", () => {
    const queryClient = createGloballyHashedQueryClient()
    const { client } = createTestTRPCClient<typeof router>({ prefix: "blog", queryClient })
    const key = client.blog.posts.list.queryKey()

    queryClient.setQueryData(key, [])

    expect(queryClient.getQueryCache().find({ queryKey: key })?.queryHash).toBe(hashKey(key))
  })

  test("registers prefixed key hashing before a test seeds a cache passed as a function", async () => {
    const queryClient = createGloballyHashedQueryClient()
    const testClient = createTestTRPCClient<typeof router>({
      prefix: "blog",
      queryClient: () => queryClient,
    })
    const key = testClient.client.blog.posts.list.queryKey()

    testClient.queryClient.setQueryData(key, [])
    await testClient.client.blog.posts.invalidate()

    expect(queryClient.getQueryCache().find({ queryKey: key })?.queryHash).toBe(hashKey(key))
    expect(queryClient.getQueryData(key)).toEqual([])
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true)
  })
})
