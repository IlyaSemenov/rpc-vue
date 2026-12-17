---
"orpc-vue": patch
"trpc-vue": patch
---

When an active query is invalidated during its initial load, any refetch starts after the initial request succeeds; inactive queries remain stale when their pending request succeeds.
