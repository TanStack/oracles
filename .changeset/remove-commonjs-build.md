---
'@tanstack/oracles': patch
---

Remove CommonJS builds and the `require` export for `@tanstack/oracles/route`. CommonJS callers must switch to ESM imports or dynamic `import()`. Add oracle coverage for conventional declaration selection, byte preservation, and exact rebuild cleanup.
