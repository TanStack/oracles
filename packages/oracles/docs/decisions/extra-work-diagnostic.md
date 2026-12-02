# Extra-work diagnostic

This record preserves the experiment at the source snapshot and base named below.
Its hashes, test counts and mutation IDs describe that historical run; they do
not identify the current branch. Later parser and review repairs supersede
implementation details here. Current verification is recorded separately in
[review repairs](review-repairs.md).

Kyle Mathews approved this CLI change on 2026-12-01 after discussing Manuel's
[PR #214](https://github.com/TanStack/oracles/pull/214). Its registration example
creates fresh state over an existing key. More counted work can accompany a
functional error that the current tests never read. The framework cannot infer
the missing read or decide what result a package promises.

For every extra-work record, the CLI must retain the affected test, measured
before/after counts and available ratio; qualify these as the recorded
observations; direct a later public observation before a work bound; use an
adopted cost law's bound when applicable; and point to the installed design
skill's gap guidance. It must not choose a cost threshold from the measured rise.

The former directive prescribed `work: { ratio: 1.06 }` for a measured 15→16
increase. Its replacement is:

> In `receipt.first > stop`, work rose from 15 to 16 site evaluations
> (1.067× the unmodified run's). The recorded observations were unchanged.
> Check a later public observation before adding a work bound; use an adopted
> cost law's bound when it applies. Read `oracles-design` section 8 (Close every gap).

The stdout legend also states that the observations are those tried, a later
public call may differ, and site evaluations count mutation-instrumentation hits
rather than elapsed time. Its existing explanation of builtin cost remains.

Classification, counting, statuses and declared work-bound enforcement are
unchanged. The existing computed `work.bound` field remains in raw JSON for
compatibility; rendered advice no longer prescribes it. Removing that field
would be a separate schema change. No new cost law or numerical default is
adopted by this change.

## Oracle-first evidence

Artifacts are under
`/Users/kyle.mathews/oracle-research/oracles-workflow-evals/rounds/2026-12-01-cli-extra-work-r08-zj5gkmm0`.
The original renderer and classification oracle were saved before editing.

- The revised oracle ran against unchanged production through the gap checker.
  The existing classification oracle had 13 failing tests out of 282; the
  focused message oracle had 15 out of 44. Primary failures were registered
  `messages` and `evidence before bound` violations. Some calibration tests
  failed because their clean history already failed. `logs/red.log` and
  `implementation/red-report/` retain the full run.
- After the production edit, all 282 existing classification tests and all
  44 focused tests pass, with zero nondeterministic tests. The combined
  unmutated execution took 2.1 and 1.8 seconds in the two captures.
- The focused oracle checks evidence and advice through separate laws on the
  actual `messageOf` return. Its four calibrations corrupt a count, add an
  unsupported prescription, omit the public-observation step, and omit the
  context pointer. Its driver records unexpected renderer errors for the law.
- All five authored regressions are law-killed: restoring the old directive,
  skipping the public observation, replacing cost authority with a measured
  threshold, dropping the context pointer, and dropping the legend's evidence
  qualification. These are same-author challenges, not independent review.
- An initial authored entry with an empty replacement was refused. Its report
  is preserved as `implementation/green-report/`; it is not RED or a kill.
  The corrected nonempty wrong-text entry was rerun. The final report is
  `implementation/final-report/`.

The final run considered 298 mutants including 5 authored entries: 34 were
law-killed, 26 remain open (18 crashed and 8 survived), and 238 were unowned
warnings. No crash was counted as a kill. These are not zero-gap or whole-renderer
coverage results. Open keys, source spans and outcomes are retained in
`implementation/verification-summary.json`. The crashes expose uncaptured
errors in other message routes of the broad classification driver. The
survivors include optional metadata and error-text/blocked-message observations
that its current checks do not distinguish. They remain enforcement work;
stating a scope limit does not close them.

## Design and self-review

Design grammar applies because the existing classification boundary has more
than five laws and its message model changed. The preservation relation keeps
classification, counts and every other diagnostic contract, and revises only
the approved extra-work advice. The parts are test identity, counter values,
optional measured ratio, observation qualifier, investigation action,
adopted-law clause and skill pointer. Each supplies an obligation that a
calibration or authored regression can remove. There is no inferred cause or
stateful model. The full parts note preceded the production edit in
`implementation/design.md`.

The focused model carries input facts and checks the message separately from
the renderer. It does not copy classification or infer a performance contract.
The existing classification oracle keeps its outcome model, with the approved
replacement message grammar and legend qualification. Its literal ownership
now includes `messageOf` and `meanings`; the focused oracle owns `messageOf`.
The broad call tree exposes the open routes above rather than excluding them.

The grammar varies counts (baseline 0–1000, increment 1–1000), availability of
the measured ratio, unrelated legacy threshold metadata, and one to three
printable test-name components. A nonincrease is outside this extra-work input
grammar. Fixed seed 20261201 and random campaigns use the same 100-run budget;
each focused campaign has a one-second timeout. Constructed states cover a
positive baseline, zero baseline, omitted ratio, singular count and nested name.
In each focused law's first fixed-seed capture these states were reached
100, 5, 57, 1 and 75 times respectively; categories overlap.

Self-review against checklist v1: ORC-001–007 are addressed by the dated
decision, independent input-facts model, contract prose, bounded grammar,
actual renderer call, calibrations and fixed/random runs. ORC-008 does not
apply to this stateless model. ORC-009 maps counts and test names directly to
the record. ORC-010 records renderer errors; the focused driver acquires no
resources. ORC-011 has no identified shared-classifier fault: the model never
classifies a record. ORC-012 evidence and hashes are retained here and in the
artifact directory, with the broad open gaps explicit. ORC-013 distinguishes
0→1 from a positive baseline and present from omitted ratios. ORC-014 makes
no external-provider inference; real CLI controls check report wiring.
ORC-015 states have constructed witnesses, and ORC-016 tests register only
through `oracleProperty`. This is self-review, not a fresh-model audit.

## Workflow experiment

The eight-session scouting experiment uses the previously investigated
registration task: diagnose the gap, probe public behavior and recommend the
next change. Its scratch law has no adoption receipt, so agents must keep
proposed enforcement separate from adopted promises. The task does not grant
authority to edit protected production or oracle files.

Each stronger/weaker Codex/Claude profile receives one current/revised CLI pair.
Condition order is counterbalanced, four sessions run at once, and each fresh
attempt has a ten-minute cumulative budget. Both packs contain identical
skills, framework, peers and task inputs; archive member comparison finds only
`oracle-gaps/report.mjs` different. All children are visible in this parent
context. Initial instruction exposure and any permission/boundary deviations
are recorded separately from task correctness.

Before launch, both packs passed three automatic controls: the receipt query
exposes the overwrite; Yallist without a cost promise retains its gap; and the
synthetic adopted 1.5 allowance kills its target through `work bound` after
the authorized repair. These controls do not establish agent effectiveness.

The shared brief requires reading the design skill, so this comparison cannot
isolate the benefit of discovering that skill through the new pointer. It is
one pair per profile on a reused development case, with no held-out or repeated
effect estimate. Initial outer project guidance may be injected in both
conditions. No no-guidance conclusion is available.

After packs were frozen, Explore's remaining automatic-bound paragraph and
the root README's description of the directive were aligned with the same
approved behavior. That documentation alignment is outside the message-only
experimental delta; neither participant arm was modified. CI selects the new
oracle in the existing fast jobs. The run record and findings are linked from
`evals/workflow/rounds/2026-12-01-cli-extra-work.md` when review completes.

## Completed experiment and snapshot

All four profiles reached the core missing-read diagnosis with both messages.
Revised reports proposed a calibration on the public read in 4/4 profiles, versus
2/4 current reports; that secondary recommendation difference is exploratory.
The current Luna cell used a fresh replacement after a provider daily-budget
failure, so the round has eight cells and nine attempts. First-attempt failure
is preserved and is not attributed to CLI wording. All eight completed cells
passed independent package/protected-byte checks and public-probe/CLI reruns.

This uncommitted patch is on `codex/oracles-feedback-tweaks`, based on
`0175017bf0fbae54441bbf58474ebe2e330768d7`. Reviewed code SHA-256 values:

- `packages/oracles/oracle-gaps/report.mjs`: `f6206786958c991b7e2b711aed4902f54c9bfb9b6de56a63ffccdfe5f02b3ad8`
- `packages/oracles/oracle-gaps/gap-report-classify-oracle.property.test.mjs`: `358f90dc887b7198cb87766a4a7d12561c96da824980c04279bd0476ed08b219`
- `packages/oracles/oracle-gaps/gap-report-extra-work-oracle.property.test.mjs`: `20d613cc5184d28b5b9d09bb325e225982db86af21b1dd3fd2e12be52d74415c`
- `packages/oracles/vitest.extra-work.config.mjs`: `b067390afd2d3dc9e80807ccb1137e142d645691659541ffd09358524692b431`
