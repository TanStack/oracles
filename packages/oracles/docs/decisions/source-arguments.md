# Source arguments

This record preserves the experiment at the source snapshot and base named below.
Its hashes, test counts and mutation IDs describe that historical run; they do
not identify the current branch. Later parser and review repairs supersede
implementation details here. Current verification is recorded separately in
[review repairs](review-repairs.md).

Kyle Mathews approved these behaviors on 2026-12-01 in the feedback-design
conversation, then requested an oracle-first production fix:

- Every repeated `--source` contributes its paths.
- Existing comma lists and mixed repeated/comma forms remain supported.
- Every supplied path is validated; a later valid path cannot hide an earlier
  invalid path.
- Multiple names for the same canonical file select it once.

The new source-selection oracle models a set of logical file identities and
drives the actual parser with their different command spellings. Invalid-source
histories are judged by a separate refusal law. The existing broad static oracle
already covers malformed CLI arguments and refusal output; the added laws cover
the missing collection semantics. The accepted source order is not constrained.
Each campaign has a two-second timeout. No existing model or oracle is weakened.

The initial public probe reproduced last-value replacement, duplicate canonical
paths, a missing first path hidden by a valid second occurrence, and truncation
of an inline filename containing `=`. The original source-file feedback is in
the [experiment record](../../../../evals/workflow/EXPERIMENTS.md).

Before writing the new oracle, no design-grammar trigger fired: two laws, one
set model, a constant refusal model, and no existing model change. Existing
non-source parser promises are preserved; this change adopts no new rules for
other repeated flags.

The original report was the React Query hydration agent's 2026-11-25 feedback:
four repeated flags silently selected only the last file. The earlier
agent-session rounds tested instruction workarounds; this decision fixes the
CLI instead. No additional agent-session experiment was run for this change.

## Gap review and parts

The first nonprovisional gap run triggers the design-grammar card's three-gaps
rule for parseArgs and optionsOf. The preservation relation is the approved
source-selection and refusal laws; no existing model is simplified. Its parts
are occurrence groups (collect all inputs), logical identities (model the file
set), spellings (comma/inline/path aliases), filesystem files (decide validity),
and the selected set or refusal (the public checkpoint). Every part has a
constructed witness. The model has no state or dispatch branches to remove.

The run exposed a real missing witness: a bare --source at the very end differs
from one followed by another option. Both are now constructed. It also exposed
two newly introduced separator-boundary comparisons whose zero case is an empty
option name, not a source selection. Splitting on the first '=' through a
capturing split preserves the approved input semantics without those comparisons.

Ownership follows parseArgs into pre-existing option validation and native-addon
pool discovery. This source-specific oracle does not establish those other
contracts. Their reported gaps remain open; they are not source coverage or
closed kills. Extending their existing broad oracle is separate work, rather
than inventing unrelated promises to force this source-selection report to zero.

## Verification

The evidence directory is
`/Users/kyle.mathews/oracle-research/oracles-source-args/2026-12-01-_i00y7jj`.
Commands below run from the worktree root. `TMPDIR` was set to that directory's
`tmp/` so that the temporary parser fixtures stayed with the evidence.

```sh
pnpm --filter @tanstack/oracles build
node packages/oracles/oracle-gaps/index.mjs \
  --package packages/oracles --source oracle-gaps/args.mjs \
  --config vitest.source-args.config.mjs --seed 1 --contexts 2 \
  --mutants <evidence>/authored --out <evidence>/final-report
```

The build passed. The gap checks ran in the background with distinct logs and
recorded PIDs. The RED run completed before an attempted stop reached its PID;
it was not a stopped run. No bare Vitest run was used for this verification.

- **RED, unchanged parser:** 23 of 52 tests failed. The repeated-flag history
  reported `OracleViolation`, law `all source files once`, checkpoint
  `selection`. Mixed forms, duplicates, aliases, an inline filename with `=`,
  and hidden invalid paths also failed. See `logs/red.log` and `red-report/`.
  The test count includes framework units and calibrations; it is not a share
  of defective generated inputs.
- **Generated-input probe:** a separate, reproducible sample of 100 valid
  source invocations and 100 invalid-source invocations from the bounded
  grammar found selection failures on 86/100 and incorrect acceptance on
  32/100 with the original parser. The repaired parser had 0/100 failures in
  each sample. This sample used seed 20261201 with `fc.sample`; it is not the
  oracle campaign's stream or an estimate of downstream incidence.
  `sample-source-regressions.mjs` calls both parser versions on real files;
  `selection-sample.json` and `validation-sample.json` retain all inputs and
  outcomes. The original parser snapshot changes only relative import paths
  so it can load from the evidence directory.
- **GREEN, repaired parser:** the same 52 tests passed. After adding witnesses
  for a truly trailing missing value and a directory-link alias, the final
  focused run passed all 58 tests. The added histories strengthened the
  approved rules; neither the model nor the check was weakened.
- **Calibrations:** losing a source, returning a duplicate, and accepting an
  invalid source were each rejected by their named law. All three pass as
  calibration tests in the final baseline.
- **Work:** each campaign is bounded by a two-second timeout; the final
  aggregate unmutated file time was 3.0 seconds. The mutation run reports
  zero nondeterministic tests.

The parser collects source occurrences, expands every comma list, validates
and canonicalizes every path, then deduplicates the canonical results. Inline
options split at the first `=` so a filename's remaining `=` is preserved.
The shared parser also serves daemon requests; a real daemon integration run
was not part of this focused check. Repeated non-source options keep their
existing handling. No argument-parsing dependency was added.

### Deliberately broken implementations

All six authored regressions were rejected by registered law comparisons,
with no crash or timeout counted as a kill. They were written by the oracle's
author, so they are not an independent review.

| Authored regression                        | Distinguishing history                     | Law                   |
| ------------------------------------------ | ------------------------------------------ | --------------------- |
| Keep only the last `--source`              | Repeated flags for distinct files          | all source files once |
| Keep only the first comma-list member      | One list naming two files                  | all source files once |
| Omit deduplication                         | Repeat one file                            | all source files once |
| Return raw path spellings                  | Redundant path plus its canonical spelling | all source files once |
| Skip file validation                       | Missing file before a valid source         | every source is valid |
| Truncate an inline value at its second `=` | `--source=src/eq=ual.ts`                   | all source files once |

### Real CLI control

The CLI ran against a synthetic two-module package using:

```text
--source src/a.mjs --source ./src/a.mjs --source src/b.mjs
```

`cli-report/results.json` lists exactly `src/a.mjs` and `src/b.mjs`. Its baseline
passed 8 tests; all 8 mutants were law-killed, 4 from each file, with 0 gaps
and 0 unowned code. The fixture's Boolean contracts are wiring controls, not
claims about a downstream project's laws. No dependencies were installed.

### Reach

Counts below sum the first unmutated fixed-seed campaign's constructed and
100 generated histories from `final-report/test-output.log`. The random
campaign runs the same grammar and constructions separately. Reach categories
overlap, so these numbers are not a partition.

| Declared selection state | Histories entering it |
| ------------------------ | --------------------: |
| Repeated source flags    |                    72 |
| Comma list               |                    95 |
| Mixed forms              |                    39 |
| Duplicate files          |                    87 |
| Path aliases             |                    92 |
| Directory-link aliases   |                    29 |
| Inline values            |                    76 |
| Equals in a filename     |                    73 |
| Spaces in a filename     |                    70 |

| Declared invalid-source state   | Histories entering it |
| ------------------------------- | --------------------: |
| Missing file                    |                    15 |
| Directory                       |                    20 |
| Outside the package             |                    14 |
| Empty value                     |                    16 |
| Bare flag before another option |                    23 |
| Truly missing final value       |                    18 |

## Open gaps

The full focused mutation run produced 297 mutants: 291 operator mutants and
6 authored regressions. The laws killed 99 (93 operator, all 6 authored).
There are **198 open gaps**: 63 survived their comparisons and 135 were not
reached. No gaps were filtered out, and a limit does not close one.

| Function in args.mjs | Open gaps |
| -------------------- | --------: |
| parseArgs            |         6 |
| optionsOf            |        83 |
| outDirOf             |        18 |
| runName              |         3 |
| isOutside            |         2 |
| stampOf              |         1 |
| defaultPool          |        11 |
| walkPool             |        34 |
| decided              |         2 |
| locate               |        18 |
| holdsAddon           |         5 |
| isAddon              |        15 |

The report is a full run for this focused config, not a whole-parser coverage
claim. Representative open keys, all prefixed `oracle-gaps/args.mjs:`:

- `M6`: suppressing unknown-option detection still refuses the tested bare
  source flag through path validation. This oracle judges the source refusal,
  not the unknown-option message. A history with otherwise valid source paths
  and an unknown option is needed for that separate contract.
- `M13`: changing a Boolean flag's value is not observed by the source-set
  comparison. Metadata such as `daemon` needs its own observation and law.
- `M29` and `M30`: losing a refusal's output-directory attachment survives
  because this oracle records the refusal and fix, not its output path.
- `M158`: dropping the returned seed survives; the source set stays correct.
- `M199` and `M205`: directory-boundary alternatives in `isOutside` survive
  the tested path validation. The current outside-file witness is rejected,
  but these individual branches need additional distinguishing histories.
- `M209` onward includes unreached default-pool/cache/dependency discovery.
  This oracle supplies an explicit valid pool and does not judge discovery.

All 12 operator mutants in the source expansion/validation block and all
9 in `packagePath` were killed. That does not close the other keys above.
The recommended next scope is to give existing parser/refusal/default/pool
contracts focused owners and observations, after discussing that scope with
Kyle. The current task does not authorize new defaults, cost bounds or error
precedence rules to force the report to zero. The broad static oracle checks
many argument refusals, but has no literal ownership entry protecting this
parser in this focused mutation run.

## Self-review

This is a self-review against checklist v1, not an independent review.

- **ORC-001:** the two source laws cite Kyle's dated decision above; the
  session identifies Kyle Mathews. Forge identity was not independently
  queried. Bounds and other parser responsibilities are stated as limits.
- **ORC-002:** the model takes the set of logical file IDs; it imports no
  parser or path canonicalizer. Only the driver calls production.
- **ORC-003:** opening contract prose, grammar, model, driver and checkpoint
  comparison are separate. The promise is the returned set or refusal.
- **ORC-004:** reconstruction covers the reported repeated-flag error and
  retained comma syntax. Groups expose accumulation; repeated IDs expose
  deduplication; spellings expose canonicalization; inline, spaces and `=`
  expose token handling. Bounds are 1–4 groups of 1–4 IDs from four files.
  Invalid histories are separate: a missing-path fault is outside the valid
  selection grammar and is required by the refusal grammar. No filters shrink
  either grammar.
- **ORC-005:** `parseArgs` is called on real temporary files. The driver
  records the canonical source array without removing duplicates; sorting
  preserves the contract's freedom over order. Refusals and unexpected errors
  are distinct observations.
- **ORC-006:** three calibrated wrong answers and six law-killed regressions
  are recorded above. The remaining outcomes are openly reported gaps.
- **ORC-007:** seed 20261201 and random campaigns use the same grammar,
  driver, checks and budgets. RED's direct replay is in its saved report.
- **ORC-008 does not apply:** the model is a pure function of a complete
  invocation, with no state transitions or retained state.
- **ORC-009:** logical file IDs represent canonical files; occurrence groups
  represent repeated options. Argument spellings belong only to the driver.
- **ORC-010:** fixtures are removed in `finally`. Cleanup diagnostics are
  not separately aggregated; filesystem cleanup failure would fail a run.
- **ORC-011 does not apply:** no shared semantic classifier is used or
  concrete shared-model fault identified. Authored regressions challenge the
  check but are not independent second-author evidence.
- **ORC-012:** RED/GREEN, mutation totals, reach, limits and content hashes
  are recorded here for the uncommitted patch. Whole-parser readiness is not
  claimed while its other gaps remain.
- **ORC-013:** two distinct repeated flags distinguish accumulation from
  last-wins; one comma list remains accepted. Duplicate spellings distinguish
  a file set from an occurrence list; missing-then-valid distinguishes
  validating every path from validating only the last occurrence.
- **ORC-014 does not apply to a real-provider claim:** files are controlled
  local filesystem inputs; no external provider behavior is inferred.
- **ORC-015:** all 15 declared states have constructed histories and
  nonzero reach counts above; none depend on random reach alone.
- **ORC-016:** only the two `oracleProperty` calls register tests. There are
  no plain example tests or expected answers embedded in constructed inputs.

The new file is selected by the local fast script and the existing Linux and
Windows fast CI jobs. CI was not run remotely, and Windows behavior is unverified
locally. The focused config allows repeating its mutation check without running
the unrelated, slower gap-report suites. TypeScript checking does not apply to
the new `.mjs` files; lint and formatting results are recorded with the hashes.

## Reviewed snapshot and final checks

This record describes the uncommitted patch on branch
`codex/oracles-feedback-tweaks`, based on
`0175017bf0fbae54441bbf58474ebe2e330768d7`. No commit or publication was made.
The production, oracle and focused config were unchanged by final formatting
and match these SHA-256 values:

- `packages/oracles/oracle-gaps/args.mjs`: `e56ecc22d5d6dacaaa41c728870fbc4dcab7f84349264adce01ecbf8fc42e61d`
- `packages/oracles/oracle-gaps/gap-report-source-args-oracle.property.test.mjs`: `1fdd5af750a9566ff6ea992dfe3f5397f50bf21630e83b3c337a5863949d711d`
- `packages/oracles/vitest.source-args.config.mjs`: `723178df60dfa461d64cbd38defae728649e7b0a4fe9fcebf9502d8ca47bf88d`

The saved reports have these SHA-256 values:

- `final-report/results.json`: `5ef17fd988d0b1db198c397b84666b2c7c856087a7bc2d109f55272fbaa3eb93`
- `red-report/results.json`: `7d1f073f6122bcd423e66e304fb81f21d8e85d3e70f6e6f355fa88f35b33f185`
- `cli-report/results.json`: `6f324cc83700796da522c012bdc3d92518adf525a9430bb62a967872fb575f0c`

ESLint passed for `args.mjs`, the new oracle and its focused config. Prettier
passed for all files edited by this source repair, and `git diff --check`
passed. Listing tests through the existing gap-report config with the same
`gap-report-source-args` filter used by CI discovered all 58 tests. Listing
does not execute them; their passing evidence is the gap-check baseline above.
`verification-summary.json` in the evidence directory records the counts,
report identities and both selected CLI source files.
