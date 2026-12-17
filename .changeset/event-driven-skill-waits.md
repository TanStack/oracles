---
'@tanstack/oracles': patch
---

Add cross-OS background subcommands to `oracle-gaps` — `start` (run a gap
check detached, its output in a log of its own, printing
`oracle-gaps: started pid=<n> log=<path>`), `watch` (block until an
actionable line — a failing oracle of the baseline, the baseline's decisive
line, `blocked`, a `gap`, or `done` — arrives at or after the log's cursor,
or the run ends without `done`), and `stop` (end the run and its whole
process tree by pid, POSIX group signal or Windows `taskkill`) — and replace
the tight-polling instructions in `oracles-setup` (`AGENTS.md` template 7
and step 7) and `oracles-explore` with them. The subcommands replace the
shell launcher and watcher one-liner, which were POSIX-only: under Windows
Git Bash the shell's `$!` named the MSYS2 shell and not the run, and signals
never reached it. In `oracles-explore`, progress updates are milestone-only
(removing `"or every few minutes"`) and `oracles-review` subagents are
one-shot and independent. The new decisions are owned by
`oracle-gaps/gap-report-watch-oracle.property.test.mjs`.
