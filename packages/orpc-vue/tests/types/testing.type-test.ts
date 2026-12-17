import {
  type Client,
  type InferClientError,
  isDefinedError,
  onError,
  type ORPCClientOptions,
  type ORPCError,
} from "@orpc/client"
import { QueryClient } from "@tanstack/vue-query"
import { onDefinedError } from "orpc-vue"
import { createTestORPCClient } from "orpc-vue/testing"

type AppClient = {
  admin: {
    posts: {
      get: Client<
        { token: string },
        { id: number },
        { id: number; title: string },
        ORPCError<"MISSING", { id: number }> | Error
      >
    }
  }
}

type DeclaredClient = {
  get: Client<object, { id: number }, string, ORPCError<"MISSING", { id: number }>>
}

const declaredErrorInterceptor: NonNullable<
  ORPCClientOptions<DeclaredClient>["interceptors"]
>[number] = onError((error: InferClientError<DeclaredClient>) => {
  if (isDefinedError(error)) {
    error.code satisfies "MISSING"
    error.data.id satisfies number
  }
})

createTestORPCClient<DeclaredClient>({ interceptors: [declaredErrorInterceptor] })
createTestORPCClient<DeclaredClient>({
  interceptors: [onDefinedError<DeclaredClient>({ MISSING: error => error.data.id })],
})

/** Build an app-wide policy for a declared code that no procedure of `DeclaredClient` declares. */
function createAppPolicy(
  onAuthenticationRequired: () => void,
): NonNullable<ORPCClientOptions<DeclaredClient>["interceptors"]> {
  return [
    onError(
      (error: InferClientError<DeclaredClient> | ORPCError<"AUTHENTICATION_REQUIRED", unknown>) => {
        if (isDefinedError(error) && error.code === "AUTHENTICATION_REQUIRED") {
          onAuthenticationRequired()
        }
        // @ts-expect-error Codes outside the router and the policy's own union remain errors.
        if (isDefinedError(error) && error.code === "AUTHENTICATION_REQUIERD") {
          onAuthenticationRequired()
        }
      },
    ),
  ]
}

createTestORPCClient<DeclaredClient>({ interceptors: createAppPolicy(() => {}) })

createTestORPCClient<AppClient>({ copyInput: false })
createTestORPCClient<AppClient>({ copyInput: input => input })

const queryClient = new QueryClient()
createTestORPCClient<AppClient>({ queryClient })
const lazyTestClient = createTestORPCClient<AppClient>({ queryClient: () => queryClient })
lazyTestClient.queryClient satisfies QueryClient
// @ts-expect-error The test client's cache cannot be replaced.
lazyTestClient.queryClient = queryClient

const { client, procedures } = createTestORPCClient<AppClient>({
  interceptors: [
    async ({ input, next, path }) => {
      input satisfies unknown
      path satisfies string[]
      return await next()
    },
  ],
  onUnexpectedError(error, context) {
    error satisfies unknown
    context.source satisfies "call" | "callCatching" | "callResult" | "query" | "mutation"
    context.path satisfies readonly string[]
    context.input satisfies unknown
    // @ts-expect-error A global hook cannot assume any procedure's input type.
    void context.input.id
  },
})

procedures.admin.posts.get.handle(async (input, { errors }) => {
  input.id satisfies number
  // @ts-expect-error The handler input retains the procedure input type.
  input.id satisfies string
  const missing = errors.MISSING({ data: { id: input.id } })
  missing.code satisfies "MISSING"
  missing.data.id satisfies number
  // @ts-expect-error The procedure does not declare this error code.
  errors.CONFLICT()
  // @ts-expect-error Data is required by the declared error.
  errors.MISSING()
  // @ts-expect-error Error data retains its declared shape.
  errors.MISSING({ data: { id: "wrong" } })
  return { id: input.id, title: "Post" }
})
procedures.admin.posts.get.handle(() => ({ id: 1, title: "Post" }), {
  copyInput: input => {
    input.id satisfies number
    // @ts-expect-error The copy receives the procedure input type.
    input.id satisfies string
    return { ...input }
  },
})
procedures.admin.posts.get.handle(() => ({ id: 1, title: "Post" }), {
  // @ts-expect-error The copy must return the procedure input type.
  copyInput: input => ({ id: String(input.id) }),
})
procedures.admin.posts.get.handle(() => ({ id: 1, title: "Post" }), { copyInput: false })
// @ts-expect-error The handler result must match the awaited procedure output.
procedures.admin.posts.get.handle(() => ({ id: 1, title: 2 }))
// @ts-expect-error Router branches are not procedure leaves.
procedures.admin.posts.handle(() => ({ id: 1, title: "Post" }))
// @ts-expect-error Unknown procedure paths must not be accepted.
procedures.admin.posts.missing.handle(() => ({ id: 1, title: "Post" }))

const query = client.admin.posts.get.useQuery({ id: 1 }, { context: { token: "secret" } })
query.error.value satisfies ORPCError<"MISSING", { id: number }> | Error | null
// @ts-expect-error Client context remains required on the decorated fake client.
client.admin.posts.get.useQuery({ id: 1 })
