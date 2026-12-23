# Forced-condition priority and timeout progress

Base: `04bc120ddfa6d3ea66b759313d29ad0dda9e6d64`.
The initial implementation reviewed by GPT-6.1 Sol, Claude Opus 5.5 and
Claude Sonnet 5.5 was `c90122cc83ba23f8258054b958e60e2dd8c38524`.
This record covers that implementation and the review repairs below.
Final source identities appear at the end. Full runner validation remains
incomplete; this record does not claim merge readiness.

Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: open the PR for
review without draft status and keep the full runner mutation/cost check
and matched full Solid comparison outstanding. A merge-readiness claim
still requires those results. Codex owns executing the checks; Kyle owns
the readiness decision. The
remaining risk is an unobserved outcome, ordering or time-budget regression
outside the bounded checks recorded here.

## Approved behavior

Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: within each
existing named/generated/determinism kind, try directly affected reaching
tests first and retain other reaching tests as fallback. Either baseline
pass supplies proof. Nondeterministic tests receive no preference. The scope
is `if-true` and `if-false`; other operators keep their sequence. Coarse
ordering, file-order ties, cumulative chunk thresholds, kill confirmation,
and the ten-second mutant-execution limit remain in force.

On 2026-12-23 Kyle clarified that tests should not rely on intertwining with
other tests. A synthetic module-cache probe had one history write without
checking its effect and another history detect that corruption. The old
combined chunk killed that mutant; separate copies did not. This measured
difference did not violate the adopted selection law. Treating it as a
blocking regression and requiring whole-group replay overstated the finding.
An independent neighbor resets its cache and checks each history's own
write/read result: both planners pass 11/11 baseline checks and kill the
mutant directly. No production rule or grammar was weakened or narrowed.

Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: remove the
unsupported planner-only ten-second timing assertion while preserving the
ten-second mutant-execution limit. That assertion was an unauthorized
addition, not a budget for the real feedback loop. Its removal changes no
production behavior and supplies no performance guarantee.

The timeout-count repair reuses README.md, Time limits: the directive tells
how many reaching tests ran. The determinism-name repair reuses the existing
2026-12-17 rule that determinism units run last. No new scheduling threshold
or fallback behavior is adopted.

## Diagnosis and production changes

A test below 100 ms contributes zero to coarse chunk sizing but consumes
real execution time. The saved Solid probe's first 745-test chunk contained
42.831 seconds of measured test work. Baseline capture already separates
reaching a condition (`hits`) from changing it for a particular mutant
(`infected`). Preference uses the latter without removing fallback tests.
Vitest restores file order inside a selected batch, so preference needs
separate batches rather than a sort inside one batch.

The runner passes both captures, the selected mutant and the nondeterministic
set to `judgeSequence`. The planner checks reach before searching infection
lists. Over 20,000 seeded plans that optimization changes zero sequences
relative to the initial implementation. With 2,000 tests and ten reaching
tests it reduces two-pass capture lookups from 4,000 to 20. This is a work
count, not a newly adopted performance threshold.

The timeout report previously counted selections of completed copies and
ignored complete capture rows inside the interrupted copy. `completedKeys`
now projects those rows to original test identities, excluding background,
skipped and lifecycle records. The runner carries them through the interrupted unit.
`cutProgress` counts distinct reaching identities from earlier selections
and the interrupted copy's completed keys. The `next` replay target still
names the first test of the interrupted copy, as the existing README states.

Enumerated oracles register a test named exactly `determinism`.
The planner recognized only `determinism: ...`, so it could include that
unit among named histories. The recognizer now accepts both canonical
forms. The model's kind remains independent of the rendered name.

## RED, GREEN and hostile controls

The original priority oracle, then named
`gap-report-priority-oracle.property.test.mjs`, failed 18 of 62 checks before
production changed. Existing plan/copies checks passed. Six later checks
strengthened missing-infection-field and mutant-number coverage, producing
68 checks under the renamed file. Those six were not part of the original
RED. Review subsequently added multi-id captures and the bare determinism
name. The current priority oracle has 76 checks after the approved removal
of four unsupported timing checks.

The old 68-check capture grammar emitted only empty/singleton lists. Both
`infected[0] === mutant.number` and `infected.at(-1) === mutant.number`
survived. The widened grammar inserts the selected id first, last or between
other ids independently per pass. Both authored controls now fail under
`affected first`.

The original CLI check compared first-batch size and eventual kill. It
accepted an unaffected singleton followed by the correct batch. The current
receiving fixture compares selected/executed identities and the first
rejecting batch, with expectations derived from its plan. Two grouped
mutants distinguish first-pass-only from second-pass-only infection while
clean observations remain equal. A known failing law stays eligible but
receives no kill credit. A third mutant is detected only by ordinary tests
in their separate tier. A fourth completes five histories before the next
history waits past the ten-second limit.

Before the count repair, the current CLI probe recorded five completed
histories in its mutant evaluation but reported `ran: 0, of: 13`.
After the repair the same probe records five and reports `ran: 5, of: 13`.
The mutant still times out at ten seconds. Extracting the old arithmetic
first preserved its output over 20,000 plans and passed the existing
353-check baseline. The stronger pure count oracle then failed 12 of 34
checks before the repair. A duplicate-reaching-key neighbor subsequently
failed four checks before both counts normalized identities. That
37-check baseline passed before the standalone review below.

The expanded receiving fixture exposed the bare determinism-name bug.
Both pure sequence oracles gained that naming form and constructed
histories. They failed before the recognizer changed and pass afterward.
An authored control restoring the colon-only recognizer fails both pure
oracles and the real CLI fixture.

For an exact-file CLI RED, a private runtime uses `check.mjs` from
`04bc120d` with the current other runtime files. The strengthened receiving
oracle fails four of six checks. This isolates old wiring/report arithmetic;
it is not a claim to rerun the whole old framework release.

The current receiving oracle rejects all seven authored runner controls:

- prepend an unaffected singleton before the proper sequence;
- use the first baseline pass twice;
- use the second baseline pass twice;
- use the first group member's mutant for every group member;
- drop completed keys when reading cut-copy capture rows;
- drop completed keys while forwarding the interrupted unit;
- drop completed keys only from a standalone timeout after batch-error recovery.

Each produces a registered law violation at the intended comparison.
No setup error, production crash or timeout is counted as a kill.
Two further authored controls count duplicate reaching entries in `ran`
or `of`; the pure count oracle rejects both.

## Current verification

The latest Arca planner run (`8bbd4ab150b1`, seed 20261223) passes 408 checks:
115 copies, 158 legacy plan, 76 priority, 52 cut-progress and seven receiving
checks. It kills all 237 generated planner mutants and five authored controls,
with zero gaps. The authored controls cover first/last infection membership,
the colon-only determinism recognizer and duplicate progress/total counts.
The earlier pure-only run (`acfb8fac30ae`) independently killed all 227
then-generated planner mutants and its three authored controls without the
receiving oracle. The new lifecycle-filter decisions are killed by the pure
`completed reaching tests` law.

The latest targeted runner run (`fbc7fb68e5ab`) passes its seven-check
receiving baseline and kills all seven authored runner controls. It is an
explicitly partial runner check, not the deferred all-owner mutation check.
The original six controls still fail in batch mode. Dropping standalone
completion keys fails the new standalone-recovery mode at the intended
comparison. No run reports a baseline failure or nondeterministic exclusion.

All edited oracle files use `// @ts-check` and pass a semantic TypeScript
check. The initial `allowJs` check without `checkJs` or file directives did
not check their bodies. ESLint, Prettier and `git diff --check` pass.
The receiving fixture has a 30-second child backstop, explicitly gives
Vitest tests a longer limit than the mutant watchdog, and releases its
fixtures in `afterAll`. Batch mode costs about 15 seconds remotely; the
new standalone-recovery mode also includes a real ten-second cutoff. Both
modes together took about 38.5 seconds in the local baseline. The child
backstop applies separately to each mode, not to the oracle file. This cost
is materially higher than the original four-second fixture. Pure owners
precede the integration in lexical order, but a full runner-phase cost
comparison is still missing.

The claim that `openSession` ends near line 822 was refuted with TypeScript's
top-level AST: on the reviewed commit it spans lines 601–3985 and contains
the changed sequence call. The apparent export near 823 is template text.
Ownership was not narrowed.

## CodeRabbit standalone-completion repair

CodeRabbit review 6482709796 covered `0cd2a425`. Its inline comment
5035176760 found a missing transport path under the existing count law:
an unattributed batch error triggers standalone retries through `runUnit`.
If a retry times out, it discarded its capture without retaining completed
keys. The receiving grammar now includes normal batches and controlled
batch errors followed by standalone recovery. Baselines and standalone
retries never emit the controlled error.

RED on unchanged production: the recovery mode really ran standalone,
finished five histories and reported `ran: 0, of: 10`; the model required
`ran: 5, of: 10`. One of seven receiving checks failed. The original batch
mode remained a passing neighbor. The repair reads complete capture lines
before deleting the timed-out standalone capture and forwards completed
original identities. Partial trailing lines are excluded by the existing
capture reader. Standalone identities need no virtual-copy remapping.

Raw standalone captures also carry lifecycle signals. The extended pure
oracle failed 12 of 52 checks before those signals were excluded. Histories
vary `started`, `closed`, `idle`, `spin` and `early` records beside completed,
skipped, failing, background and duplicate rows. All 52 now pass. Generated
mutants dropping each new filter are killed under `completed reaching tests`.

The receiving driver originally grouped records only by file. Standalone
copies reuse their file path, so successive selections merged and obscured
the first-copy observation. Grouping by file and module-evaluation token
restores the exact comparison for both owner and ordinary tests. The repaired
driver still showed the standalone count RED before production changed.

The review also suggested adding `completed` to normal `runUnit` returns.
Those returns already contribute their selection keys: only the interrupted
final unit consumes `completed`. A probe with an earlier unit selecting A
and a final unit completing B reports `{ran: 2, of: 2}` whether the earlier
unit's `completed` is empty or contains an unrelated key. No redundant
normal-return metadata was added.

Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: add an
oracle-file timing budget if it proves needed. This PR adds no such budget.
The framework's 120,000-ms per-test timeout does not enforce a budget on the
whole oracle file, and this review demonstrated no slowdown of the pure
oracle. No file-level performance guarantee is claimed. Revisit the safeguard
if evidence establishes the need. This decision is separate from the removed
planner-only timing assertion and from the approved deferral of full runner
cost validation. The production mutant limit is unchanged.

## Model and grammar controls

The preservation relation is the adopted law on returned batches and count
records. The priority model uses ordered prefix sums rather than the
production accumulator. The progress model asks separately for each test
identity whether an earlier selection or a completed row witnesses it.
The driver renders capture records and copy names; the model does not read
production's results.

The priority grammar covers 0–32 tests, mutant numbers 1–500, four kinds,
both forcing directions, two other operators, absent mutant evidence,
five capture states per pass, up to eight unique other ids, insertion
positions 0–8, and times 0, 1, 99, 100, 199, 200, 400, 800, 1000 and 2500 ms.
Its 23 constructed states include missing evidence, another mutant's proof,
first/middle/last membership, nondeterminism, both determinism names, coarse
ties and chunk thresholds. All constructed histories belong to the grammar.
A 32-test input is accepted. A 33-test input, duplicate noise ids, unknown
kind and unknown capture-state token are rejected.

The progress grammar covers up to twelve identities and four earlier
copies. It varies completion, reach, selection, skipped/failing/background
rows, duplicate rows, repeated reaching keys, copy-key mapping and up to
eight lifecycle signals with indices 0–11. Fifteen constructed states enter
the important regimes. Removing lifecycle discrimination miscounts a signal
for an unfinished test as completion. A thirteenth identity
and an unknown state token are exclusion controls. Removing partial rows
rebuilds the original bug; removing identity distinction overcounts
repeated keys; removing background/skip filtering or key mapping changes
the observable completion list and count.

For priority, kind preserves named before generated, pass provenance
preserves second-only evidence, mutant identity preserves non-first
membership, nondeterminism prevents preference, and time/index preserve
thresholds and ties. Reach excludes unrelated tests and background reach
runs a file whole. These are ablation witnesses, not a Cartesian coverage
claim. An earlier 10,000-plan probe found old phase mixing in 4,422 plans
(44.22%) drawn from sub-100 ms named tests. That share belongs only to that
bounded distribution, not user incidence.

Adjacent forms preserving the selection law include a per-kind partition
with incremental sums (production), ordered phase markers with prefix sums
(model), and precomputed index lists with prefix-boundary searches.
They trade allocation against reuse. Each retains exact identities,
separate phases and cumulative thresholds. Sorting one mixed batch and
permanently filtering tests do not preserve this contract.

## Checklist and remaining evidence

ORC-001: each current law has the authorities above; the unsupported timing
assertion was removed by explicit decision. ORC-002/003: independent models,
separate observations/checks and aligned prose. ORC-004: reconstruction,
range, ablation and exclusion controls above. ORC-005/006: exact identities,
completed-row counts, corrupted-trace calibrations and authored semantic
controls. ORC-007: unchanged fixed/random campaign machinery. ORC-008 does
not apply to these pure models: neither retains lifecycle state.
ORC-009 uses capture, infection, kind, copy and reaching test consistently;
preferred/fallback name the selection-law phases. ORC-010 preserves driver
errors and releases fixtures. ORC-011's shared-state challenge is retained
as measured evidence and corrected by the maintainer's independence premise.
ORC-012 is this versioned source/run record. ORC-013 covers missing/present,
other-id and second-only neighbors, both determinism forms, and partial,
empty and duplicate completion neighbors. ORC-014 has real CLI receiving
witnesses for baseline evidence and cut telemetry. ORC-015 reaches all
constructed states. ORC-016 uses generated models and one plan-derived
receiving fixture, with no standalone unit tests in oracle files.

A full `check.mjs` mutation check with every existing owner has not
completed. The prior all-owner baseline ran for 87 minutes without a
verdict before it was stopped. The repository's weekly end-to-end workflow
documents about 350 runner-minutes across shards before outer mutations.
The bounded planner check and seven authored wiring kills do not replace
that full check. Full runner-phase cost and a matched final Solid regression
comparison also remain open. These are explicit evidence gaps, not kills
or closed findings.

## Historical Solid evidence

The initial implementation was exercised on TanStack/db
`5a30f27f1f04e45c30d8d0be30455f0058c7bb0a`, unchanged Solid 2 oracles,
seed 2541. The runtime was framework 0.0.8 with a private overlay of
`plan.mjs` and `check.mjs`; this predates the count/name review repairs.
All 2,658 baseline tests passed. One varying generated history was excluded
from judging under the existing nondeterminism rule.

Focused M25 was killed by `framework.solid.indexing-config >
output-indexing-eager/none`, under `hook output indexing`. Its first batch
selected 43 tests; the report charged 1.622 seconds. M23, which deletes
`untrack(collection)`, still timed out and is outside forced-condition
preference. The full 235-mutant run reported 138 killed and 97 open gaps:
82 timeouts, nine unreached, one indeterminate, two not-distinguished and
three crashes. Of 38 forced-condition mutants, 24 were killed and 14 timed
out. No claim that all Solid gaps are closed follows from this change.

The historical full phase took 1,348.6 seconds with two contexts and a
16 GiB heap. The old incomplete full log used different settings and ended
with OOM, so it is not a matched regression comparison. Only focused M25
supports the direct original before/after attribution.

## Rerun

Build first with the required dependency-verification environment variables.
Run all oracles through the gap CLI. For bounded component checks, use
`oracle-gaps/vitest.self.config.mjs`. For the full runner check, use
`oracle-gaps/vitest.config.mjs`; its existing end-to-end owner is expensive.
Select both changed production files:

```sh
export pnpm_config_verify_deps_before_run=false npm_config_verify_deps_before_run=false
pnpm --filter @tanstack/oracles build
node packages/oracles/oracle-gaps/index.mjs start --package packages/oracles \
  --config oracle-gaps/vitest.config.mjs \
  --source oracle-gaps/plan.mjs,oracle-gaps/check.mjs \
  --contexts 2 --seed 20261223 --out review-full
```

Use the printed pid/log with `oracle-gaps watch --log <log> --pid <pid>`.
The two production files stay on the selection; no owner list is narrowed.

## Reviewed source identities

Git blob identities below tie the record to the exact review repair.
Documentation-only commits do not change these production observations.

| File under `packages/oracles/oracle-gaps/`                 | Blob                                       |
| ---------------------------------------------------------- | ------------------------------------------ |
| `plan.mjs`                                                 | `7daf1be979d4ab6f99849fe61d063be58538735c` |
| `check.mjs`                                                | `1e45fe743f76a5d4307316a552264a58e3d1135e` |
| `gap-report-plan-oracle.property.test.mjs`                 | `dc8bda195ce3e747715eabaf351534c1d63a0a46` |
| `gap-report-plan-priority-oracle.property.test.mjs`        | `430f21c9146146d865091d7b5ee5dfe2f6667b20` |
| `gap-report-plan-cut-progress-oracle.property.test.mjs`    | `5541ff848cf18d000b44d005256f30c89f9e2d32` |
| `gap-report-plan-priority-wiring-oracle.property.test.mjs` | `4a46537caccae5e91054d295ac533d173ed32183` |
