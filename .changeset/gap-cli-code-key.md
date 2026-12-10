---
'@tanstack/oracles': patch
---

gap CLI: a loaded JS or TS module of the package is now keyed by its code, without its comments and formatting. A doc comment on a law, or a reformat of a source, no longer makes the daemon or a repeated cold run recompute every run that loaded the file. Comments that change what runs stay in the key: Vitest's and Jest's environment pragmas, esbuild's `@jsx` pragmas, and `@vite-ignore`. A module that does not parse or lives under `node_modules`, and a setup file, are keyed by their text, and so is every module when the config has its own plugin that loads or transforms modules. A test whose result depends on a function's source text or on stack line numbers does not see a comment edit.
