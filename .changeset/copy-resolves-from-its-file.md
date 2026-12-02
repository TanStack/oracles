---
'@tanstack/oracles': patch
---

The gap oracle's CLI resolves a mutant copy's bare imports from the test file the copy stands for, as that file's own run does. Before, a package whose config root lay above it (with its dependencies in its own node_modules) failed every copy with a setup error.
