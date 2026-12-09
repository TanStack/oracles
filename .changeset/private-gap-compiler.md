---
'@tanstack/oracles': patch
---

Keep the project's `tsc` and `tsserver` commands unchanged when npm installs Oracles by shipping a private TypeScript compiler and its standard libraries. Preserve gap analysis in projects without TypeScript and in TypeScript 7 projects. After upgrading from an affected release, run `npm ci` to restore compiler commands that an earlier npm install redirected.
