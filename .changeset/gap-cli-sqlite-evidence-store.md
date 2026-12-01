---
'@tanstack/oracles': patch
---

The `oracle-gaps` daemon keeps its evidence in a SQLite database instead of one JSON file, so a package with a large oracle file no longer fails every check with "Invalid string length" after two checks, and units no check has used for two weeks are pruned. The static analysis keeps its ownership between checks while the production sources and `owns` declarations are unchanged, so a daemon recheck after an edit to a test file skips the type-checker walk. With `ORACLE_GAPS_PROFILE`, each copy in a batch writes its own span.
