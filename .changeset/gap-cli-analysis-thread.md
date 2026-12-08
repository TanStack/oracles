---
'@tanstack/oracles': patch
---

Make the gap CLI's static analysis much faster and keep the daemon responsive while it runs. The ownership walk now resolves each function's references once: on TanStack DB's `db` package the analysis takes about 3 s instead of about 110 s, with the same owners. The analysis runs on a thread of its own, and the daemon tells the CLI each time it moves on, so a check through the daemon whose analysis is slow no longer falls back to a cold run after 60 s (#173). An out-of-memory crash in the analysis still ends with the advice to give Node more memory.
