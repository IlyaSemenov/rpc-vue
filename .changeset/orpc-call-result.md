---
"orpc-vue": minor
---

Add `.callResult()` and `toORPCResult()`, which resolve to `{ data, error }` for the listed declared error codes and rethrow every other error; `ORPCUnexpectedErrorContext["source"]` includes `"callResult"`.
