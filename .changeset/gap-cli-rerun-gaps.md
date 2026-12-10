---
'@tanstack/oracles': patch
---

gap CLI: `--gaps-of <dir>` reruns only the gaps of an earlier check, read by their keys from that check's `results.json`, so an agent that closes some gaps reruns those instead of every mutant. `--only` now also takes a mutant's key (the report's `Key`), which stays the same when a mutant before it is added or removed, and each repeated `--only` adds its values instead of replacing the earlier ones (#353). A run says when a name it was given is no mutant of the run. The `oracles-explore` skill now reruns only the gaps it is closing, and runs one full check at the end.
