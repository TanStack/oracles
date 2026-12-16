---
'@tanstack/oracles': patch
---

Replace tight polling instructions in `oracles-setup` (`AGENTS.md` template 6
and step 7) and `oracles-explore` with event-driven background waits that wake
only on actionable `oracle-gaps` lines (`baseline fail`, decisive
`baseline <k> of <n> oracle file(s) failed`, `blocked`, `gap`, `done`) instead
of polling every few seconds or waking on `progress`/`busy` heartbeats. In
`oracles-explore`, make progress updates milestone-only (removing `"or every
few minutes"`) and clarify that `oracles-review` subagents should be one-shot
and independent.
