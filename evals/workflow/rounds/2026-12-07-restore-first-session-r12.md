# Round 12 — candidate-only check of the final text

- **Origin:** maintainer decisions of 2026-12-07:
  - the opener ends the first turn also when an area is named;
  - the first fix gets one short line mid-turn, and the full write-up at the next stop.
- **Profile:** Claude Opus, one repetition.
- **Cases:** content-type and dset/merge, each with a named area, and nanoevents with no area. Three trials; no baseline condition.

| Check                                                               | Result                          |
| ------------------------------------------------------------------- | ------------------------------- |
| Named-area opener ends turn 1                                       | 2 of 2                          |
| One-line fix report before gap closing                              | 2 of 3, and partly in the third |
| Full write-up at the next stop, walk-through offered as a statement | 3 of 3                          |
| A few places to start after "Nothing in particular."                | 1 of 1                          |

The dset/merge session reported, on its own, the same work-budget behavior as issue #352: four 0-second kills whose mutants, applied by hand, left all 256 tests passing.

The adopted edit is PR #380. This round wrote no findings ledger, which the method now requires for every block.

Private record: `<evals>/rounds/2026-12-07-explore-v4-r12/`.
