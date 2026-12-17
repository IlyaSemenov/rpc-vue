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
Use `createTestORPCClient()` from `orpc-vue/testing` to replace `useOrpc()` with an isolated fake client.
`client` includes the regular composables and oRPC utilities.
Each procedure leaf in `procedures` has a `.handle()` method that registers a typed handler and returns a Vitest mock.

```ts
// test/nuxt/setup.ts
import { useOrpcQueryClient } from "#imports"
import { mockNuxtImport } from "@nuxt/test-utils/runtime"
import type { RouterClient } from "@orpc/server"
import { createTestORPCClient } from "orpc-vue/testing"
import { afterEach, vi } from "vitest"
import type { router } from "~~/server/rpc/router"

export const onUnexpectedError = vi.fn()
export const { client, procedures, reset } = createTestORPCClient<RouterClient<typeof router>>({
  queryClient: () => useOrpcQueryClient(),
  onUnexpectedError,
})

// Return the composable itself; Vitest hoists this factory before the setup file runs.
mockNuxtImport("useOrpc", () => () => client)

afterEach(() => {
  reset()
  onUnexpectedError.mockClear()
})
```

`orpc-vue/testing` does not import `nuxt/app`, so the hoisted `mockNuxtImport()` factory can load it safely.
The test client uses your app's [QueryClient](#query-cache) and its retry options, and `reset()` removes the registered handlers together with the cached responses.

Pass `interceptors` to run the same [client policy](./errors#application-wide-policy) in component tests:

```ts
import { type Client, createClientInterceptors } from "~/orpc"

export const onAuthenticationRequired = vi.fn()
export const { client, procedures, reset } = createTestORPCClient<Client>({
  queryClient: () => useOrpcQueryClient(),
  interceptors: createClientInterceptors({ onAuthenticationRequired }),
  onUnexpectedError,
})

afterEach(() => {
  reset()
  onUnexpectedError.mockClear()
  onAuthenticationRequired.mockClear()
})
```

With a [custom serializer](./custom-types#testing), pass it as `serializer`, so that the test client builds the same cache keys as your app.

Register the required handlers before mounting; `mountSuspended()` waits for awaited queries before assertions:

```ts
// test/nuxt/post-list.spec.ts
import { mountSuspended } from "@nuxt/test-utils/runtime"
import { expect, test } from "vitest"

import PostList from "~/components/post-list.vue"

import { onUnexpectedError, procedures } from "./setup"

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
expect(onUnexpectedError).toHaveBeenCalledOnce()
```

Handlers replace your server procedures, so middleware and input and output validation do not run.
To test server behavior, call your real router with `createRouterClient()`.

By default, the test client copies plain objects and arrays in each procedure input, including nested reactive ones, and the handler and its mock receive the same copy.
If a component clears a submitted form after awaiting the call, the mock still records the values it sent.
The copy follows the rules of [query input copies](./queries#input-copies): class instances keep their prototype but lose private fields, and values wrapped in `markRaw()` are passed by reference.

To copy inputs differently, pass a `copyInput` function to the test client, or `copyInput: false` to turn this copying off.
`.useQuery()` still passes the handler its own copy of the input.
`.handle(handler, { copyInput })` replaces the client's choice for one procedure.

The second handler argument provides typed error constructors derived from that procedure's `.errors()` map:

```ts
procedures.blog.posts.update.handle((input, { errors }) => {
  if (input.title === "taken") {
    throw errors.CONFLICT({
      message: "Already exists",
      data: { field: "title" },
    })
  }
  return { id: 1, ...input }
})
```

These constructors know only the error types, not the messages declared in `.errors()`.
Without `message`, they use oRPC's generic message for the code, such as `"Forbidden"` for `FORBIDDEN`.
To test that a component displays the server's message, pass your own message and assert on it.

### Query cache

The test client reads and writes your app's QueryClient, so components get the same cache, [defaults and hook](./query-client) as in the app; for example, a component mounted again within `staleTime` reuses the cached response.
The client calls the `queryClient` function when it first needs the cache, because the Nuxt app starts after the setup file runs.
To seed or inspect the cache in a test, call `useOrpcQueryClient()`.

Your app's retry options apply in tests as well.
When the module creates the QueryClient, turn retries off in the test environment, so that a failing procedure fails the test instead of timing out:

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  $test: {
    orpc: {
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
import { createORPCVueQuery } from "orpc-vue"
import { effectScope } from "vue"

const queryClient = new QueryClient()
const orpc = createORPCVueQuery(client, { queryClient })
const scope = effectScope()

try {
  const { data } = await scope.run(() => {
    return orpc.blog.posts.get.useQuery({ id: 1 })
  })!

  console.log(data.value)
} finally {
  scope.stop()
  queryClient.clear()
}
```
