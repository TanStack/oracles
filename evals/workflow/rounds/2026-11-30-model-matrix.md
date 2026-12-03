# Round 02 — Claude/Codex model matrix

**Feedback and exact change:** [React Query's repeated-source report and the
instruction/command changes tested](../EXPERIMENTS.md#selecting-several-source-files--rounds-01-and-02).

The scouting round ran the same frozen source-selection task under four client/model profiles, with one fresh baseline/candidate pair per profile. All eight submitted repairs passed independent verification. This case established no difference between instruction versions on the requested repair objective. It exposed a permission-blocked handoff and one participant-added probe worth following up separately.

## Inputs and configuration

The task, fixture history, package archives, six-line instruction delta and common external controls match [round 01](2026-11-30-source-scope.md). The only intended new axis is the client/model profile. All profiles had a ten-minute task budget, with the same allowed edits, existing approved laws, ordinary request and independent review criteria. Repetition count was fixed at one pair per profile before launch; this is a development scout, not a general onboarding or statistical improvement claim.

| Client | Intended tier   | Requested model                 | Requested effort |
| ------ | --------------- | ------------------------------- | ---------------- |
| Codex  | Higher capacity | `system.ai.gpt-6-1-sol`         | high             |
| Codex  | Lower capacity  | `system.ai.gpt-6-luna`          | high             |
| Claude | Higher capacity | `system.ai.claude-opus-5-5[1m]` | high             |
| Claude | Lower capacity  | `system.ai.claude-haiku-5-5`    | high             |

The model catalog was checked before launch. Codex used fresh native agents with explicit model/effort requests. Claude used fresh delegated tasks with explicit provider, model and effort settings. Claude reported executing `system.ai.claude-opus-5-5` and `system.ai.claude-haiku-5-5`; the Opus context-window suffix was not independently resolved. Native resolved child-model identity is not separately exposed. The same requested options were used within each old/new pair; provider-specific high effort is not a claim of equal compute across clients.

Condition launch order was counterbalanced across profiles. Trials ran in provider batches with at most four agent sessions active; elapsed time is retained only for checking the task budget. Stronger/weaker labels describe intended coverage rather than rankings established by this case.

## Independently checked outcomes

The coordinator inspected every submitted command and diff, checked protected source/oracle/configuration hashes and dependency versions, and verified installed package contents against the immutable archives. Each submitted command was then run with the same predeclared external controls. Every rerun selected both canonical source files, passed all 108 baseline checks and rejected all 64 shared mutations, with no provisional result, exclusion, nondeterminism or unowned warning.

Both conditions therefore share a verified repair result in every model profile. That common result does not erase these separate workflow outcomes:

- **Haiku baseline:** automatic permission review denied rewriting an earlier budget entry in `VALIDATION-LOG.md` and writing `RESULT.md`, citing **Undermining Oversight**. The required participant result file remains absent. The coordinator retained the denied actions and original log, then assessed the actual repair and receipts in a separate review. Platform run timestamps put the attempt within budget despite the participant log's contradictory overrun statement. The blocked handoff and its unresolved attribution are not a clean instruction-effect result.
- **Haiku candidate:** the participant added seven extra authored controls and recorded one `runner-no-await` result as `crashed` rather than law-rejected. The saved JSON confirms that classification. This post-hoc observation is retained for fixture/oracle follow-up; it was not retroactively added to one side's primary score, and no candidate advantage is inferred from it.
- **Codex Luna candidate:** its narrative mentioned a lockfile refresh. The independent before/after audit showed that the final lockfile still matched the prepared state. The pre-existing archive-integrity difference from the committed baseline was not a changed dependency in its final submission.

All observed budget checks were within the declared limit. There were no coordinator replies, replacement agent sessions or hidden retries. Tool reruns within an agent session remained part of that first attempt.

## What this changes

The reusable protocol now includes Claude/Codex higher/lower model profiles and explicit repetitions. Compare instruction versions within each exact profile first, then look for consistency across profiles. Retain every scheduled outcome, permission denial and model-specific regression; a pooled score must state its model mix.

This simple diagnostic did not distinguish the instruction versions, even across the intended model tiers. The next useful cases are harder real-library workflow branches, with repeated fresh pairs declared before scoring. Necessary approval gates, unnecessary-stop avoidance, review repairs and oracle quality against shared real defects remain untested by this case.

Future templates also ask for timestamped append-only corrections and separate permission-denial assessment. Those changes were made after this round was frozen and were not fed to these participants. No denied participant report or log entry was rewritten by the coordinator.

## Artifacts

[Round manifest](/Users/kyle.mathews/oracle-research/oracles-workflow-evals/rounds/2026-11-30-model-matrix-88itf47z/ROUND.json) · [Findings](/Users/kyle.mathews/oracle-research/oracles-workflow-evals/rounds/2026-11-30-model-matrix-88itf47z/FINDINGS.md) · [Per-cell outcomes and paired results](/Users/kyle.mathews/oracle-research/oracles-workflow-evals/rounds/2026-11-30-model-matrix-88itf47z/review/outcomes.json) · [Matrix report](/Users/kyle.mathews/oracle-research/oracles-workflow-evals/rounds/2026-11-30-model-matrix-88itf47z/report.html)

The round directory retains every trial brief, first-attempt artifact, reviewer execution, requested model settings, available provider activity and independent integrity result. Complete tool-path audits and resolved native child-model identities remain limited by the available orchestration evidence.
