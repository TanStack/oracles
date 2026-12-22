# Public inventory and history coverage

## Second review and Windows CI repairs, 21 December 2026

CodeRabbit review `6451000129` covered `642ce217a44faf1b44194586785bbf17a7f57378`.
The repaired production checkpoints are `debe2e22` and `09670eff`.
Main remains merged through `30ccd1cb`, including PR #484.
The sections below retain earlier evidence with its original scope.

### Preserved promises and repaired histories

The public-body grammar now distinguishes accessors from returned callables,
class declarations from expressions and wrappers, explicit from inherited
constructors, and concrete from abstract aliases. An accessor's own body
cannot stand for the callable it returns. The resolved class determines
inherited and abstract construction. Full public signatures and return text
remain observations. A new wrapped-class expectation initially used the wrong
TypeScript display name. Correcting that added expectation is a model repair,
not product RED, and removed no prior check or history.

Coverage entry access is hoisted and lazy, so an ESM peer can call an
instantiated export before its defining module evaluates. Eight real two-module
graphs vary evaluation order and callable form. The recorder captures its
finite-field primitives before user code replaces them. Count and throw
histories cover descriptors, own-property checks, proxy checks, JSON, String
and membership. The String assay restores only the outer gap harness's
operand formatter during `cmp`; real comparison, hits, mutation selection and
argument evaluation remain. The recorder still sees the replaced String.
A native Node assay and an authored String mutation check that distinction.
This does not repair the harness's separate operand-preview contract.

Report histories exclude both a test's full key and an exact owner-file key,
while retaining a similarly named neighboring file. Failures in either
unmutated pass mark coverage provisional and exclude that owner's rows.
A run that writes a report clears earlier coverage, including coverage-off
runs and early refusals with the same output directory. A reportless refusal
retains another run's files. The existing generic gap-report provisional
flag is separate: its second-pass-only behavior is not repaired here.

The worker owner observes raw returned sites independently of inventory.
A shared `analysisOptions` function directly owns coverage and holdability
selection on both Boolean axes. Real worker histories remain as receiving
evidence. Async Vitest discovery releases the test event loop, and its child
is terminated after each test. The existing deadline can now interrupt it.
No new elapsed-time threshold is added.

### RED, neighboring histories and generated shares

The extended oracles ran before their respective production repairs.
The first review-2 run failed artifact tests (2/11), cyclic imports (9/10),
file exclusions (3/151) and builtin recording (23/98). These counts include
calibration clean premises and are not input-prevalence measurements.
A later extension for second-pass failures failed 22/191 report tests.
After repair, the report, recorder and shared-source body files pass
191, 98 and 78 tests respectively.

A deterministic sample with seed 20261222 measured 194 failures before repair
and zero after repair among 256 public-body histories. It includes getters,
setters, wrapped and inherited class expressions, explicit constructors,
class declarations and abstract aliases. The native builtin assay failed
20 of its 24 cells before repair and zero after repair. These shares describe
the stated finite grammars, not package prevalence.

Windows CI run `50933727381`, job `157232510702`, used Node 24.8.0 x64 and a
CRLF checkout. A real Windows 11 ARM64 receiving run with Node 24.8.0
reproduced its exact mode (5/21), worker (22/39) and map-argument (4/11)
failures by using an 8.3 temporary root. JavaScript realpath retained
`C:\work\PR482-~2`, while native realpath returned the long directory name.
The CLI now canonicalizes its package root with the existing native path
helper. The mode and worker fixtures use the same canonical identity as
analysis and Vite caches. An owning package/entry/compiler × alias-root
property failed its two divergent-root selections before repair, then passed
all 20 tests in that file. The control retains the same selections when
JavaScript and native resolution agree.

A separate CRLF reproduction failed to load the map CLI oracle in Vite,
while native Node imported the same bin successfully. A Vite SSR assay on
macOS also distinguished LF success from CRLF hashbang parse failure.
The unchanged pure dispatcher now lives in `commands.mjs`, which the oracle
imports and owns. Native CLI children still exercise the original hashbang
entry. This is an oracle setup repair, not semantic RED.

### Verification at the repaired source

All oracle runs use the gap check. Final broad Linux and authored-challenge
runs each allocate two cores on a Linux worker. The broad run
selects every changed CLI source below, including the added ending,
command-dispatch and CI-partition modules. It does not use `--only`.

| Source checkpoint and selection                             | Result                                                                                                                                                                                    |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `09670eff`, full feature baseline, run `cec80704b4a6`       | All 668 tests in sixteen files pass, with zero nondeterministic tests.                                                                                                                    |
| Same source, seventeen changed CLI sources, same run        | 1035 mutants: 954 law kills, 81 scoped warnings, zero gaps or crashes. Six keys have time cuts, four already killed and two warnings.                                                     |
| Same source, quiet follow-up, run `964d61fcbebc`            | {'uncovered': 2, 'killed': 4}; 6 time cuts. Source, histories, seed and per-mutant budget unchanged.                                                                                      |
| Same source, original-defect challenges, run `7866b7aec645` | All sixteen authored mutations fail their intended laws.                                                                                                                                  |
| Same source, Windows Node 24.8.0 ARM64, run `f8f228b15e9c`  | All 668 tests pass with CRLF files and an actual 8.3 temporary root.                                                                                                                      |
| Same source, workspace and receiving checks                 | Build, lint, workspace typecheck, eight CI partitions, five e2e shards and path checks pass. The installed consumer retains eleven histories and all seven mutant verdicts in both modes. |
| Same source, reused-output and failed-owner CLI probes      | Coverage on creates the artifact; coverage off and report-writing refusal clear it. Either-pass failure yields provisional coverage and no credited body phases.                          |

The first authored review-2 run killed fourteen mutations and reported the
worker-mode mutation as uncovered. That result is not counted as fifteen
kills. The final challenge targets the same option construction inside its
new directly owned helper. Historical scoped runs are not summed as distinct
keys. Of 938 shared previously killed keys, 937 remain killed. The key `oracle-gaps/capture-setup.mjs#inTest:bool-flip:let inTest = false` remains unjudged under the unchanged budget. Keys that moved with extracted code are distinct and are not counted as shared.

The scoped warnings are 15 in `oracle-gaps/analysis-thread.mjs`, 7 in `oracle-gaps/capture-setup.mjs`, 54 in `oracle-gaps/check.mjs`, 5 in `oracle-gaps/index.mjs`. They describe only this selected owner set, not global ownership. The two time-cut warnings are `capture-setup.mjs#inTest` and `capture-setup.mjs#clocked`; both stop before all worker histories run. A second run on an idle worker reached the same limit and closed no additional gap. These keys remain unjudged by this selection.
No ownership list was narrowed. Complete CLI, worker-lifecycle and module
orchestration mutation coverage remains unproven. Windows receiving evidence
uses ARM64; CI supplies x64 evidence separately.

For the final broad check, use the feature config and `--diff-base origin/main`
with these package-relative sources:

```text
oracle-gaps/analysis-thread.mjs,oracle-gaps/analysis.mjs,oracle-gaps/args.mjs,oracle-gaps/capture-setup.mjs,oracle-gaps/check.mjs,oracle-gaps/commands.mjs,oracle-gaps/coverage-report.mjs,oracle-gaps/ending.mjs,scripts/pr-shards.mjs,oracle-gaps/history-coverage.mjs,oracle-gaps/index.mjs,oracle-gaps/map-cli.mjs,oracle-gaps/map-types.mjs,oracle-gaps/map.mjs,oracle-gaps/paths.mjs,oracle-gaps/plan.mjs,oracle-gaps/schemata.mjs
```

The earlier checklist account still applies. ORC-004/013/015 add the new
accessor/class, builtin, alias-root, cycle and exact-file neighbors.
ORC-005/014 distinguish controlled aliases and real Windows receiving paths.
ORC-006 keeps original-defect challenges separate from baseline RED and GREEN.
ORC-008/010 retain callback results, cleanup and directory ownership.
ORC-011 uses the independent native Node and same-source compiler assays.
ORC-012 records these exact checkpoints; ORC-016 remains law-only registration.
No prior law, checkpoint, ownership list or legal history was removed.
The model-change trigger was checked: the existing selection model is reused
unchanged, and public-body roles retain separate signature and body observations.
The recorded parts list is selection, root identity, declaration role, public
signature, implementation body, owner key, lifecycle and public observation.
Each added part has a distinguishing neighbor described above.

## First review repair checkpoint, 21 December 2026

The original review head was `f24aab27bc8d54f0337291c9e8d8374583bd0963`.
The first repair checkpoint is `e2c7646fdcd195f332055123d67924968bea8b85`.
The final partition-owner addition is `89a0f11d`.
It includes main through `30ccd1cb` and PR #484's per-mutant copy budget.
The historical sections below describe earlier checkpoints, not current failures.

The public inventory, clean-pass parity and history-attribution laws now
cover typed and inferred values, BOM offsets, immediate union-return
methods, module-local global shadowing, every phase, overlapping tests and
closed or aborted nested histories. Shared-source histories join the real
mapper, instrumenter and report. Ordinary dispatch has a direct owning law
for inclusion and all replay coordinates. The built framework registers
the judge independently of the mutated source framework.

Direct laws own coverage-pass selection, provisional status, report metadata,
worker request and result payloads, and CLI command selection. Real analysis
and capture workers, map children and the installed consumer supply receiving
evidence. The report comparison retains every test, event and witness field.
This follows AGENTS.md's division between owned decisions and one integration
run for wiring. It does not establish complete mutation coverage of the
surrounding CLI orchestration.

Kyle Mathews (GitHub KyleAMathews), 2026-12-21, approved no extra counted
mapper work (`work.ratio: 1`). Both mapper owners enforce that comparison
against unchanged production on the same test. PR #484's separate ten-second
limit applies to cumulative copy runtime per mutant. No per-file elapsed-time
threshold was adopted.

### Defect and neighbor evidence

The histories ran RED before their production repairs. Refused nested scopes,
for example, failed 39/72 recorder tests before repair. Nineteen historical
authored challenges rejected typed-body and BOM join loss, union omissions,
lexical global lookup, phase leakage, late histories, dispatch coordinates,
lost capture delivery, report evidence and first-pass decisions.

A deterministic sample used seed 20261221 and 256 histories per family.
Original/repaired failure counts were 193/0 for typed-value and BOM joins,
164/0 for immediate union-return methods, 120/0 for module-level global
shadowing and 256/0 for explicit phases outside the driver. In the first
family, inferred exports with a BOM failed 49/49 before repair, and annotated
exports without a BOM failed 79/79. These shares describe the finite grammar,
not the prevalence in packages outside it.

Windows receiving traces exposed two further causes. A native log could be
folded before capture startup initialized `inTest`. After that repair, reused
PID/counter log names could still retain old background events. Controlled
startup and reused-identity histories reproduced both defects before repair.
Startup state now precedes watcher installation. Each child log now receives
an OS-created directory. The allocation law also checks arbitrary binary
stale bytes, containment, writability and missing-parent errors. Both original
wrong designs fail authored challenges at the intended comparison.

Fast owner chunks now run across files in ready-cost order while preserving
each file's existing sequence and original owner order on ties. The extended
scheduler oracle failed 9/24 tests on concatenation, then passed all 24 after
repair. It rejected all 24 changed-line mutants without increasing the budget.
The final broad run has no time cuts.

### Final verification

All oracle runs used the gap check. Heavy Linux runs used two allocated cores.
The final CI partition check also caught the three new refusal-neighbor units
missing from the Linux and Windows shard lists. Adding each beside its existing
outside-source neighbor makes all eight partitions exact again. The five e2e
shards also partition their selected tests exactly.

| Checkpoint and selection                                                     | Result                                                                                                                                                       |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `9772bbc6`, fourteen changed CLI sources, feature owners, run `2a29b594a7db` | 963 mutants: 866 law kills, 97 uncovered warnings, zero gaps, timeouts or crashes.                                                                           |
| Metadata/result extraction, same sources and owners, run `3df41af180fd`      | 982 mutants: 903 law kills, 79 uncovered warnings, zero gaps, timeouts or crashes. All 866 shared keys previously killed remain killed.                      |
| `e2c7646f`, command-dispatch extraction, run `8aaef7a4aa4e`                  | 18 changed-line mutants: 13 law kills, including all ten selector mutants, and five orchestration warnings. Zero gaps or crashes.                            |
| `9772bbc6`, changed framework source, run `f6831fd531a1`                     | 179 tests across four owners pass. All 57 mutants rejected by history-coordinate or attribution laws. Framework source is unchanged at the final checkpoint. |
| Entry/shard selection before the new partition owner, run `509d4ca975c1`     | 43 changed-line mutants: 24 entry law kills, five entry wiring warnings and fourteen CI partition-data warnings. Zero gaps or crashes.                       |
| Final Linux feature baseline, run `601d635f7ef7`                             | All 530 tests across fourteen files pass.                                                                                                                    |
| Windows 11 ARM64                                                             | All 519 feature tests pass, then the eleven added partition tests pass. Another 34 native-child tests and three refusal tests pass.                          |
| `e2c7646f`, upstream classify/copies/plan/scheduler baseline                 | All 648 tests pass.                                                                                                                                          |
| Native startup and reused-log authored challenges, run `020e89eb3cf3`        | Both mutants rejected. All 34 receiver tests and twelve allocation tests pass.                                                                               |
| Final workspace and consumer                                                 | Build, changed-file lint and workspace typecheck pass. Coverage off/on retains the same seven mutant verdicts and eleven ordinary histories.                 |

The new partition owner rejects all fourteen partition-data mutants on Linux
(run `209e01c5bcbe`) and Windows (run `867000768521`). An authored mutant
that removes just one new history assignment also fails `exact membership`
(run `02b1b454f107`). It checks all eight published partitions against actual
Vitest-discovered names under both supported name joins, without prescribing
shard assignment or balance. Both missing and duplicate membership calibrations
fail the same law.

The metadata extraction campaign ran against the exact metadata/result source
later committed in `e2c7646f`. The subsequent changes were command dispatch
and release metadata. Its separate dispatch run and final combined Linux and
Windows baselines cover that integration. Counts from these selections must
not be summed as distinct mutant keys.

The 79 warnings are in the selected feature owner set: 55 in check
orchestration, thirteen in analysis-worker orchestration, six in capture
module/clock wiring and five in entry dispatch. They are not kills or proof
that every warned site is globally unowned. The broad report oracle outside
this config lists check, capture and entry files. The final dispatch extraction
retains five entry warnings while directly owning the selector. The final
entry/shard run also reports fourteen partition-data warnings: mutations drop
existing partition or shard containers around the six added names. The direct
CI partition checker first verified membership; the added property now owns it.
The new owning law subsequently rejects all fourteen on both platforms,
including the one-assignment authored challenge. The five entry wiring warnings
remain explicit coverage limits. No ownership
list was narrowed. Full orchestration mutation coverage remains unproven.

A real warm-cache witness reused ten units and retained all seven ordinary
history units with their complete entries/bodies/tests. A source-prefix edit
recomputed ten; edited warm and no-store cold results matched, with changed
body offsets. This establishes receiving/storage wiring, not an extra law.

### Reproduce

Build with `pnpm --filter @tanstack/oracles build`, then:

```sh
node packages/oracles/oracle-gaps/index.mjs start --package packages/oracles --config oracle-gaps/vitest.history-coverage.config.mjs --no-mutants --contexts 1 --seed 41 --out <out>
node packages/oracles/oracle-gaps/index.mjs watch --log <printed-log> --pid <printed-pid>
```

For the broad changed-line check, replace `--no-mutants` with
`--diff-base origin/main --contexts 2 --source` and these comma-separated
paths under the package:

```text
oracle-gaps/analysis-thread.mjs,oracle-gaps/analysis.mjs,oracle-gaps/args.mjs,oracle-gaps/capture-setup.mjs,oracle-gaps/check.mjs,oracle-gaps/coverage-report.mjs,oracle-gaps/history-coverage.mjs,oracle-gaps/index.mjs,oracle-gaps/map-cli.mjs,oracle-gaps/map-types.mjs,oracle-gaps/map.mjs,oracle-gaps/paths.mjs,oracle-gaps/plan.mjs,oracle-gaps/schemata.mjs
```

For framework evidence, use the normal package config with
`--source src/oracle-property.ts,src/oracle-history.ts --diff-base origin/main`.
Run the installed consumer after building with
`node packages/oracles/scripts/check-history-coverage.mjs --full`.

### Checklist account and limits

ORC-001/003 use recorded authorities and law prose. ORC-002/009 use independent
source specifications, marker identities and history plans. ORC-004/013/015
retain grammar controls, boundary neighbors and constructed reach.
ORC-005/014 use real worker and consumer receiving paths. Native OS signal
delivery and Windows x64 remain outside the controlled-signal/ARM64 evidence.
ORC-006/007 have calibrations and fixed/random campaigns, with assertion kills
kept separate from warnings and historical time cuts. ORC-008/010 use per-test
state and controlled continuations while preserving callback failures.
ORC-011 adds the shared-source join and warm/cold relation. ORC-012/016 have
this pinned record and law-only registration. No checklist requirement is
waived, and this is not a full orchestration-audit claim.

The model-change/design-grammar trigger fired for the scheduler. Its parts
are owner, next ready chunk, predecessor, baseline cost and original order.
Every part has a distinguishing history. The ready-chunk merge preserves
precedence that sorting all chunks could violate. Whole-file ordering cannot
prevent a slow tail from starving another file. Metadata and dispatch additions
strengthen observations without changing or simplifying an existing model.

Mapping remains shallow and compiler-static. Public aliases do not identify
the runtime spelling used. Bound parameters lose omitted/default distinctions.
Native children and alternate builds can lack body links. Per-field finite
reach does not establish joint input coverage or assertion sensitivity.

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
