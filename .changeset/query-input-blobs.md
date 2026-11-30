---
"orpc-vue": patch
"trpc-vue": patch
---

Queries pass `File` and `Blob` inputs as is, so their contents stay readable in Node and `File.lastModified` is preserved.
