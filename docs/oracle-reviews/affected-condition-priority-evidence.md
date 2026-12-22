# Forced-condition test priority

Worktree branch: `fix/solid-mutant-out-of-time`, based on
`30ccd1cbecde855ea2954d48268aea583bdc03c1` (0.0.8).

## Diagnosis

The ten-second cutoff is `plan.mjs`'s cumulative `MUTANT_LIMIT_MS`, separate
from `--hang-limit`. A test below 100 ms contributes zero to coarse chunk
sizing while still consuming real execution time. In the saved Solid probe,
the first 745-test chunk contained 42.831 seconds of measured test work.

Baseline capture already distinguished reaching a line (`hits`) from changing
a condition under a particular mutant (`infected`). The planner used reach
without that effect evidence. Most early reaching tests did not change M25's
condition, while the later indexing histories did.

`cut.ran: 0` counted completed chunks, not completed tests. The unchanged
0.0.8 profile finished 145 tests inside M25's interrupted chunk. Collection
took about one second in its first conformance baseline, so the evidence did
not support startup consuming the entire limit before the first test.

## Contract

Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: within each
existing named/generated/determinism kind, try directly affected reaching
tests first and retain all other reaching tests as fallback. Either baseline
pass supplies evidence. Nondeterministic tests receive no preference. The
initial scope is `if-true` and `if-false`; other operators keep their sequence.
Coarse timing order, file-order ties, chunk thresholds, kill confirmation and
the cumulative ten-second mutant limit remain in force.

Permanent exclusion is unsafe for tests that share state: one history can
change the condition and a later history can detect the changed state without
changing its own condition. Separate batches also matter: sorting within one
batch is undone by Vitest's file order.

## Design grammar

The trigger is more than one model branch for the selection law. The
preservation relation is the approved law at the returned batch sequence,
under complete or missing baseline evidence. The model's prefix sums predict
chunk boundaries independently of the production accumulator.

- Test kind preserves named/generated/determinism precedence. A named
  fallback precedes an affected generated test.
- Baseline pass and mutant number distinguish evidence from either pass
  from another mutant's evidence. A second-pass-only change gets priority.
- Missing rows, absent infection fields and unchanged conditions retain
  fallback eligibility; they do not establish an effect.
- Nondeterminism prevents preference even when an affected row is present.
- Time and file index preserve coarse ordering, ties and accumulated chunk
  thresholds across the new phase boundary.
- Module-load reach preserves whole-file execution. Non-condition operators
  and calls without a mutant preserve the old sequence.
- The observation is every batch and selected key, so dropping a fallback,
  merging phases or duplicating a test changes it.

The production form partitions the existing kind groups into preferred and
fallback phases. The oracle uses ordered prefix sums. A stable sort without a
phase boundary does not satisfy the contract, because execution restores file
order inside the batch. The earlier hard-filtering design does not preserve
the fallback contract.

## RED and GREEN

Before production edits, the new priority oracle failed 18 of 62 checks on
the unchanged planner; the neighboring plan and copies oracles passed 270
checks. Failures included later affected histories, second-pass-only evidence,
coarse ties, thresholds and generated campaigns. The saved RED report is
`~/.cache/oracles-out-of-time/runner-red-clean/`.

After the implementation, an absent-infection-field history and varied mutant
numbers, all 342 checks pass across the priority, CLI wiring, existing plan and copies
oracles, with no nondeterministic tests. The CLI fixture runs the real gap
command against a tiny condition and observes a one-test first batch and a
killed forced-false mutant. Its enumerated determinism sample intentionally
contains only unaffected histories.

The planning feedback law enforces the existing ten-second budget as a
regression backstop. The CLI fixture has a 30-second process backstop.
Calibrations corrupt fallback retention, phase separation, budget completion
and the CLI's first selected batch.

## Validation

The changed JavaScript files pass ESLint and Prettier. Both new oracle files
pass the repository's TypeScript configuration for JavaScript inputs
(`allowJs`, without `checkJs`). The planner gap check kills all 215 generated mutants and the authored
hardcoded-number control, with zero gaps and zero uncovered mutants. The wiring check judges all five mutants on changed
lines in `check.mjs` (of 3,026 generated in the full file) and kills all five.
The latter is deliberately a partial run with `--diff-base 30ccd1cb`.

The first planner gap run exposed a missing history for an absent `infected`
field (`plan.mjs:M171`); the added `unrecorded` history kills it. The first
wiring run exposed omission of `nondeterministic` (`check.mjs:M2453`); the
fixture now changes one observation between fresh baseline evaluations and
asserts that this test was detected as nondeterministic. It stays outside
the preferred first batch. Both repairs strengthen the adopted law.

`plan.mjs:M155` changes the `if-true` operator check from `===` to `!==`,
removing preference for that forcing direction; `affected first` rejects it.
The integration rejects removal of the mutant or baseline evidence, as well
as omission of the nondeterministic set. Histories vary the selected mutant
number from 1 to 500, with a constructed case at 421. Both that history and
the CLI fixture reject the authored control replacing
`includes(mutant.number)` with `includes(25)`.

All 19 declared selection states are reached. Across the fixed and random
campaigns each has at least ten constructed entries; generated campaigns
also reach nearby combinations. The pure oracle completes in milliseconds;
the four-file baseline finishes in seconds.

A separate seeded probe generated 10,000 named-test plans with zero to 32
sub-100 ms tests, independent reach, first-pass/second-pass condition changes
and nondeterminism bits. The old planner mixes preferred tests and fallbacks
in 4,422 plans (44.22%); the new planner violates that separation in zero.
This measures that bounded generated domain, not the incidence in user suites.
The rerunnable local probe is
`~/.cache/oracles-out-of-time/priority-share-probe.mjs` (seed 20261222).

## Limits

Only forced conditions use the new preference. Other operator timeouts are
not addressed by this change. Baseline capture fidelity and cumulative
wall-clock accounting remain under their existing laws. The integration
fixture checks one real baseline-to-planner route; the pure planner oracle
covers both passes, missing evidence, nondeterminism, kinds and fallbacks.

## Rerun

Run heavy checks on Arca. Build first with the repository's required
`pnpm_config_verify_deps_before_run=false` and
`npm_config_verify_deps_before_run=false` exports. The targeted config is:

```js
export default {
  test: {
    root: new URL('../', import.meta.url).pathname,
    include: [
      'gap-report-plan-priority-oracle.property.test.mjs',
      'gap-report-plan-priority-cli-oracle.property.test.mjs',
      'gap-report-plan-oracle.property.test.mjs',
      'gap-report-copies-oracle.property.test.mjs',
    ],
    environment: 'node',
    coverage: { enabled: false },
    maxWorkers: 1,
  },
}
```

Save it as `packages/oracles/oracle-gaps/.scratch-priority-check/config.mjs`,
then create this authored regression control in
`packages/oracles/oracle-gaps/.scratch-priority-mutants/number.json`:

```json
{
  "id": "hardcoded-mutant-number",
  "source": "oracle-gaps/plan.mjs",
  "find": "includes(mutant.number)",
  "replace": "includes(25)",
  "intent": "Use M25 infection evidence for every selected mutant.",
  "author": "Codex, regression control for this change"
}
```

Run through the gap CLI:

```sh
node packages/oracles/oracle-gaps/index.mjs --package packages/oracles \
  --config oracle-gaps/.scratch-priority-check/config.mjs \
  --source oracle-gaps/plan.mjs \
  --mutants packages/oracles/oracle-gaps/.scratch-priority-mutants \
  --contexts 1 --seed 20261222 --out plan-report
node packages/oracles/oracle-gaps/index.mjs --package packages/oracles \
  --config oracle-gaps/.scratch-priority-check/config.mjs \
  --source oracle-gaps/check.mjs --diff-base 30ccd1cb \
  --contexts 1 --seed 20261222 --out wiring-report
```

## Solid reproduction

TanStack/db `5a30f27f1f04e45c30d8d0be30455f0058c7bb0a`, unchanged Solid 2
oracles, seed 2541, one context. The installed public framework remains
0.0.8; a private CLI copy overlays only `plan.mjs` and `check.mjs`.

All 2,658 baseline tests pass: 2,379 conformance, 6 persisted-demand coverage,
and 273 row-materialization tests. One random generated window-history test
varies between baseline passes and is excluded from judging mutants under
the existing rule.

M25 is killed by `framework.solid.indexing-config >
output-indexing-eager/none`, under `hook output indexing`. Its first batch
selects 43 tests and reaches the rejection after 30 passing tests. The report
charges 1.622 seconds; the profiled copy takes 3.053 seconds including its
other measured setup/collection work. The ten-second limit is unchanged.

M23 still times out at ten seconds. It deletes `untrack(collection)`, so the
forced-condition preference does not apply. The earlier 0.0.7 full run
completed its tests and reported `not-distinguished`; focused indexing,
throwing-input and lifecycle probes have not found a distinguishing history.
This change makes no claim that the call can be removed.

The full run judges all 235 mutants with two contexts and reuses the focused
run's baseline evidence. It reports 138 killed and 97 open gaps: 82 timeouts,
9 unreached mutations, one indeterminate survivor, two not-distinguished
survivors and three crashes. Of the 38 forced-condition mutations, 24 are
killed and 14 still time out. Prioritizing effect evidence fixes M25; it does
not guarantee that every preferred batch finishes within the time limit.

The completed survivor records are M150 (`&&` to `||`, indeterminate), M182
(optional chain removed, not-distinguished), and M204 (`throwFailure(current)`
deleted, not-distinguished). M133–M138, M140, M142 and M144 are unreached.
M218, M219 and M231 crash. The 82 timeouts include M23. No DB oracle was
changed, and none of these remaining gaps is closed by this runner change.

The full mutant phase takes 1,348.6 seconds. The combined install, build,
focused and full job completes in 2,401 seconds, using up to 10.59 GiB RSS.
It uses a 16 GiB V8 heap and a reservation of three cores and 24 GiB. This
configuration completes without OOM; the changed context count and heap
mean it does not isolate the original memory failure's cause.

Successful Arca runs are `oracles-priority-number-v2` (216 planner kills),
`oracles-priority-wiring-v4` (five wiring kills), and
`oracles-solid-priority-v2` (focused plus full Solid validation). The hosts
are pool-managed; no VM was created, extended or deleted for this work.
The complete reports are saved locally under
`~/.cache/oracles-out-of-time/priority-number-v2/`, `priority-v4/` and
`solid-priority-v2/`.

From the specified TanStack/db commit, rerun Solid with this checkout's built
CLI (or a private 0.0.8 CLI copy overlaying its two changed production files):

```sh
node "$ORACLES_CLI" --env-prefix TANSTACK_DB_ORACLE \
  --package packages/solid-db --source src/useLiveQuery.ts \
  --seed 2541 --contexts 2 --out priority-full
```

The framework and DB dependencies must be built first. To reproduce just
M23/M25, add `--only useLiveQuery.ts:M23,useLiveQuery.ts:M25 --contexts 1`.
