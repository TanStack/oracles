# Public inventory and history coverage

## Review repairs and main integration, 21 December 2026

The original review head was `f24aab27bc8d54f0337291c9e8d8374583bd0963`.
Repairs through `bc29ad0b1c1c22982ac017b3ebbde2166c05cd15` include main at
`b4e17a4ce34d894c06c3c653e4fee2837f351c5e` (PR #484), merged as `d9439d42`.
The historical implementation evidence below does not describe complete
coverage of the repaired branch.

The public inventory, instrumentation parity and history-attribution laws
were strengthened with shared-source mapper/instrumenter/report histories,
typed and inferred values, BOMs, immediate union-return methods, module-local
global shadowing, every phase, overlapping tests, and closed/aborted nested
histories. Ordinary dispatch now has an owning law that checks inclusion and
seed coordinates through a controlled registrar. The built framework
registers its judge independently of the mutated source framework. Real
analysis-worker and capture-worker drivers supply receiving evidence.

The extended histories ran RED before their production fixes. The refused
nested-scope extension, for example, failed 39 of 72 recorder tests at
`bf71bf02`; its worker neighbor passed. Nineteen authored challenges later
rejected missing typed bodies, BOM offsets, union methods, lexical global
lookup, phase leakage, closed/aborted histories, dispatch coordinates, lost
capture site/outcome/row delivery, report evidence, pass selection and status.
Those nineteen kills predate the main merge; they are historical challenge
evidence, not a post-merge complete campaign.

Kyle Mathews (GitHub KyleAMathews), 2026-12-21, approved "no extra counted
mapper work (`work.ratio: 1`)". The two mapper owners enforce that comparison
against unchanged production on the same test. PR #484's separate ten-second
limit applies to a mutant's cumulative copy runtime. These repairs adopted
no new per-file elapsed-time threshold.

A deterministic independent sample used seed 20261221 and 256 histories per
family. The original/repaired failure counts were 193/0 for typed-value and
BOM joins, 164/0 for immediate union-return methods, 120/0 for module-level
global shadowing, and 256/0 for explicit phases outside the driver. In the
first family, inferred exports with a BOM failed 49/49 before repair, and
annotated exports without a BOM failed 79/79. These are shares of the finite
generated grammar, not estimates of real-world package prevalence.

| Combined-branch scope                                                        | Measured result                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Main merge, ten feature files                                                | 294 baseline tests pass. The later worker expansion adds 18 tests.                                                                                                                                                                                              |
| Main merge, upstream classify/copies/plan owners                             | 624 baseline tests pass (354/115/155).                                                                                                                                                                                                                          |
| `27473c95`, changed `oracle-property.ts` and `oracle-history.ts` lines       | Run `16a3844fac14`: 179 baseline tests pass, 57/57 mutants killed, zero gaps or production crashes.                                                                                                                                                             |
| `27473c95`, twelve changed CLI/instrumentation sources, feature owner config | Run `50f6e982805b`: all 294 baseline tests pass; 930 mutants, 754 killed, 74 time cuts, 11 unreached, five survivors and 86 uncovered in the selected owner set. Zero production crashes. The report has 90 gaps.                                               |
| `bc29ad0b`, complete `history-coverage.mjs`, feature owner config            | 39 worker tests and 72 recorder tests pass; 135 mutants, 122 killed and 13 time cuts.                                                                                                                                                                           |
| `bc29ad0b`, worker input challenges M2/M7/M15                                | Both owners pass; all three mutants killed by `worker evidence`.                                                                                                                                                                                                |
| `bc29ad0b`, direct mapper owner, `map-types.mjs:M57`                         | Removing the parameter name is rejected by `public input occurrences` in 0.077 seconds of copy runtime. The broad run had exhausted its limit before reaching this direct owner.                                                                                |
| `bc29ad0b`, Windows 11 ARM64                                                 | All 312 feature baseline tests pass. A separate native-child receiver run passes 24/25 tests, with differing traces in `determinism: constructed history: configured child context`; the three argument-refusal tests pass. The receiver result is provisional. |
| Combined branch, workspace and consumer                                      | Build, edited-file lint and workspace typecheck pass. Coverage off/on gives the same seven consumer mutant verdicts and retains 11 ordinary histories.                                                                                                          |

Every oracle run used the gap check. Heavy runs used two allocated Linux
cores. Reproduce the feature baseline after building with:

```sh
node packages/oracles/oracle-gaps/index.mjs start --package packages/oracles --config oracle-gaps/vitest.history-coverage.config.mjs --no-mutants --contexts 1 --seed 41 --out <out>
node packages/oracles/oracle-gaps/index.mjs watch --log <printed-log> --pid <printed-pid>
```

The broad run selected `analysis-thread.mjs`, `analysis.mjs`, `args.mjs`,
`capture-setup.mjs`, `check.mjs`, `coverage-report.mjs`,
`history-coverage.mjs`, `index.mjs`, `map-cli.mjs`, `map-types.mjs`, `map.mjs`
and `schemata.mjs`, under `oracle-gaps/`, with `--diff-base origin/main`,
`--contexts 2` and `--seed 41`. The framework run selected the two `src/`
files with the normal package config and the same changed-line restriction.

A real warm-cache witness reused ten units and retained all seven ordinary
history units and their complete entries/bodies/tests. A source-prefix edit
recomputed ten; edited warm and no-store cold results matched, with changed
body offsets. This is storage wiring evidence, not an owning-law substitute.

Remaining gaps prevent a readiness claim:

- #484 orders reaching tests within each owner file. Slow receiving files
  can exhaust the budget before fast direct owners run. The parameter-name
  experiment distinguishes an available assertion kill from a time cut. The
  final worker expansion retains all prior axes, seeds and runs, constructs
  unsupported inputs, and keeps unchanged dependency transforms warm. It
  closes some cuts but leaves thirteen recorder time cuts.
- Human-readable map output has ten unreached mutations and a survivor at
  `values.json`. Current child histories request JSON or help. The controlled
  map stop-file path and early-exit return value remain open (M505/M509).
- Three optional-access mutations in `implementationOf` survive
  (M76/M102/M106). Wrappers, aliases, declaration-only values and cycles did
  not distinguish them. No invalidity or closure is claimed.
- The 86 uncovered mutations are in surrounding check/analysis-thread,
  capture and entry orchestration in this feature-only selection. Other
  repository owners were outside that config. This count is neither kills
  nor proof that all 86 are globally unowned. Full receiving orchestration
  still lacks decisive owning evidence.
- Windows native-child determinism remains unresolved. Earlier missing-file
  observations and the current differing traces are retained as failures;
  intermittent passing runs do not close that finding.

At `69853457`, an opt-in driver diagnostic records raw receiving observations
without changing the check. A fresh Windows `--no-store` run then passed all
25 child and three refusal tests. The diagnostic retained 42 successful
child traces and no errors. That rerun supplies no cause for the preceding
failure and is not a repair or a readiness claim.

Checklist account: ORC-001/003 use recorded authorities and law prose;
ORC-002/009 use independent source specifications, marker identities and
history plans; ORC-004/013/015 retain grammar controls, boundary neighbors and
constructed reach; ORC-005/014 have real worker and consumer receiving paths,
with native OS signal delivery still outside controlled event histories;
ORC-006/007 have named calibrations and fixed/random campaigns, with assertion
kills separated from time cuts, survival and unreached paths; ORC-008/010
use per-test state and controlled lifecycle continuations while retaining
callback failures; ORC-011 adds the shared-source join and warm/cold relation;
ORC-012/016 have this pinned record and law-only oracle registration. No
applicable requirement is waived. The open paths above prevent a full-audit
claim.

## Historical original implementation evidence

Reviewed against `442421d` on main. The production change is `12f5ac3`. The entry and history design follows the public inventory and first-pass reach work requested by Kyle Mathews on 21 December 2026. The experiment on `feat/cartography-and-perf-oracles` at `9acedd0` supplied the questions and adversarial examples. This implementation uses the existing owner analysis, gap instrumentation, registration and evidence store.

## What the evidence means

A route is a subpath, condition path, target file and public spelling. A signature adds its overload position. A body is a source file and start offset within a build. These identities have different cardinalities. Two aliases can share one body, two methods called `get` can have distinct bodies, and declarations alone can describe no instrumented body.

A history belongs to one property, source, unit and draw. Each entry, argument observation, branch outcome, checkpoint or site belongs to a phase inside that history. The record keeps the first draw and its seed, total occurrences and distinct histories. Repeated calls in the same draw increment only the occurrence count. A later draw in a fixed-seed unit can use the random seed. Work after close or abort cannot contribute. Recording the checkpoint alone makes no assertion about what a comparison checks.

| Boundary          | Independent expectation and a way to break it                                                                                                                                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package discovery | For every generated manifest, the expected routes come from a table before writing any patterns. An exact exclusion can block a wildcard. Swapping condition order cannot merge aliases. The package contains an entry that would throw on import.                    |
| Checker           | For every generated public surface, operation identity and literal choices come from the input table and marker positions. Overloads share a body. Distinct receivers can have identical names. Removing a discriminator arm loses the choices belonging to that arm. |
| Entry probes      | For every call sequence, outcomes, work and native child source agree with the uninstrumented control. Substituting the same method name on another receiver must fail. Enabling a single baseline cannot turn probes on implicitly.                                  |
| History boundary  | For every phase and completion mode, entering the scope preserves the callback result and errors. Interleaved, delayed, aborted and out-of-history work tests attribution. Replacing an action with an observer changes the expected record.                          |
| Reduction         | For every combination of aliases, excluded tests and phases, only the matching file and offset receive evidence. Argument index separates two identically named fields. A read can remove a value from `unseen` while leaving it in `unseenInActions`.                |

## Reproduction

Build with `pnpm --filter @tanstack/oracles build`. From `packages/oracles`, run the installed API exercise with `node scripts/check-history-coverage.mjs --full`. Omit `--full` for the single-pass case. The fixture compares coverage on and off and checks the package with zero oracles before adding its owner.

For the focused gap checks, use `node oracle-gaps/index.mjs --package . --config oracle-gaps/vitest.fast-self.config.mjs --source <files> --contexts 1 --seed 41`. The framework helper uses the package's normal config. Use `--diff-base 442421d` when checking changed lines in existing modules. The counts below are separate focused selections. A broader owner set or a different revision can change the site numbers and the work required.

| Scope                                                              | Mutants caught | Selection                                                 |
| ------------------------------------------------------------------ | -------------: | --------------------------------------------------------- |
| `oracle-gaps/map.mjs`                                              |      226 / 226 | Package paths and entry resolution                        |
| `oracle-gaps/map-types.mjs`                                        |      161 / 161 | Public signatures, seed 20261221                          |
| `oracle-gaps/schemata.mjs`                                         |        57 / 57 | Changed entry probes                                      |
| `oracle-gaps/history-coverage.mjs,oracle-gaps/coverage-report.mjs` |      198 / 198 | Phase recording, finite values and join                   |
| `src/oracle-history.ts`                                            |        15 / 15 | History and phase helper                                  |
| `oracle-gaps/analysis.mjs,oracle-gaps/args.mjs`                    |          6 / 6 | Analysis M192, M193 and M269, arguments M217 through M219 |

The public scanner originally failed on a CommonJS function returning `arguments`. TypeScript can supply a rest parameter with no declaration. A regression fixture now checks the signature. The first reduced CLI campaign also let changes to the two analysis defaults survive. The coverage mode property now arms an already released daemon hold and checks both defaults along with the actual entry table.

The six new oracle files together passed 230 tests in a single baseline with coverage enabled (seed 41). The report counted 774 ordinary histories, 130 entered bodies and zero explicitly labeled action bodies. The consumer exercise had 15 baseline tests and 11 ordinary histories across all four sources. All seven production mutants were caught in both modes. The observer-only method had zero action hits. Import-only work and the unused callback had no driver hits. Packed consumers ran on Node 20 and 24. The sandbox refused daemon sockets, so the warm comparison used the session API and a cold CLI run after an edit.

## Limits of this review

The full local changed-line self-check was killed before completion. Its nested capture fixture exceeded 120 seconds in the generated unit with fixed seed 20261209. The same unit timed out on unchanged main in this environment. The focused framework run that included `oracle-property.ts` with just the new helper's owner reported 1,557 unlisted mutations, four in `ordinaryHistory`. The consumer exercises the dispatch paths. The focused counts above make no claim of full mutation coverage for the surrounding CLI or framework.

The mapping uses a fresh compiler program per request. Public aliases share descriptions within one scan. Evidence covers in-process bodies and shallow finite values. It cannot determine a dynamic caller's export spelling, establish joint coverage for a union, or certify that an assertion detects a missing callback. See the [command reference](../../packages/oracles/docs/reference/gap-check-and-replay.md).
