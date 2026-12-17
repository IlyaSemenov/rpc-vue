# trpc-vue

## 0.6.0

### Minor Changes

- f68192e: Test clients can resolve their QueryClient on first use, so Nuxt component tests can share the application's cache and query defaults.

### Patch Changes

- 936346c: When an active query is invalidated during its initial load, any refetch starts after the initial request succeeds; inactive queries remain stale when their pending request succeeds.

## 0.5.0

### Minor Changes

- 223268e: Test clients copy plain objects and arrays in procedure inputs by default, including nested reactive ones; `copyInput: false` turns this copying off.

### Patch Changes

- 223268e: Queries pass `File` and `Blob` inputs as is, so their contents stay readable in Node and `File.lastModified` is preserved.

## 0.4.0

### Minor Changes

- 0064f4c: Keep `markRaw()` values in query inputs by reference instead of copying them, so class instances with private fields work as query input.

## 0.3.1

### Patch Changes

- 4bb093e: Accept devalue 6 in addition to devalue 5.

## 0.3.0

### Minor Changes

- 9908e51: Test clients and `.handle()` accept a `copyInput` option that copies each procedure input before the handler and its mock receive it.

## 0.2.0

### Minor Changes

- 8ce48c1: BREAKING: `await useQuery()` now rejects when the initial fetch fails; set `rejectOnError: false` to resolve with the error state as before.
  BREAKING: TanStack's `throwOnError` query option is no longer exposed by the composables.
- a21f57a: Add non-cached query defaults for pending, disabled, skipped, and failed queries.

## 0.1.0

### Minor Changes

- 5cf8e13: Add trpc-vue with typed Vue composables and Nuxt integration, and support both RPC clients sharing one QueryClient and SSR payload through explicit cache ownership and separate key prefixes.
