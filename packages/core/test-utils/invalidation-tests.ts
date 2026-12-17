import { expect, test } from "bun:test"

/**
 * A server revision whose first read responds only when released,
 * so a test can change the revision while that read is in progress.
 * The revision starts at 1; later reads respond immediately.
 */
export interface HeldRevision {
  /** Read the current revision, holding the first read's response until the test releases it. */
  read(): Promise<number>
}

interface Invalidatable {
  invalidate(): Promise<void>
}

/** The invalidation entry points of an adapter client around a query procedure that reads a held revision. */
interface InvalidationTargets {
  /** A started query of the procedure. */
  query: Invalidatable & { data: { readonly value: unknown } }
  procedure: Invalidatable
  branch: Invalidatable
  client: Invalidatable
}

/**
 * Register tests that invalidate a query through each of the adapter's entry points
 * while the query's first fetch, which read the revision before it changed, is in progress.
 *
 * @param createTargets - Create an isolated client and cache around the given revision and start the query.
 */
export function defineInvalidationTests(
  createTargets: (revision: HeldRevision) => InvalidationTargets,
) {
  test.each(["query", "procedure", "branch", "client"] as const)(
    "invalidating the %s triggers a second fetch",
    async target => {
      let revision = 1
      let reads = 0
      const started = Promise.withResolvers<void>()
      const released = Promise.withResolvers<void>()
      const targets = createTargets({
        async read() {
          const value = revision
          if (reads++ === 0) {
            started.resolve()
            await released.promise
          }
          return value
        },
      })
      await started.promise
      revision++
      const invalidation = targets[target].invalidate()
      released.resolve()
      await invalidation
      expect(targets.query.data.value).toBe(2)
    },
  )
}
