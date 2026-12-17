# Testing

## Component tests

Configure the Nuxt test environment and load a shared setup file:

```ts
// vitest.config.ts
import { defineVitestConfig } from "@nuxt/test-utils/config"

export default defineVitestConfig({
  test: {
    setupFiles: ["test/nuxt/setup.ts"],
  },
})
```

That configuration runs every test under `test/nuxt/` or `tests/nuxt/`, and every test named `*.nuxt.test.ts` or `*.nuxt.spec.ts`, against your application.
Use `createTestTRPCClient()` from `trpc-vue/testing` to replace `useTrpc()` with an isolated fake client.
`client` includes the regular composables, tRPC utilities and native methods.
Each query and mutation leaf in `procedures` has a `.handle()` method that registers a typed handler and returns a Vitest mock.

```ts
// test/nuxt/setup.ts
import { useTrpcQueryClient } from "#imports"
import { mockNuxtImport } from "@nuxt/test-utils/runtime"
import { createTestTRPCClient } from "trpc-vue/testing"
import { afterEach } from "vitest"
import type { AppRouter } from "~~/server/trpc/router"

export const { client, procedures, reset } = createTestTRPCClient<AppRouter>({
  queryClient: () => useTrpcQueryClient(),
})

// Return the composable itself; Vitest hoists this factory before the setup file runs.
mockNuxtImport("useTrpc", () => () => client)

afterEach(reset)
```

`trpc-vue/testing` does not import `nuxt/app`, so the hoisted `mockNuxtImport()` factory can load it safely.
The test client uses your app's [QueryClient](#query-cache) and its retry options, and `reset()` removes the registered handlers together with the cached responses.

Register the required handlers before mounting; `mountSuspended()` waits for awaited queries before assertions:

```ts
// test/nuxt/post-list.spec.ts
import { mountSuspended } from "@nuxt/test-utils/runtime"
import { expect, test } from "vitest"

import PostList from "~/components/post-list.vue"

import { procedures } from "./setup"

test("renders the posts", async () => {
  const list = procedures.blog.posts.list.handle(() => [{ id: 1, title: "First post" }])
  const component = await mountSuspended(PostList)

  expect(component.text()).toContain("First post")
  expect(list).toHaveBeenCalledOnce()
})
```

When an awaited query fails during setup, `mountSuspended()` rejects with that error unless the component sets `rejectOnError: false` or catches it itself:

```ts
procedures.blog.posts.list.handle(() => {
  throw new Error("Failed query")
})

await expect(mountSuspended(PostList)).rejects.toThrow("Failed query")
```

Handlers replace your server procedures, so middleware, transformers and your `errorFormatter` do not run, and subscriptions are not mocked.
Return what your client receives: without a transformer, for example, a `Date` output arrives as a string.
To test formatted error data, throw a `TRPCClientError` that carries it; to test server behavior, use your real router with `unstable_localLink`.

By default, the test client copies plain objects and arrays in each procedure input, including nested reactive ones, and the handler and its mock receive the same copy.
If a component clears a submitted form after awaiting the call, the mock still records the values it sent.
The copy follows the rules of [query input copies](./queries#input-copies): class instances keep their prototype but lose private fields, and values wrapped in `markRaw()` are passed by reference.

To copy inputs differently, pass a `copyInput` function to the test client, or `copyInput: false` to turn this copying off.
`.useQuery()` still passes the handler its own copy of the input.
`.handle(handler, { copyInput })` replaces the client's choice for one procedure.

### Query cache

The test client reads and writes your app's QueryClient, so components get the same cache, [defaults and hook](./query-client) as in the app; for example, a component mounted again within `staleTime` reuses the cached response.
The client calls the `queryClient` function when it first needs the cache, because the Nuxt app starts after the setup file runs.
To seed or inspect the cache in a test, call `useTrpcQueryClient()`.

Your app's retry options apply in tests as well.
When the module creates the QueryClient, turn retries off in the test environment, so that a failing procedure fails the test instead of timing out:

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  $test: {
    trpc: {
      queryClient: {
        defaultOptions: { queries: { retry: false } },
      },
    },
  },
})
```

With `queryClient: false`, turn retries off where your app creates its QueryClient instead.

Without `queryClient`, the test client creates its own QueryClient with Vue Query's defaults, except that query retries are off by default; reach it as `queryClient`.
You can also pass a QueryClient instance.

## Outside Vue components

You can call `.useQuery()` and `.useMutation()` outside a component, for example in a script or in a test that never mounts one.
Create them inside `scope.run()` so Vue can track their reactive subscriptions, then call `scope.stop()` when you are done.
When Vue injection is unavailable, pass a QueryClient explicitly:

```ts
import { QueryClient } from "@tanstack/vue-query"
import { createTRPCVueQuery } from "trpc-vue"
import { effectScope } from "vue"

const queryClient = new QueryClient()
const trpc = createTRPCVueQuery(client, { queryClient })
const scope = effectScope()

try {
  const { data } = await scope.run(() => {
    return trpc.blog.posts.get.useQuery({ id: 1 })
  })!

  console.log(data.value)
} finally {
  scope.stop()
  queryClient.clear()
}
```
