---
'@tanstack/oracles': minor
'@tanstack/eslint-plugin-oracles': patch
---

Make `owns` entries create obligations only for the functions they list while
continuing to run properties against mutants reached through static call trees.
Rename the `unowned` outcome and report section to `uncovered`.
