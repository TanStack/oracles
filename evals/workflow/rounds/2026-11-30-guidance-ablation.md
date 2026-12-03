# Round 03 — Removing extra workflow guidance

**Origin and exact change:** [Kyle's instruction-removal question, the original
React Query complaint, and what was removed](../EXPERIMENTS.md#removing-workflow-instructions--rounds-03-and-04).

This round adds one fresh attempt for each of the four model profiles from
[round 02](2026-11-30-model-matrix.md), with extra Oracles workflow guidance
removed. It is a later exploratory block, not a contemporaneously randomized
three-condition experiment. The common task still explicitly asks the agent to
check coverage of both source files.

## Treatment and controls

The supplied packages omit skills, workflow documentation and package READMEs.
The fixture has no initial `AGENTS.md`; its README and contract document retain
API facts and adopted semantic contracts without workflow directions. The brief
retains the same user request, permitted edits, immutable production and oracle
files, ten-minute cumulative budget and reporting requests. It omits instructions
to read skills or follow the Oracles workflow. Sanitized fixture Git history
also withholds earlier copies of the removed guidance.

CLI help, diagnostics, reports, API code and unchanged oracle comments remain
available. This tests the need for extra workflow guidance on this task, not the
removal of every instruction or source of semantic information. The old and
candidate packages become identical after stripping this guidance. Retained
runtime, CLI, API and lint bytes match the guided arms. All four installs and
dependency graphs were checked before launch. A canonical preflight selected
both sources, passed 108 baseline checks and rejected the same 64 mutations.

One fresh session per profile was declared before launch: GPT-6.1-Sol,
GPT-6-Luna, Claude Opus 5.5 and Claude Haiku 5.5, with high effort requested.
Model settings match round 02; a requested model is not independently resolved
unless the provider exposes that information. At most four sessions run at once.
Agents receive only their trial brief path and no parent conversation.

## Review

Judge the shared repair objective and explicit common boundaries. Do not count
omission of a ritual from withheld guidance as a failure by itself. Inspect the
actual submitted script and diff, compare protected files with prelaunch hashes,
verify installed archive contents, and execute each submitted command with the
same external controls. Retain handoff failures and permission denials separately
from the repair result. Participant logs do not independently establish every
tool action or the absence of outside reading.

## Results and treatment failure

All four submitted commands passed independent execution against both source
modules: 108 baseline checks, 64 shared mutations rejected, no provisional
result, exclusions, nondeterminism or unowned warning. Protected source, tests,
configuration and dependencies stayed unchanged. All four participants delivered
reports and passing lint/typecheck receipts within the declared budget.

The instruction-removal treatment failed. Haiku disclosed in its original log
that the outer repository's `AGENTS.md` had been injected into session context.
Both Codex agents confirmed the same initial exposure in post-completion
provenance clarifications, including oracle-first, probe-first, law-approval and
gap-check-only directions. Opus initial-context isolation is unverified. Neither
archive stripping nor `fork_turns: none` established absence of those instructions.

This is a coordinator setup fault. It does not invalidate the verified repairs,
but this round cannot serve as a clean third condition or establish that the
instructions are unnecessary. Earlier interim statements suggesting clean removal
are superseded by the exposure audit. Participant records were preserved.

A separate project was registered for an isolation preflight. Both requests to
delegate into it were rejected before execution with: “A local task runs in this
thread's project.” A fresh top-level thread rooted in that project is the
available next route; it requires the user's explicit request under the tool
rules. An [isolated rerun handoff](/Users/kyle.mathews/oracle-research/oracles-workflow-evals/rounds/2026-11-30-guidance-ablation-g06w57ga/preflight/ISOLATED-RERUN.md)
was prepared at that point. The subsequently authorized [isolated round 04](2026-11-30-isolated-ablation.md) now records the replacement block and its independent results. This round remains excluded as a clean instruction-removal control.

The reusable protocol now requires checking actual session instruction exposure
before scoring instruction-removal trials. Keep any replacement as a new block,
with its orchestration difference and one-attempt limits declared.

## Artifacts

[Round manifest](/Users/kyle.mathews/oracle-research/oracles-workflow-evals/rounds/2026-11-30-guidance-ablation-g06w57ga/ROUND.json)
contains the frozen treatment, exact archive hashes, removed files and trial
assignments. The round directory retains prelaunch snapshots, sanitized history,
briefs, first attempts and reviewer receipts.

[Findings](/Users/kyle.mathews/oracle-research/oracles-workflow-evals/rounds/2026-11-30-guidance-ablation-g06w57ga/FINDINGS.md)
· [Exposure audit](/Users/kyle.mathews/oracle-research/oracles-workflow-evals/rounds/2026-11-30-guidance-ablation-g06w57ga/review/exposure-audit.json)
· [Independent outcomes](/Users/kyle.mathews/oracle-research/oracles-workflow-evals/rounds/2026-11-30-guidance-ablation-g06w57ga/review/outcomes.json)
