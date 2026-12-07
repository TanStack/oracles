---
'@tanstack/oracles': patch
---

The `oracles-explore` skill changes how a first session starts and how it shows the first bug:

- The first message comes before any install, code read, or probe, and it ends the first turn with one question. If the developer named an area, it asks whether there is anything to know about that area first. Otherwise, it asks whether there is something specific to try, and offers to suggest a few places to start. `@tanstack/oracles` is installed after the developer replies.
- Right after the first fixed bug, the session writes one short line (what it fixed, and the oracle's count before and after) and goes on closing gaps. At its next stop, it shows the fix in full and offers the walk-through, as a statement.
- Milestone times come from the clock (`date`), not from an estimate.
- A TypeScript probe is an `.mts` file run with `npx tsx`. A probe that compiles type snippets sets `types: []` only when the compiler fails inside `@types/node`.
- If the repository's own test suite fails before any change, the session reports it in one line and spends no time on it.
