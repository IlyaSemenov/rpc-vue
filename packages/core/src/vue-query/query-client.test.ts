import { expect, test } from "bun:test"

import { hashKey, QueryClient, VUE_QUERY_CLIENT, VueQueryPlugin } from "@tanstack/vue-query"
import { renderToString } from "@vue/server-renderer"
import { createSSRApp, defineComponent, h, provide } from "vue"

import { captureQueryClient, resolveQueryClient } from "./query-client"

test("resolves an application's QueryClient outside any injection context", () => {
  const queryClient = new QueryClient()
  const app = createSSRApp({ render: () => null })
  app.use(VueQueryPlugin, { queryClient })
  expect(resolveQueryClient()).toBeUndefined()
  expect(resolveQueryClient(app)).toBe(queryClient)
})

test("resolves nothing when Vue Query is not installed", () => {
  expect(resolveQueryClient(createSSRApp({ render: () => null }))).toBeUndefined()
})

test("reads an application over a component's own cache, and the context without one", async () => {
  const appQueryClient = new QueryClient()
  const providedQueryClient = new QueryClient()
  let fromApp: QueryClient | undefined
  let fromContext: QueryClient | undefined
  const child = defineComponent({
    setup() {
      fromApp = resolveQueryClient(app)
      fromContext = resolveQueryClient()
      return () => null
    },
  })
  const app = createSSRApp({
    setup() {
      provide(VUE_QUERY_CLIENT, providedQueryClient)
      return () => h(child)
    },
  })
  app.use(VueQueryPlugin, { queryClient: appQueryClient })
  await renderToString(app)
  expect(fromApp).toBe(appQueryClient)
  expect(fromContext).toBe(providedQueryClient)
})

test("captures an injected client for use after the plugin context has ended", () => {
  const queryClient = new QueryClient()
  const explicit = new QueryClient()
  const app = createSSRApp({ render: () => null })
  app.use(VueQueryPlugin, { queryClient })
  const injected = app.runWithContext(() => captureQueryClient(undefined, undefined, hashKey))
  const preferred = app.runWithContext(() => captureQueryClient(explicit, undefined, hashKey))
  expect(injected()).toBe(queryClient)
  expect(preferred()).toBe(explicit)
})

test("calls a cache function on first use, not while capturing", () => {
  const queryClient = new QueryClient()
  const injected = new QueryClient()
  const app = createSSRApp({ render: () => null })
  app.use(VueQueryPlugin, { queryClient: injected })
  let calls = 0
  const getQueryClient = app.runWithContext(() =>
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
  expect(getQueryClient.peek()).toBeUndefined()
  expect(getQueryClient()).toBe(queryClient)
  expect(getQueryClient.peek()).toBe(queryClient)
  expect(getQueryClient()).toBe(queryClient)
  expect(calls).toBe(1)
})
