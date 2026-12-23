---
'@tanstack/oracles': patch
---

Remove CommonJS builds and the `require` export for `@tanstack/oracles/route`. This breaks CommonJS callers of `/route`. Both public library entries are now ESM-only; load them with `import`.

Add oracle coverage for conventional TypeScript declaration file selection, byte preservation, and exact rebuild cleanup.
