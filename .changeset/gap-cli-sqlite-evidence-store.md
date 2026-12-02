---
'@tanstack/oracles': patch
---

The `oracle-gaps` daemon keeps its evidence in a SQLite database instead of one JSON file, so a package with a large oracle file no longer fails every check with "Invalid string length" after two checks. The store prunes units no check has used for two weeks, returns the pages that replaced and pruned units freed, is written again when the OS cleans its directory while the daemon runs, starts over when its file is overwritten or corrupted while the daemon holds it (a check whose evidence cannot be written still reports its result), and keeps a unit it reuses from memory. The earlier `evidence.json` is removed when found. The static analysis keeps its ownership between checks while the production sources, the dependencies' declaration files, `owns` declarations, manifest, and lockfile are unchanged, so a daemon recheck after an edit to a test file skips the type-checker walk. With `ORACLE_GAPS_PROFILE`, each copy in a batch writes its own span.
