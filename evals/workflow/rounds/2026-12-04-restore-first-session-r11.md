# Round 11 — candidate-only checks of the reviewed text

- **Origin:** a review of the round 10 candidate before its pull request.
- **Subject delta:** three versions in three blocks (v3, then v3.1 and v3.2 as amendments), each with its own hash.
- **Profile:** Claude Opus, one repetition.
- **Cases:** content-type, nanoevents and dset. Seven trials; no baseline condition.

Results:

- After "Nothing in particular.", the sessions presented a few places to start and waited for a choice (2 of 2).
- When the developer named an area, the instruction to send the opener and keep working in the same turn failed in 5 of 5 sessions, across three wordings.
- The first-fix write-up came before gap closing in 1 of 3.
- A probe showed that `types: []` on a type-snippet probe turns Node globals in a library's types into false errors (TS2591).

This round wrote no findings ledger, which the method now requires for every block.

Private record: `<evals>/rounds/2026-12-04-explore-v3-r11/`.
