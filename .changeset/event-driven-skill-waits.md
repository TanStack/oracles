---
'@tanstack/oracles': patch
---

Replace tight polling instructions in `oracles-setup` (`AGENTS.md` template 6
and step 7) and `oracles-explore` with event-driven background waits that wake
only on actionable `oracle-gaps` lines (`baseline fail`, `blocked`, `gap`,
`done`) instead of polling every few seconds or waking on `progress`/`busy`
heartbeats. Clarify that `oracles-review` subagents should be one-shot and
independent.
