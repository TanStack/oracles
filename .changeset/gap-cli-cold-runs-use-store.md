---
'@tanstack/oracles': patch
---

The `oracle-gaps` CLI's cold runs (without `--daemon`) now use the same on-disk evidence store as the daemon, so a repeated run reuses every unit whose inputs are unchanged instead of computing all of them again. `--no-store` runs a check that computes every unit and keeps none. A cold run shares the store with a running daemon, waits up to 5 s for it, and resets a corrupt store only when no daemon holds the package's lock. A store error never fails a check: the run finishes without reuse and prints one note. Reuse needs `node:sqlite` (Node 22.13 or 23.4 and later); on earlier Nodes a cold run runs as before, silently.
