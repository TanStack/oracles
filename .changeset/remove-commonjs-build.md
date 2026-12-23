---
'@tanstack/oracles': patch
---

Remove CommonJS builds and the `require` export for `@tanstack/oracles/route`. Both public library entries are now ESM-only; load them with `import`.

Add oracle coverage for private compiler file selection, byte preservation, and rebuild cleanup. Preserve declaration filenames containing embedded line terminators.
