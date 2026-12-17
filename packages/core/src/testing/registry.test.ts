import { describe, expect, test } from "bun:test"

import { hashKey, QueryClient } from "@tanstack/vue-query"
import { isProxy, reactive } from "vue"

import { captureQueryClient } from "../vue-query/query-client"

import { createTestClient, createTestQueryClient, createTestRegistry } from "./registry"

type Procedures = {
  blog: {
    posts: {
      list: {
        handle(
          handler: (input: unknown, options: unknown) => unknown,
          options?: { copyInput?: ((input: unknown) => unknown) | false },
        ): unknown
      }
    }
  }
}

type Mock = { mock: { calls: unknown[][] } }

function setup(copyInput?: ((input: unknown) => unknown) | false) {
  const registry = createTestRegistry("RPC", {
    copyInput,
    createHandlerOptions: () => ({ tag: "options" }),
  })
  return { ...registry, procedures: registry.procedures as Procedures }
}

describe("test registry", () => {
  test("dispatches by full path and passes handler options outside the mock's calls", async () => {
    const { procedures, call } = setup()
    const list = procedures.blog.posts.list.handle((input, options) => ({ input, options }))

    expect(await call("blog.posts.list", 1)).toEqual({ input: 1, options: { tag: "options" } })
    expect((list as { mock: { calls: unknown[] } }).mock.calls).toEqual([[1]])
    expect(procedures.blog.posts).toBe(procedures.blog.posts)
    expect(Reflect.get(procedures, Symbol.iterator)).toBeUndefined()
    expect(Reflect.get(procedures, "then")).toBeUndefined()
  })

  test("reports the full path of an unregistered procedure", () => {
    expect(() => setup().call("blog.posts.update", undefined)).toThrow(
      'No test handler is registered for RPC procedure "blog.posts.update"',
    )
  })

  test("requires a handler function registered through handle()", () => {
    const { procedures } = setup()
    expect(() => Reflect.apply(procedures.blog.posts.list as never, undefined, [])).toThrow(
      "procedure.handle(function)",
    )
    expect(() => procedures.blog.posts.list.handle("value" as never)).toThrow(
      "procedure.handle(function)",
    )
  })

  test("a later registration replaces the handler for the same path", async () => {
    const { procedures, call } = setup()
    const first = procedures.blog.posts.list.handle(() => "first") as { mock: { calls: [] } }
    procedures.blog.posts.list.handle(() => "replacement")

    expect(await call("blog.posts.list", undefined)).toBe("replacement")
    expect(first.mock.calls).toHaveLength(0)
  })

  describe("copyInput", () => {
    test("passes the handler and its mock one deep copy of the delivered input", async () => {
      const { procedures, call } = setup()
      let received: unknown
      const list = procedures.blog.posts.list.handle(input => (received = input)) as Mock
      const fields = reactive({ title: "Post", tags: [reactive({ name: "vue" })] })
      const input = { data: fields, items: [reactive({ id: 1 })] }

      await call("blog.posts.list", input)
      fields.title = ""
      fields.tags[0]!.name = ""
      input.items[0]!.id = 2

      expect(list).toHaveBeenCalledWith({
        data: { title: "Post", tags: [{ name: "vue" }] },
        items: [{ id: 1 }],
      })
      expect(list.mock.calls[0]?.[0]).toBe(received)
      const copy = received as typeof input
      expect([copy.data, copy.data.tags, copy.data.tags[0], copy.items[0]].some(isProxy)).toBe(
        false,
      )
    })

    test("a client's copyInput replaces the default copy", async () => {
      const { procedures, call } = setup(input => ({ copied: input }))
      const list = procedures.blog.posts.list.handle(input => input) as Mock
      const fields = reactive({ title: "Post" })

      await call("blog.posts.list", fields)

      expect(list.mock.calls[0]?.[0]).toEqual({ copied: fields })
      expect((list.mock.calls[0]?.[0] as { copied: unknown }).copied).toBe(fields)
    })

    test("a client's `copyInput: false` passes the input itself", async () => {
      const { procedures, call } = setup(false)
      const list = procedures.blog.posts.list.handle(input => input) as Mock
      const fields = reactive({ title: "Post" })

      await call("blog.posts.list", fields)

      expect(list.mock.calls[0]?.[0]).toBe(fields)
    })

    test("a registration's copyInput replaces the client's", async () => {
      const { procedures, call } = setup(input => ({ copied: input }))
      const list = procedures.blog.posts.list.handle(input => input, {
        copyInput: input => input,
      }) as Mock
      const fields = reactive({ title: "Post" })

      await call("blog.posts.list", fields)
      fields.title = ""

      expect(list).toHaveBeenCalledWith({ title: "" })
      expect(list.mock.calls[0]?.[0]).toBe(fields)
    })

    test("a registration's `copyInput: false` turns off the client's copyInput", async () => {
      const { procedures, call } = setup(input => ({ copied: input }))
      const list = procedures.blog.posts.list.handle(input => input, {
        copyInput: false,
      }) as Mock
      const fields = reactive({ title: "Post" })

      await call("blog.posts.list", fields)

      expect(list.mock.calls[0]?.[0]).toBe(fields)
    })
  })
})

test("the owned cache reports a failing procedure instead of retrying it", () => {
  expect(createTestQueryClient().getDefaultOptions().queries?.retry).toBe(false)
})

describe("createTestClient", () => {
  test("resolves the cache lazily on first access", () => {
    const queryClient = new QueryClient()
    let calls = 0
    const testClient = createTestClient(
      "client",
      createTestRegistry("RPC"),
      captureQueryClient(
        () => {
          calls++
          return queryClient
        },
        undefined,
        hashKey,
      ),
    )
    expect(calls).toBe(0)
    expect(testClient.queryClient).toBe(queryClient)
    expect(calls).toBe(1)
  })

  test("reset clears registrations and the cache without touching another registry", () => {
    const queryClient = new QueryClient()
    const own = setup()
    const other = setup()
    const testClient = createTestClient(
      "client",
      own,
      captureQueryClient(queryClient, undefined, hashKey),
    )
    own.procedures.blog.posts.list.handle(() => "own")
    other.procedures.blog.posts.list.handle(() => "other")
    queryClient.setQueryData(["cached"], "value")

    testClient.reset()

    expect(() => own.call("blog.posts.list", undefined)).toThrow("blog.posts.list")
    expect(queryClient.getQueryData(["cached"])).toBeUndefined()
    expect(other.call("blog.posts.list", undefined)).toBe("other")
  })

  test("reset removes handlers without calling a cache function the client has not used", () => {
    const queryClient = new QueryClient()
    let calls = 0
    const getQueryClient = captureQueryClient(
      () => {
        calls++
        return queryClient
      },
      undefined,
      hashKey,
    )
    const registry = setup()
    const testClient = createTestClient("client", registry, getQueryClient)
    registry.procedures.blog.posts.list.handle(() => "registered")

    testClient.reset()
    expect(() => registry.call("blog.posts.list", undefined)).toThrow("blog.posts.list")
    expect(calls).toBe(0)

    getQueryClient().setQueryData(["cached"], "value")
    testClient.reset()
    expect(queryClient.getQueryData(["cached"])).toBeUndefined()
  })
})
