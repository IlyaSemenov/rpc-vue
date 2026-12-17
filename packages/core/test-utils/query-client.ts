import { QueryClient } from "@tanstack/vue-query"

/**
 * Create a QueryClient whose global key hashing differs from the hashing both adapters register for
 * a prefix, so an entry written before the prefix's registration gets a different hash.
 */
export function createGloballyHashedQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { queryKeyHashFn: key => `global:${JSON.stringify(key)}` } },
  })
}
