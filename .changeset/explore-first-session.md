---
'@tanstack/oracles': patch
---

The `oracles-explore` skill changes how a first session starts and how it shows the first bug:

- The first message to the developer ends the first turn. It comes before any install, code read or probe, and it asks whether there is something specific to try. The release installs after the developer replies.
- The first fixed bug is shown before any gap closing: the bug, its fix, and the oracle runs before and after. The walk-through is offered in the same message, and the session goes on without waiting for an answer.
- Milestone times come from the clock (`date`), not from an estimate.
- A probe of TypeScript code is an `.mts` file run with `npx tsx`. A probe that compiles type snippets sets `types: []`.
- A test suite of the repository's own that fails before any change gets one line, and no time.
