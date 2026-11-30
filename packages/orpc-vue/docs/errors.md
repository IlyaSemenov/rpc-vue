# Errors

## Declared errors

Procedures declare errors with `.errors()`, and the client knows their codes and data types:

- When the caller has to branch on failure, such as a form that stops after a validation error, use `.callResult()`.
- When a declared error maps to a value with the same meaning as the output, such as `NOT_FOUND` to `null`, use `.callCatching()`.

Procedures without declared errors expose neither method nor the `catching` query option.
Pass call options such as `context` or `signal` as the third argument of either method.
Pass `undefined` as input for procedures without input.

### Branching on failure

`.callResult()` takes the declared error codes the caller handles and resolves to `{ data, error }`:

```ts
const { data: project, error } = await orpc.projects.create.callResult(fields, ["CONFLICT"])
if (error) {
  errorMessage.value = error.message
  return
}
await navigateTo(`/projects/${project.id}`)
```

- On success, `data` is the output and `error` is `undefined`.
- For a listed declared error, `error` is the error and `data` is `undefined`.
- Declared errors with codes that are not listed and undeclared errors are rethrown unchanged.

Check `error` rather than `data` to tell the branches apart, because the output itself may be `undefined`, `null` or falsy.

With several codes, a `switch` on `error?.code` narrows the error, including its `data`, to each code:

```ts
const result = await orpc.blog.posts.update.callResult(input, ["CONFLICT", "NOT_FOUND"])
switch (result.error?.code) {
  case "CONFLICT":
    conflictingField.value = result.error.data.field
    return
  case "NOT_FOUND":
    return navigateTo("/posts")
}
```

The `switch` does not narrow `data`; check `if (result.error) return` before reading it.

### Mapping errors to values

`.callCatching()` takes a value or handler for each declared error code it handles and resolves to the output or the matching value:

```ts
const post = await orpc.blog.posts.get.callCatching({ id }, { NOT_FOUND: null })
// post is the procedure output or null.
```

A handler function receives the matching error, and its awaited result becomes the call result.
Undeclared errors and declared codes without a handler are rethrown unchanged.
The result itself does not show whether the procedure succeeded or a handler supplied the value.

### In queries

The `catching` query option accepts the same handlers as `.callCatching()` and turns matching declared errors into query data:

```ts
const { data: post } = await orpc.blog.posts.get.useQuery({ id }, { catching: { NOT_FOUND: null } })
// post.value is the procedure output or null.
```

Query handlers must return a value; return `null` rather than `undefined` when there is no result.
A handled result is cached as successful data.
Queries with the same `catching` codes share a cache entry and must map them to the same results.
`setQueryData()` with the original `.queryKey()` does not update queries that use `catching`.
Declared errors are never retried, including codes omitted from `catching`; other errors follow the `retry` option.
A declared error without a matching `catching` handler fails the query; see [Awaiting queries](./queries#awaiting-queries-and-server-rendering) for how `await` reports a failure.

### Plain oRPC clients

With a plain typed oRPC client, pass the promise returned by a procedure call directly to `toORPCResult()` or `catchORPCError()`:

```ts
import { catchORPCError, toORPCResult } from "orpc-vue"

const result = await toORPCResult(client.projects.create(fields), ["CONFLICT"])
const post = await catchORPCError(client.blog.posts.get({ id }), { NOT_FOUND: null })
```

### Application-wide policy

Use `onDefinedError()` for an application-wide policy on a declared error, such as redirecting after an expired session.
It creates a client interceptor that calls the matching handler when a procedure rejects with a declared error.
Define it in a module shared by the plugin and [component tests](./testing#component-tests):

```ts
// app/orpc.ts
import type { RouterClient } from "@orpc/server"
import { onDefinedError } from "orpc-vue"
import type { router } from "~~/server/rpc/router"

export type Client = RouterClient<typeof router>

export interface ClientErrorPolicy {
  /** Called when any procedure rejects the call because the session has expired or was revoked. */
  onAuthenticationRequired: () => void | Promise<void>
}

export function createClientInterceptors(policy: ClientErrorPolicy) {
  return [
    onDefinedError<Client, "AUTHENTICATION_REQUIRED">({
      AUTHENTICATION_REQUIRED: policy.onAuthenticationRequired,
    }),
  ]
}
```

Handler keys are the codes that some procedure of the router declares, and each handler receives the error narrowed to its code.
The second type argument adds codes independently of router declarations, so the policy can handle `AUTHENTICATION_REQUIRED` before any procedure declares it.

The Nuxt plugin accepts the same `interceptors` option as `createORPCClient()` and applies it during SSR as well as in the browser:

```ts
// app/plugins/orpc.ts
import { defineNuxtPlugin } from "orpc-vue/nuxt"
import { type Client, createClientInterceptors } from "~/orpc"

export default defineNuxtPlugin<Client>(nuxtApp => ({
  url: "/rpc",
  interceptors: createClientInterceptors({
    onAuthenticationRequired: async () => {
      // Interceptors run outside the setup context, and navigateTo() needs the Nuxt app.
      await nuxtApp.runWithContext(() => navigateTo("/login"))
    },
  }),
}))
```

- The interceptor runs for every client attempt, before `.callResult()`, `.callCatching()` or `catching` handles a declared error.
- The interceptor waits for the handler and then rethrows the original error.
- A handler that throws is logged with `console.error` and does not replace the call's error.

Keep `onUnexpectedError` for a shared notification after retries of an undeclared error.

## Unexpected browser errors

Set `onUnexpectedError` in `createORPCVueQuery()` options or in the options returned by your `orpc-vue/nuxt` plugin to show a shared notification for undeclared errors.
It receives the error and `{ source, path, input }`, where `source` is `"call"`, `"callResult"`, `"callCatching"`, `"query"` or `"mutation"`.
`input` may contain sensitive data such as passwords; do not log or send it.

- The hook runs even when your code catches the error; calls still reject and query or mutation state keeps the error.
- It runs in the browser once per failed call, mutation or query fetch, after retries, including initial awaited queries and refetches.
- It does not run for declared errors, even without a matching handler, for cancellations, or during SSR.
- It covers `.call()`, `.callResult()`, `.callCatching()`, `.useQuery()` and `.useMutation()`; upstream `queryOptions()`, `mutationOptions()` and direct calls of the raw oRPC client are not reported.

With [Nuxt UI's `useToast()`](https://ui.nuxt.com/docs/composables/use-toast), call it during plugin setup:

```ts
// app/plugins/orpc.ts
import type { RouterClient } from "@orpc/server"
import { ORPCNetworkError } from "orpc-vue"
import { defineNuxtPlugin } from "orpc-vue/nuxt"
import type { router } from "~~/server/rpc/router"

export default defineNuxtPlugin<RouterClient<typeof router>>(() => {
  const toast = useToast()
  const recent = new Set<string>()

  return {
    url: "/rpc",
    onUnexpectedError(error) {
      const message = error instanceof Error ? error.message : "Request failed"
      if (recent.has(message)) return
      recent.add(message)
      setTimeout(() => recent.delete(message), 3_000)
      const title = error instanceof ORPCNetworkError ? "Connection failed" : "Request failed"
      toast.add({ title, description: message, color: "error" })
    },
  }
})
```

### Network failures

When `fetch` rejects without a response available to the client, for example because the browser is offline, the server is unreachable or CORS blocks the response, the plugin's HTTP transport rejects the call with `ORPCNetworkError`.
The original `fetch` rejection is its `cause`.
Use it to tell connection problems apart from failed requests, in `onUnexpectedError` or when filtering errors before sending them to an error tracker.

A call whose `signal` is aborted, including by `AbortSignal.timeout()`, keeps its original rejection.
The plugin does not add `ORPCNetworkError` to a [custom link](./nuxt-client#custom-link) or a [manual client setup](./nuxt-client#manual-client-setup); their transport determines how `fetch` rejections reach the caller.
