# Probe scope: record only the probes a property binds (#475)

Current main integration: `ca869a6b`, merging main through `80e58a00`.
This includes receiving-runtime changes as well as documentation and version
metadata. The older `e4041cda` integration and its eleven-source totals below are
historical. The current client at `4c0a8aa0` adds the approved 240-second
run/close deadline, diagnostics, worker retirement and recovery. Oracle-only
follow-ups through `627aff91` keep malformed replies and cleanup inside the
checks and distinguish close context from receiving-run receipts. The native
timer probe and all thirteen authored deadline mutants pass. A complete current
automatic mutation aggregate and the fast framework feedback-budget claim
remain open. The PR is not ready.

Historical implementation base: `442421d` (origin/main, after #473). The branch is `fix/475-unbound-probe-determinism`: `f453311` (the fix), `d92a99a` (the review follow-up), and `97df657` (the second bound probe, and the maintainer's decision on the late-call form).

## Current feedback contract and validation

Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: run every authored
history and calibration exactly once, preserve required-state coverage and
bound calibration selection, run the existing generated seeds/runs/base
budgets once across the whole suite, and compile unchanged source once per
real Vitest session. File count is an implementation choice. The chosen host
is persistent real Vitest. This replaces the earlier per-share campaign and
controlled-host proposals below.

The current host uses `createVitest` from the installed `vitest/node` in a
separate Node worker. Vitest supplies collection, worker isolation, timers,
filtering and reporting. The custom clock, evaluator and `vi`/`expect` ports
are deleted. Receiving commands retain their complete parsed argument tail
and assignment environment. Source mutation context belongs to the current
request, independently of cached transformed source. RPC replies carry either
the real run result or the host error; native source-work cutoff 86 propagates.

`partitionFrameworkOptions` and `selectFrameworkPartition` retain authored
inputs and their calibration selectors and required states. One inventory
share receives the existing generated sample budget; the others receive zero
generated samples. Authored seeds and fixed/drawn base budgets are retained.
The generated determinism units still register in those other shares: this
removes repeated campaign samples, not all repeated generated operations.
`frameworkFilePartition` derives each share from the actual wrapper inventory,
including copied names used by the gap check, rather than hardcoded numbers.

The allocation/options and file-inventory check passes 50 baseline tests and
rejects **96/96 mutants through registered laws**, zero gaps
(`one-campaign-options4`, worktree after `7ae34f26`). The direct receiving
compilation check passes three tests: source versions `[0,0,1,1,0]` spend
`[1,1,2,2,3]` Vite transforms. Its mutation evidence is pending.

A repeated-request CLI witness exposed a stale transform when the same
receiving file changed on disk. Two of its three registered tests failed
before repair (`actor-source-rewrite-red`). The host now invalidates a
receiving file when its text changes; the same three tests pass afterward
(`actor-source-rewrite-green`). Unchanged text retains its Vite transforms.

The paired-probe grammar now permits simultaneous disagreements. The model
accepts a truthful report from any disagreeing bound probe without prescribing
priority. Eleven focused tests pass, including the earlier selected controls.
The unrelated-probe calibration passes with those histories (12 focused
tests). The real-CLI wiring has a separate id and calibration. Its first
determinism run exposed the new temporary directory names in rerun text;
normalizing the directory identity makes all three wiring tests pass. The
earlier isolated wiring refusal came from a scratch include pattern relative
to the wrong test directory. Correct `**/` patterns select it; no discovery
defect was demonstrated.

The completed combined `actor-current-check2` snapshot (`f54dccdb`) passes
285 selected tests twice in 44 owner files with zero nondeterminism. Across
ten changed source/helper files it judges 531 mutants (seven authored):
294 reproducible registered kills, 115 gaps, 115 uncovered warnings and seven
probe exclusions. The mutation phase takes 2085.4 seconds. This predates the
fast receiving witnesses and transport repair below. No complete current-tree
GREEN, closure or PR-readiness claim is made. The experiments below remain
evidence only for their named historical implementations.

## Log retention and direct source checks

Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: “Retain every
child console message in test-output.log, including messages outside tests.”
This replaces the proposed per-task buffer invariant. Buffering remains an
implementation choice; the raw output file is the observable promise.

A real child probe logs during setup, inside its test and during cleanup.
Before repair the custom reporter loses raw console messages; the new oracle
fails three of four tests. The reporter now forwards every message to the
raw output file separately from JSON test attribution. The API client carries
the gap runner's destination; real CLI children receive it too. The persistent
API and real CLI checks pass five tests. Three authored mutants recreate
missing forwarding, a lost request destination and a lost default gap path;
all three are registered `log retention` kills, with two reproducible passing
baselines (`child-log-authored-kills`).

A supplied parent variable omitted from a receiving environment exposed a
second defect: Vitest assigns `config.env` values into `process.env`, converting
undefined to the string `"undefined"`. The API oracle fails two of six tests
before repair. `receivingEnvironment` now deletes absent names in the isolated
host and returns only defined strings for Vitest. All six API tests pass;
66 seeded framework tests, including the previously failing seed-sharing
cases, pass too. The direct environment owner passes 15 tests and rejects
8/10 mutants in seconds. The two remaining keys delete requested parent names
before assigning them back; no minimum deletion count is promised, and these
are not claimed kills or closed gaps.

`createProbeWindow` and `recordProbe` now carry the bound/open/condition
recording decisions in an internal source module. The AsyncLocalStorage and
native Promise adapter are retained. The direct oracle predicts reached and
entered sets after every call and the late-bound obligation; the initial
record is open, empty and contains exactly the supplied bindings. It passes
21 tests and rejects **24/24 mutants**, zero gaps, with 0.2/0.1-second baselines
(`probe-window-factory-gaps`). This is deterministic source feedback, not a
claim that the full receiving campaign finishes in that time.

The complete earlier real-host snapshot passes **1,094/1,094 tests in 33
files**, baseline-only (`.prep-pr-486-actor-framework-all`). The gap report
records 280.8 seconds of unmutated workload, while managed job wall time
exceeded an hour. That snapshot predates the environment repair and direct
probe-window extraction, so it is not complete current-tree GREEN evidence.
The completed combined snapshot is reported above. A targeted follow-up
includes the fast public-binding and context witnesses but predates the latest
raw-log witness and transport repair. Complete current-tree validation and
gap closure remain open.

## Historical controlled-host repair after the 2026-12-22 decisions

The maintainer chose to repair the framework in this PR and merge `origin/main`.
The merge is `e29cb776`, including main's faster gap fixing and first-failure
support. This section supersedes the earlier routing and feedback limitations;
the earlier experiments below remain historical evidence at their named heads.

The fixture forwarded neither the host route nor its work observer. The
extended host-hook histories fail 4/4 on that behavior and pass 4/4 after
forwarding both observers. The outer oracle now uses the trusted build; the
source subject runs with the installed Vitest runner in a separate warm worker,
with an isolated module graph and controlled timers per receiving file. It
loads the gap check's selected source and explicit owning context. The model
and check do not use production results to predict a verdict.

Two pure functions carry deterministic feedback laws. `createSourceCompiler`
spends one transformation on a file's first request or changed source and none
on an unchanged request. `selectFrameworkPartition` preserves every authored
history and calibration, co-locates bound selectors, preserves all required
states, and bounds each file to `ceil(total / partitions)` histories of each
kind. The compiler oracle passes 34 tests and kills 12/12 mutants, with a
0.5-second warm baseline. The allocation oracle passes 25 tests and kills
54/54 mutants, with a 0.3-second warm baseline. No timeout is counted as a kill.

The original file's 909 tests are all retained. Shared definitions hold the
same grammar, model, driver and checks; 32 files register bounded shares with
the original ownership, fixed seed, runs, fixed bases and drawn bases. Generated
campaigns and their determinism units repeat in each share. Their fixed-seed
streams are identical; no additional input coverage is claimed for those
repeats. Unseeded campaigns may draw distinct histories across shares.
A separate receiving suite runs the same model and check through the real CLI.
Static collection before and after found no lost original framework test or
calibration; CI's shard partition check passes. Partitioning changes the outer
construction stream index, so this is preservation of the laws and grammar,
not a claim of identical sampled outer bases.

The complete split baseline passes **1,066/1,066 tests in 33 files** on Arca.
The gap report's unmutated workload is **10.9 seconds**, against the prior
140.9-second unsplit controlled file and historical 37-minute CLI file. The
controlled host preserves a native Date: faking it had exposed `ClockDate`
instead of the real host's `Date` diagnostic; the unchanged witness now passes.

The second bound probe now has agreeing, always-entered, never-entered and
unreached modes, plus selected fixed-history controls in both polarities.
Its new eight focused tests pass. Disagreement histories keep the first probe
agreeing, so they introduce no priority between simultaneous disagreements.
Selected second-probe controls use normal timing without the identity/consumed
plan port; those other combinations retain their first-probe witnesses.

The latest completed PR-line mutation check has 27 registered law kills and
one ten-second copy timeout (a reached-set write deletion); its prior run
contains a registered determinism kill. The final combined check is pending:
it includes every changed source file, both feedback helpers, the host hooks,
and seven authored per-call-site bound-argument mutants from the reviews.
The combined run completed provisionally: 221 mutants, 96 registered kills,
10 gaps and 108 uncovered warnings, with two failing timeout histories. It is
not a GREEN result. The new host/client/worker also need direct owning laws.
Their clock fidelity and receiving-premise coverage remain under review.

A follow-up separates immutable input declarations from the subject fixture,
so the outer no longer installs source hooks or source configuration. The
route-forwarding deletion now has a registered `host hooks` kill: three clean
baseline tests pass twice, and the selected mutant is killed with zero gaps in
that partial check. CI's two framework matrices and Vitest 5 default test job
now build the trusted package before collecting its oracles.

Six authored recording-site mutants were killed in the combined run; the
observation-corruption argument drop survived. Adding an applicability axis
under the existing calibration contract distinguishes it: the wrong answer
applies only where a selected input item requires a bound entry. Both new
campaign tests pass twice, and the previously surviving mutant is killed under
`calibration`, with zero gaps in that partial check. An absence neighbor remains.

The quantitative feedback laws and controlled-host contract are concrete local
proposals awaiting explicit maintainer approval. No final readiness or complete
gap-closure claim is made; nothing has been published.

Remaining observational limits are stated in the executable law: no history
flushes a fake queue inside another history, and no receiving checkpoint judges
a report arriving after its file finishes. These do not exempt a reported gap.

## Original implementation and evidence

### What changed

- A history's probe window holds the probes that the property's declared or measured states bind (`options.probes`), and records only those. A call of any other probe is ignored, also after the history ended (`src/oracle-property.ts#<module>`, `__oracleProbe`).
- Every path that records a history passes the bound probes: `runOne` (generated, fixed and constructed units, replays, forced controls), `repeatedRecord` (determinism), `runBoundCalibration`, and both `calibrationTests` paths.
- A late call of a bound probe is reported by an error thrown from a microtask, outside production's call, once per call. Before, the error was thrown at the call. So production's work does not unwind and a `catch` in production cannot hide it. The follow-up commit queues it on the real `queueMicrotask`, captured when the module loads, so a test that fakes `queueMicrotask` cannot drop the error or throw it inside another history.
- The determinism test compares the bound probe records as sets (`repeatedRecord` sorts them). Production already did this. `97df657` adds the self-oracle's first witness for it: before, each synthetic property bound one probe.

## Laws and authority

The owner is the framework self-oracle (`tests/oracle-property-self-oracle.test.ts`, property `self-oracle.framework`), laws `determinism` and `agreement`.

| Law                      | Statement                                                                                                                                                                                                                                                                                               | Authority                                                                                                                                                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `determinism`            | For every history, the determinism test compares the reach and the entry of the probes that the property's declared or measured states bind, as sets, and no others. So two runs that call the same bound probes in a different order agree. This holds also for a property inside an enclosing suite.  | Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-18, TanStack/oracles#475, for the scope. The set comparison: the `oracleProperty` header.                                                                                           |
| `agreement` (late calls) | For every bound probe call after its history ended, the run reports one uncaught error, thrown from a microtask. This holds also when the work that makes the call catches what it throws, and when that work fakes `queueMicrotask`. A probe that no state binds reports nothing when it arrives late. | The same decision for the unbound part. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-18: a bound probe called after its history ended is reported by an error thrown from a microtask, outside production's call, once per call. |

## Reach

Required states (`probeScopeStates`), each entered by a constructed history in both campaigns. Counts are from the GREEN runs of `d92a99a`, and of `97df657` for `bound-probe-order-unjudged` (fixed seed 1 / random seed):

| State                             | Constructed history                                        | Histories |
| --------------------------------- | ---------------------------------------------------------- | --------- |
| `unbound-probe-unjudged`          | probe scope: unbound noise, caught and faked late calls    | 2 / 2     |
| `late-probe-caught-reported`      | the same                                                   | 2 / 2     |
| `late-probe-faked-clock-reported` | the same                                                   | 2 / 2     |
| `bound-probe-noise-caught`        | probe scope: bound entry noise, also in an enclosing suite | 2 / 2     |
| `bound-probe-noise-nested-caught` | the same                                                   | 2 / 2     |
| `bound-probe-reach-caught`        | probe scope: bound reach noise                             | 2 / 2     |
| `bound-probe-order-unjudged`      | probe scope: bound probe order                             | 2 / 2     |

## Before and after

Focused command (from `packages/oracles`):

```sh
npx vitest --run --config vitest.oracle-framework.config.mjs --maxWorkers=2 -t '^self-oracle\.framework(?: | > )(?:(?:fixed seed 1|random seed): probe scope|fixed history: (?:the determinism test compares the probes|a probe no state binds|a probe called after|a late probe call is reported))'
```

- **RED, `f453311`'s oracle on `442421d` production:** 4 of 11 selected tests failed. Example: "child reported 0 late probe calls, owed 14 to 14" for `a late probe call is reported though the work that makes it catches the error`.
- **GREEN, `f453311`:** 11 of 11 passed. The neighboring framework units (152 tests) and the four other owner files (90 tests) passed.
- **RED, the follow-up's oracle on `f453311` production:** 3 of 12 failed: both campaigns of `probe scope: unbound noise, caught and faked late calls` and `fixed history: a late probe call is reported though its work fakes queueMicrotask`, each with "child reported 0 late probe calls, owed 4 to 4" (or "owed 14 to 14"). The faked `queueMicrotask` held the reports, and restoring the real timers dropped them.
- **GREEN, follow-up (`d92a99a`):** 12 of 12 focused tests passed. The whole self-oracle (`npx vitest --run --config vitest.oracle-framework.config.mjs`) passed 894 of 894 tests. The framework's generated campaigns (`fixed seed …: generated`, `random seed: generated`) passed with the widened draft grammar.

### The set comparison (`97df657`)

Production was already correct, so the RED for this law is a mutant: s1 records the probes in call order (`[...probes.reached]` and `[...probes.entered]`, without `.sort()`).

The focused command of `97df657` adds the new units:

```sh
npx vitest --run --config vitest.oracle-framework.config.mjs --maxWorkers=3 -t '^self-oracle\.framework(?: | > )(?:(?:fixed seed 1|random seed): probe scope|fixed history: (?:the determinism test compares|a probe no state binds|a probe called after|a late probe call is reported)|calibration: reject a determinism failure on reordered bound probes)'
```

- **RED, s1 on the self-oracle of `6b03ed0`:** It survives the whole self-oracle at `6b03ed0`: 894 of 894 tests pass, in 37 minutes. Each synthetic spec there binds one probe, so a record holds at most one probe.
- **GREEN, `97df657`:** 17 of 17 focused tests passed. The generated campaigns passed with `pairedProbe` in the draft grammar. The whole self-oracle: 900 of 900 tests passed (`npx vitest --run --config vitest.oracle-framework.config.mjs`), in 37 minutes.
- **Kill, s1 on the self-oracle of `97df657`:** 4 of 17 focused tests failed: both campaigns of `probe scope: bound probe order` and `fixed history: the determinism test compares bound probes as sets, whatever their call order`, each "run "determinism: fixed history: fixed-0" failed as determinism, owed pass", and the calibration `reject a determinism failure on reordered bound probes`, whose selected clean run failed under law `determinism`.

## Mutants

Each mutant replaced `src/oracle-property.ts` (or the fixture, for f1) for one focused run. The table records the kills of rounds 1 and 2. Every mutant was then derived again from `97df657`'s source and rerun with the focused command of `97df657`. Each one was still killed, at the comparison in the table (17 focused tests): s1, s2, s3 and m1 fail 4 tests each; m0, m2, m3, m5, m7 and m8 fail 3 each; m6 and f1 fail 2 each. On that source, m4 and m7 are the same text, and so are m3 and m9.

| Mutant               | Change                                                   | Result                                                                                                                                         |
| -------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| m1 (round 1)         | the old behavior (record every probe, throw at the call) | killed: late count and determinism                                                                                                             |
| m2 (round 1)         | record unbound probes                                    | killed: determinism, "failed as determinism, owed pass"                                                                                        |
| m3 (round 1)         | report late unbound calls                                | killed: "unexpected unhandled errors"                                                                                                          |
| m4 (round 1)         | throw at the call                                        | killed: "child reported 0 late probe calls"                                                                                                    |
| `f453311` production | look up `queueMicrotask` at the call                     | killed: the follow-up RED above                                                                                                                |
| m5                   | record the reach of unbound probes, not their entry      | killed: 3 tests, determinism "failed as determinism, owed pass"                                                                                |
| m6                   | drop `reached` from the determinism record               | killed: `probe scope: bound reach noise`, "passed as [], owed determinism"                                                                     |
| m7                   | throw at the call (on the follow-up)                     | killed: 3 tests, "child reported 0 late probe calls"                                                                                           |
| m8                   | drop the binding check                                   | killed: 3 tests, determinism                                                                                                                   |
| m9                   | report late unbound calls, record only bound ones        | killed: 3 tests, "unexpected unhandled errors: probe synthetic#noise …"                                                                        |
| f1 (fixture)         | the old nested gate `startsWith(`${id} > determinism`)`  | the self-oracle fails on correct production: "passed as [], owed determinism", in `probe scope: bound entry noise, also in an enclosing suite` |
| s1 (`97df657`)       | record the probes in call order (drop both sorts)        | killed: 4 tests, "failed as determinism, owed pass"; survives the self-oracle of `6b03ed0`                                                     |
| s2 (`97df657`)       | record `reached` in call order                           | killed: 4 tests, the same                                                                                                                      |
| s3 (`97df657`)       | record `entered` in call order                           | killed: 4 tests, the same                                                                                                                      |

## Gap check

`node packages/oracles/oracle-gaps/index.mjs --package packages/oracles --source src/oracle-property.ts --diff-base origin/main --seed 20261218` (run `c5ab63b00375`, on `f453311`): 25 of 1539 mutants are on changed lines, 0 gaps, and all 25 are uncovered warnings. That historical run used the default Vitest config, which excludes the framework self-oracle. The CLI recognizes its `oracleProperty` declaration and `owns` list regardless of filename; the correct selection needs `--config vitest.oracle-framework.config.mjs`. A filtered `--ordinary` run with the probe and determinism units was stopped after more than 19 minutes. The hand mutants above are supplemental evidence. They do not replace the required registered gap route.

## Limits

- The paired probe always agrees with `predict`, and no selector binds its forced controls. So a disagreement of a second bound probe, and its forced controls with a selected history, are not generated. The grammar allows a paired probe only beside a first probe and its `predict`.
- The faked-clock dimension fakes `queueMicrotask` inside the late work itself. A later history that fakes it and flushes the fake queue (the error thrown inside another history) is not generated. The fix covers it because the report never enters the fake queue.
- A late call that lands after its test file finished is not reported. The fixture's files wait 50 ms after their last test.
- A property that binds no probe reports no late call, so unawaited work that calls only unbound probes stays silent.

## Follow-up review, 2026-12-22

Reviewed head: `3ca040d19f4991dee1324c3e5a375c64b0d76c34`. The following evidence is separate from the historical runs above.

### Reporting and set-order decisions

Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: for every bound probe called after its history ends, report one Unhandled Rejection through a native Promise job outside production's call. This includes fake timers installed before package import. Production continues through the call, including a caller that catches its own exceptions. This replaces the earlier uncaught-exception form.

Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: the determinism test compares reached and entered bound probes as sets. Probe call order does not count.

A public-API probe installed `vi.useFakeTimers({ toFake: ['queueMicrotask'] })` before its first dynamic import, then registered a property with a measured bound probe. Every driver call scheduled a real timer that called the bound probe again after settlement. At `3ca040d1`, all 20 late calls continued, all 20 report callbacks remained fake-queued, and restoring real timers discarded them. Its 11 tests passed through the gap-check baseline. Moving the identical fake installation after import yielded 20 late errors and zero fake-queued callbacks. This measures 20 of 20 affected calls in the controlled before-import case, rather than a population frequency.

### Design grammar

Triggers: this work changes the existing model, the boundary already carries more than five laws, and the focused gap run reports more than three gaps in the probe handler. Preservation relation: keep the probe-scope and determinism laws at the existing run and child checkpoints, and revise only the reporting form according to the decision above. Unbound noise and bound-probe order remain implementation freedoms.

| Part                                 | Job                                                             | Distinguishing witness                                                   |
| ------------------------------------ | --------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Declared and measured probe bindings | Decide which calls the property judges                          | Bound `saw-0`/`saw-1` beside `noise`/`noise-reach`                       |
| Open or closed history               | Decide recording versus late reporting                          | Awaited probe call, then its unawaited timer callback                    |
| Reached and entered sets             | Distinguish absence, false condition, and true entry            | Bound presence noise, bound entry noise, reversed paired calls           |
| Fake installation order              | Distinguish a captured fake from a later replacement            | `preloadFake` beside `lateFaked` and the real-queue neighbor             |
| Caller catch                         | Show that reporting cannot interrupt or be caught by production | `lateCaught`                                                             |
| Unhandled event kinds                | Distinguish the adopted rejection from an exception             | Wrong-event-kind calibration                                             |
| Child verdicts and invocation logs   | Compare results and derive owed late-call counts independently  | The same history through campaign, fixed, replay, and calibration routes |

Import order adds an input dimension, not a model exception. It owes the same late-call count as the other schedules. The reporting-kind observation adds enforcement of the adopted event form. No seed, campaign budget, constructed history, or ownership entry is removed.

The considered forms were a load-captured queue with an early-import requirement, a native Promise job with the existing driver, and a separate probe-window module with fast laws. The first narrows import order and conflicts with the chosen decision. The second repairs the caller-facing report. The third remains relevant to the unresolved feedback and gap-routing defects. No model simplification or whole-boundary closure is claimed.

### Required gap route

A focused run at `3ca040d1` selected the owner with the framework config and the 17 probe-scope tests. The command used `--source src/oracle-property.ts --config <focused framework config> --diff-base origin/main --contexts 2 --seed 20261222`. Run `0c1228ae4d99` completed with 26 changed-line mutants, 26 gaps, zero registered law kills, and three production crashes. The initial baseline passed 17 tests. Its repeated baseline marked `fixed seed 1: probe scope: unbound noise, caught and faked late calls` nondeterministic. The other 883 tests were outside this focused selection.

The module-level probe-handler mutants M93–M101 were unreached. Mutant M684 (`recordGuarded`: replace `bound?.values()` with `undefined`) was not distinguished. M683 and several registration/calibration mutants produced unregistered kills. These results remain open. A passing ordinary run, an uncovered warning, a setup error, or a production crash does not close them. The subject-versus-harness routing needs investigation before this record can establish registered mutation coverage.

The existing full self-oracle takes 37 minutes in the historical run and permits ten minutes per history. No law enforces the repository's required seconds-scale feedback budget for it. The reporting repair does not close that design defect.

### Follow-up RED and GREEN

The extension adds `preloadFake` to the generated spec grammar. Its child installs the fake before its dynamic fixture import and restores real timers before registration. Its late-call obligation uses the existing model. A constructed history requires `late-probe-preload-clock-reported`, and a fixed history retains the reported case. The reporter now records Vitest's event kind, and the check requires `Unhandled Rejection` for each late bound-probe report. A calibration substitutes `Uncaught Exception` and must fail under `agreement`.

The unchanged production from `3ca040d1` fails 10 of 21 focused tests through the gap check, run with `--no-mutants`: the before-import histories lose their reports, and the other late histories report `Uncaught Exception` rather than the newly adopted rejection. One decisive message is `late probe reports used ["Uncaught Exception",...], owed Unhandled Rejection` at checkpoint `child`, law `agreement`. These are oracle violations, not setup failures.

Replacing the load-captured queue with a native Promise job makes the same 21 tests pass. The fixed-seed and random before-import constructed histories each enter `late-probe-preload-clock-reported` twice. The other selected histories preserve unbound silence, bound entry and presence comparison, paired-probe set order, caller catches, and fake-after-import reporting. The new wrong-event calibration passes by rejecting the substituted exception kind. Lint and the package typecheck also pass.

Both runs used a temporary framework config selecting the probe-scope constructed histories, the corresponding fixed histories, and the set-order/event-kind calibrations. The gap-check arguments were `--package packages/oracles --source src/oracle-property.ts --config <focused framework config> --no-mutants --contexts 2 --seed 20261222`. RED and GREEN are baseline evidence and the original implementation is the rejected wrong design. `--no-mutants` does not test mutation coverage, and these runs do not close the 26 gaps above.

### Checklist accounting for the follow-up

| Requirement                                | Outcome                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ORC-001, authority and limits              | The scope decision remains attributed to 2026-12-18. The 2026-12-22 decisions above supply the reporting form and set-order authority. The oracle's executable `limits` field still lacks the detailed coverage bounds below, so this item remains open.                                                                                                                                                            |
| ORC-002, independent judgment              | The model derives owed calls from invocation inputs, predicts verdicts from the synthetic spec, and compares observed event kinds with the adopted rejection form. It does not call the production probe collector.                                                                                                                                                                                                 |
| ORC-003, distinguishable responsibilities  | The law block and authority describe the revised report. The generated file controls import order, the fixture drives production, the reporter records event kinds, and the check judges them. The stale claim that only `saw-0` binds a probe is corrected. Coverage-limit documentation remains open under ORC-001.                                                                                               |
| ORC-004, grammar controls                  | `preloadFake` is a boolean input to the existing draft grammar and resolver. The constructed and fixed histories reconstruct the setup-file failure. Removing the dimension loses the before-import witness. Both values remain legal, including a property with no late bound call. Nonboolean values are outside the arbitrary's domain. Existing invalid-registration inputs retain their modeled load failures. |
| ORC-005, path and observation              | The child first fakes the actual Vitest queue, dynamically imports the actual fixture and source, restores timers, and runs the real registration and driver. Run and child checkpoints retain call counts, verdicts, and report kinds. The focused gap run nevertheless exposes unresolved subject-versus-harness routing.                                                                                         |
| ORC-006, calibration                       | The wrong-event-kind calibration rejects an exception where a rejection is owed. The original reporting implementation fails the extended oracle under `agreement`. This does not establish registered mutant coverage; the gap results stay open.                                                                                                                                                                  |
| ORC-007, campaigns and replay              | The new dimension uses the existing arbitrary, resolver, fixed seed 1, random campaign, and replay machinery. Both required campaigns pass the new constructed history. No budget or seed was reduced.                                                                                                                                                                                                              |
| ORC-008, stateful minimality               | No model state is added, removed, merged, or split. Import order is a history input and event kind is an observation. There is no new state to distinguish by a later continuation.                                                                                                                                                                                                                                 |
| ORC-009, vocabulary                        | `preloadFake` names the import-order input. `lateReportKinds` contains Vitest event types, rather than a new production state. Logical `saw-0` and `saw-1` retain the fixture's existing probe mapping.                                                                                                                                                                                                             |
| ORC-010, fidelity and cleanup              | The production call creates the original Error and reports that same Error outside its stack. The closed-window branch cannot update reached or entered records. The before-import fake is restored before registration, and the existing fixture retains its cleanup.                                                                                                                                              |
| ORC-011, second formulation                | The focused public-API probe independently counts production continuations and fake-queued reports. The self-oracle instead compares child invocation inputs, run errors, and event kinds. Both expose the before-import fault. No additional shared semantic fault was demonstrated.                                                                                                                               |
| ORC-012, versioned evidence                | This record preserves the decisions, parts list, RED, GREEN, reach, calibration, and open gap results for the reviewed source. It makes no whole-boundary closure claim.                                                                                                                                                                                                                                            |
| ORC-013, distinguishing boundary witnesses | Fake-before-import rejects a captured queue, while fake-after-import is its nearby passing case. Bound presence noise differs from a call already reaching the probe. Reversed paired bound calls distinguish sets from call-order records.                                                                                                                                                                         |
| ORC-014, controlled premise                | The child uses real Vitest fake timers before the actual package import, rather than a model of that fake. No claim of end-to-end backend transport behavior is added.                                                                                                                                                                                                                                              |
| ORC-015, required reach                    | The new before-import state is declared and constructed. Its fixed-seed and random constructed units each enter it twice. The fixed regression is additional evidence, not required reach.                                                                                                                                                                                                                          |
| ORC-016, law-only files                    | The added regression and constructed history use the existing property, model, driver, and check. The new calibration supplies a wrong trace. No ordinary test or concrete type assertion is added.                                                                                                                                                                                                                 |

### Remaining open work

- The required gap route still needs registered subject coverage. In the focused pre-fix run, the probe callback is unreached and mutations of framework registration can disrupt the judging harness instead. The new reporting repair does not claim to fix that infrastructure.
- The feedback loop still needs fast owned laws and an enforced seconds-scale budget. The current whole-file integration design does not provide them.
- The paired probe always agrees with its prediction and its forced controls have no selected history. The grammar does not flush a fake queue from a later history. Child files wait 50 ms for final late work, so reporting after their observation ends is not established. These coverage bounds are recorded here but are not yet stated in the oracle's executable `limits` field.
- The check now distinguishes rejection from exception, but there is no direct relative-order observation that rejects a Promise report delayed through a timer. That proposed timing witness remains an investigation, not a demonstrated survivor or an adopted extra checkpoint.

## Final integrated evidence

Reporting fix e806811c was merged with origin/main 30ccd1cb at e29cb776. The final code was linted and typechecked after integration. Run `.prep-pr-486-final` used that integrated code, the probe histories, the framework's generated campaigns, the event-kind/set-order calibrations, and main's first-failure witness. The baseline passed **32 tests**, with **876 tests outside the selection**. Both reproducibility passes passed, with **zero nondeterministic tests**. They took 124.6 and 124.4 seconds. This is focused validation, not a rerun of all 908 tests.

The gap phase selected **28 changed-line mutants from 1542 total mutants** and reported **28 gaps, zero registered law kills**: 17 unreached, four setup errors, four timeouts, two production crashes, and one indeterminate result. M912 replaces the clean `recordGuarded` call in `runBoundCalibration` with `undefined`; it has no changed test and remains indeterminate. The probe callback's M93–M104 sites remain unreached. These results block readiness and are not accepted as equivalent, closed, or excluded. The source-only focus is partial, so it makes no claim about all unselected source behavior.

The earlier fixed-seed nondeterminism did not recur in these two passes. Its cause was not established, so the record does not claim a diagnosed flake repair. The runtime reporting bug's RED and GREEN remain separate from this mutation result.

Reproduce the final selection from the repository root:

```sh
export pnpm_config_verify_deps_before_run=false npm_config_verify_deps_before_run=false
pnpm --filter @tanstack/oracles build
cat > packages/oracles/.scratch-prep-pr-486.config.mjs <<'CONFIG'
import config from './vitest.oracle-framework.config.mjs'
config.test.testNamePattern = '^self-oracle\\.framework(?: | > )(?:(?:fixed seed 1|random seed): (?:probe scope|generated)|fixed history: (?:the determinism test compares|a probe no state binds|a probe called after|a late probe call is reported|a campaign under the first-failure switch)|calibration: (?:reject a determinism failure on reordered bound probes|reject a late report with the wrong event kind))'
config.test.maxWorkers = 2
export default config
CONFIG
node packages/oracles/oracle-gaps/index.mjs start --package packages/oracles --source src/oracle-property.ts --config .scratch-prep-pr-486.config.mjs --diff-base origin/main --contexts 2 --seed 20261222
# Watch using the unique --log and --pid printed by start.
```

No ownership list, history budget, assertion, or oracle was weakened to obtain the passing baseline. The publication and CI-monitoring stages remain blocked by the open coverage and feedback-design findings.

### Fast public probe-binding witness

`framework-probe-binding-oracle.property.test.ts` exercises the real public source API through isolated real Vitest workers. It predicts every registered test name and result for agreeing bound calls, varying bound entry, and varying unbound entry. Two selected fixed controls and value-dependent observation/driver corruptions exercise the recording sites without allowing an unentered candidate to hide missing bindings.

The targeted `public-probe-binding-authored` gap run passes all nine tests twice (28.3s/27.7s reported workload), with zero nondeterminism, and kills all nine authored mutants through the registered `public probe scope` law: adapter-call deletion, bound-name loss, and all seven review recording-site argument drops. The mutation phase took 40.7s. Production is unchanged from `f54dccdb`; this strengthens enforcement of the adopted scope and determinism laws. It does not establish whole-source closure or seconds-scale bulk feedback. The combined current-check2 snapshot predates this oracle.

### Worker exit fidelity and short receiving owners

The client treated reply-port closure as a failure before receiving its
worker's exit event. A real failure/recovery probe showed exit 7 becoming a
generic “closed its request” error, while clone errors, native worker errors
and clean recoveries worked. The new owning transport oracle fails both exit
7 and exit 9 on unchanged production (two of seven tests). The client now
uses the worker's error/exit events: its protocol posts a reply before closing
the port, and a disappearing worker supplies a native lifecycle event.

The same seven tests pass after repair. An authored restoration of the old
close listener is killed through `transport fidelity`, with reproducible
16.1/16.9-second baselines and zero gaps in that partial check. A separate real
Node subprocess probe confirms the old client catches a generic error and
exits 0 for a host config `process.exit(86)`, while the repaired client exits 86. This subprocess probe is integration evidence, not a registered kill.

The fast context owner extracts the existing manifest/active/task requests
from the compound CLI witness and adds the reverse active-change order. Its
initial four-test baseline passes, including stale-task calibration; the
manifest-version extension below then strengthens it. The genuine CLI
comparison remains intact. Mutation coverage is pending.

The fast raw-log owner passes five tests and kills all four targeted automatic
reporter mutants through `log retention`: destination selection, dropped file
append and dropped standalone output. Its model checks raw text for messages
with and without task ids; buffering remains free. It observes actual file
bytes and the synchronous stdout write arguments. Real CLI/API witnesses
continue to cover forwarding into `test-output.log`.

### Rewritten source manifests

A real request sequence kept the same source-manifest path while supplying
versions `[0,1,0]`; the host executed `[0,0,0]`. The context oracle now adds a
constant-active-context rewrite sequence while retaining both unchanged-source
active-change orders. It fails one of five tests on the old path-only cache.
Session identity now includes the manifest contents. All five tests pass, and
the context/compilation check passes eight tests twice (22.0/19.9 seconds),
preserves unchanged receiving-file transform counts and kills the authored
path-only cache through `source context`. This is a targeted partial result.

The intermediate targeted `current-gaps3` snapshot closes 16 of 115 selected
gaps through registered laws and leaves 99 (67 timeout, 21 unreached, 11
survived). It predates raw-log, exit-code and manifest-version repairs. Five
of six selected core mutants are killed; the adapter's forced-false branch
still times out before its late-report witness. It is not a closure claim.

An attempted owner-free receiving driver fails its input precondition:
Node's immutable Worker environment data still supplies native gap context
when process environment variables are removed. No registered kill was
established for optional-owner M68/M69/M70 from `current-check2`. The failed
experiment is retained outside the suite; no hidden registry was altered,
no existing law or ownership entry narrowed, and no passing oracle disabled.
These native-context enforcement limitations remain reported separately from
ordinary standalone probes.

### Combined changed-core mutation result

The short late-call receiving witness waits for actual caller receipts and one
following event-loop turn. It covers bound calls with normal/pre-import-fake
setup and unbound calls under the pre-import fake, and compares rejection
counts, event types, caller catches and continuations. An enumerated public-API
property adds the absent bound-map path; an empty generated property would
still supply a Map and could not distinguish that case.

`fast-core-enumerated` selects the late, binding and pure-window owners
together. **38 tests pass twice** (21.1/18.1 seconds reported workload), with
zero nondeterminism. **54/54 mutants are registered law kills**, zero gaps:
45 automatic mutants on changed core lines plus all nine authored adapter,
binding and recording-site mutants. Mutation judging takes 137.8 seconds.
The formerly timed-out late-report branch and optional bound-map access are
both rejected. This strengthens the adopted laws without changing production.
It is changed-line evidence for `src/oracle-property.ts` and
`src/probe-window.ts`, not whole-file or whole-package closure. The broader
host/fixture Arca snapshot predates these last two oracle extensions.

### Complete short-context result observation

The existing real-host output promise is now checked in the short source
context witness too: status, signal, the normal empty error stream and a
planned direct-stdout marker are observed beside source values and native
tasks. This adds no receiving request and changes no production code.
`context-result-fields` passes five tests twice (11.6/10.9 seconds), with zero
nondeterminism, and rejects all three targeted automatic field-drop mutants
(signal, stdout, stderr) through `source context` in 5.1 seconds. The result
records confirm those actual mutated fields. The broader Arca snapshot
predates this observation extension.

The integrated build passes. ESLint passes all 63 changed code files with
zero warnings, Prettier passes 68 changed supported files, and package types,
full diff whitespace and shard consistency pass. The last changed context
oracle was separately linted and typechecked again. An AST preservation audit
retains all original named entries and symbolic groups for authored histories,
calibrations and states, plus runs 3, bases 1, drawnBases 1 and fixedSeeds [1].
This checks retained definitions and settings, not identical invocation traces
after the approved one-campaign change.

### Failing receiving-result neighbor

The short context oracle retains every prior source/context sequence and adds
one request whose receiving test prints its source values and then throws a
known Error. Its model expects status 1, the exact test name/state/message,
zero file/unhandled errors, current native ownership and preserved output.
`context-failed-status` passes **six tests twice** (13.7/13.2 seconds), with
zero nondeterminism, and rejects all four targeted automatic runtime mutants
(status calculation plus dropped signal/stdout/stderr) through `source
context` in 4.8 seconds. This strengthens the existing real-host result/error
promise and changes no production source. The broader Arca snapshot predates
these last observation/history extensions.

## Latest broader snapshot and remaining boundary

`current-check5` (run `23600459de85`) includes eleven source/input/helper files,
48 owner files and eleven authored mutants. All **311 selected tests pass
twice** (34.4/34.5 seconds reported workload), with zero nondeterminism.
Of **546 mutants**, **309 are reproducible registered law kills**, **102 are
gaps**, **128 are uncovered warnings**, and seven probe-code mutations are
excluded. Mutation judging takes 2627.9 seconds. The 102 gaps are 84 timeouts,
13 survivors and five unreached edits. None is called a kill or removed by
changing an ownership list. The uncovered warnings are 115 fixture sites and
13 shared-input sites.

The snapshot uses the production sources now retained after `56eed285` but
predates the last receiving-oracle extensions. Later checks on unchanged
subject source reject six of its gap keys: the late-report branch and absent
bound map in the combined 54/54 core result, and the status/signal/stdout/stderr
mutations in the six-test context result. This is a cross-report disposition,
not a fresh combined run or a claimed new aggregate gap count. Ninety-six
other keys are not closed by these results.

Remaining boundaries include native owner metadata inherited through immutable
Worker environment data, worker failure/recovery and shutdown paths, host
options whose receiving distinctions are not yet observed, the allowed
environment-deletion order alternatives, and unowned fixture/shared-input
behavior. Complete host mutation closure and seconds-scale bulk feedback have
not been established. The historical whole-suite baseline is still an older
snapshot; no current whole-suite or CI claim is made.

### Open host error form

A real global setup that does `throw null` is rejected by the installed Vitest
API with `null`; the host rejects it with `Error('null')`. The same difference
holds for `undefined` and a thrown string. This is a different path from the
previous initial-config probe, where Vitest itself creates a TypeError.

A caller can distinguish the two outcomes with `error === null` versus
`error.message`. The current “preserve errors” authority does not expressly
settle primitive rejection values versus Error normalization at the host
transport boundary. The maintainer has been shown the real caller example;
no new policy or oracle expectation is adopted while that question is open.
PR publication and CI monitoring remain blocked by the unresolved evaluation.

### Adopted host failure diagnostics

Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: “Every host failure appears directly in the agent’s failure output with the operation, relevant config/test paths, and original thrown value; original stack and cause are retained when available, and missing source information is stated explicitly”. This settles the preceding error-form question through diagnostic evidence; exact primitive rejection identity is not a separate requirement. The oracle will judge directly printable output, including ordinary Error causes and setup primitives, with request context and no invented source location. Implementation and RED/GREEN evidence follow below.

### Diagnostic reporting evidence

At the diagnostic repair atop `2d12ccc9`, the new real receiving oracle is
RED on all five original setup throws (seven tests including framework units):
null, undefined, a string, an object and an Error with nested causes. A second
RED exposes two preparation failures that still lack request context after
the first transport repair. The formatter now retains operation, selected or
default config, test paths and full inspected original evidence before sending
the worker reply. Native worker/cloning failures and request preparation use
the same diagnostics. Exits retain their code and state that no original stack
is available. Original evidence is retained in printable text; primitive
rejection identity and a reconstructed structured cause property are free.

The pure helper oracle enumerates twelve value/error shapes across eight
request contexts: primitives, objects, deep data, custom inspectors, original
Error/cause stacks, empty/missing stacks, long strings and arrays; both CLI
config spellings/defaults, repeated options, shutdown and test-list sizes.
It passes 98 tests twice and rejects **37/37 automatic mutants**, zero gaps
(`failure-message-gaps2`, `3fe0dfa9c740`). The combined real setup/preparation,
API, transport/recovery and helper check passes **120 tests twice**, zero
nondeterminism, and rejects all **four authored loss mutants** through
registered laws (`diagnostics-authored`, `b0cccdc0e179`). Baseline workload is
16.3/15.1 seconds; mutation judging takes 175.6 seconds. The latter check is
partial to those mutants, not complete host or bulk-feedback closure.

The design-grammar parts are request operation, relevant source paths,
original thrown evidence and the missing-source marker. The model predicts
required evidence from inputs and accepts formatting freedom. Driver failures
are observations. Temporary input directories are consistently normalized;
local validation traces omit changing external caller frames while keeping
every originating client frame. Real setup stacks and pure authored stacks
retain their source evidence. No prior ownership, history or calibration was
removed. Preparation and transport have separate catches, avoiding a redundant
error-marker class and duplicate wrapping.

Checklist v1 for this bounded extension: ORC-001 names the exact 2026-12-23
authority and finite limits; ORC-002 predicts evidence independently; ORC-003
keeps law prose beside separate driver/model/check parts; ORC-005 uses real
host rejections and the formatter's returned diagnostic; ORC-006 has named
trace calibrations and registered automatic/authored kills; ORC-009 uses
production request/error terms with explicit temporary-path abstraction;
ORC-010 awaits cleanup and distinguishes cleanup errors; ORC-012 records RED,
GREEN, mutants and limits here; ORC-013 distinguishes null versus a sourced
nested Error and selected versus default config paths; ORC-014 uses installed
real Vitest setups as receiving witnesses; ORC-016 registers only laws.
ORC-004, ORC-007 and ORC-015's generated-property obligations do not apply to
these finite enumerations, which claim no random grammar coverage. ORC-008
does not apply to the stateless model. No additional second-formulation fault
was raised for this extension under ORC-011; the earlier native API probes
remain independent evidence of the lost original source/cause.

A broader check over the formatter, client and worker is queued on Arca.
The earlier whole-framework gaps and uncovered warnings remain open. This
repair does not establish whole-suite Green, complete host mutation closure
or seconds-scale bulk feedback. Nothing has been pushed.

The final diagnostic files pass build, lint with zero warnings, formatting,
package typechecking, eight-partition shard consistency and whitespace checks.
After distinguishing cleanup diagnostics, the nine receiving/preparation tests
pass again through the gap check. This changes no production source after the
combined authored-mutant result.

### Completed diagnostic-host snapshot and empty-reply receiving witness

Arca run `d4e3e6636b5c` completes with all **120 baseline tests passing**,
zero nondeterminism. It judges **166 mutants** across the formatter, client
and worker against four selected owners: **114 registered kills**, **52 gaps**
(26 timeout, 14 survived, 12 unreached), and zero production crashes. Mutation
judging takes 475.046 seconds. Exit 0 means the check completed, not closure.
This three-source report supersedes its queued status above. It does not
include every other existing host owner or establish whole-framework Green.

A subsequent real Node/Vitest probe installs a parentPort listener from config
or global setup. A warm request succeeds; the next can publish an empty reply
before Vitest's result. The host correctly reports its missing-result failure,
actual config/test paths and absent original source. The new protocol oracle
retains that guard and varies explicit config, shared/default config and
isolated/default config, with a healthy two-request neighbor and a missing-
context calibration. Six tests pass twice, zero nondeterminism, and all
**seven missing-result mutants** are registered `reply fidelity` kills
(`empty-reply-gaps`, `a75ffd9616e1`). Baseline workload is 19.1/19.1 seconds;
mutation judging takes 14.4 seconds. This is targeted later evidence, not a
fresh aggregate gap total. Production is unchanged for that extension.

The preparation diagnostic's explicit `config: undefined` field is removed
because only the helper's destructured value is read; property presence has
no owner-visible checkpoint. The helper's input type now says config is
optional. No internal hasOwn invariant is added. The existing compilation law
now lists client and worker alongside runtime, since fresh host/session
creation also spends compilation. Its inputs, model and check are unchanged.
A combined check includes all existing self-oracle owners of the three changed
sources and the four authored mutants. It is running on managed arcapool-7;
no manual VM lifecycle or deadline action was needed. Earlier framework
gaps, uncovered design and bulk timing remain open; nothing is pushed.

### Expanded-owner result and fast cold-failure coverage

The completed expanded-owner report `3b565266bbb4` passes **172 baseline tests
twice**, zero nondeterminism. It judges **165 mutants**, with **124 registered
kills** and **41 gaps** (32 timeout, seven survived, two unreached), in
788.421 seconds of mutation judging. Ten owner files execute; sixteen are
discovered. This supersedes its running status above. It establishes no
whole-framework or complete host closure.

The cold-failure owner then covers clone, invalid-prefix and actual CLI-parser
failures before a receiving test runs. Native structuredClone and installed
parseCLI supply independent original error references. An initial unknown-flag
probe did not reach a CLI failure, because parseCLI accepts unknown options;
the validated `--api=x --api.port=1` case produces the same TypeError in both
the reference and host. This failed probe premise is not counted as a defect
or a kill.

A repeated twelve-request CLI-error probe has no warnings on the baseline.
Removing either worker unsubscribe preserves all twelve errors but adds a
Node MaxListenersExceededWarning. The cold owner compares warnings with the
same native reference sequence, reusing the existing receiving-warning law.
It adds no private listener-count or buffer invariant. One of the five authored
histories exposes each of these two mutations; that is an adversarial bounded
enumeration, not a user-input frequency estimate. Warnings still reach stderr
and the gap output log. Event-loop turns drain the warning receipts without
wall-clock delays or a fake clock.

`cold-warning-gaps` (`e8f583adb364`) passes **seven tests twice** in
**4.6/4.5 seconds**, zero nondeterminism, and rejects all **seven targeted
automatic mutants** through registered `cold failure diagnostics`, zero gaps.
They cover request context loss, discarded error replies, the empty-worker
close guard, the cold-runner guard, both unsubscriptions and the complete
reply cleanup call. Mutation judging takes 13.5 seconds. Production is
unchanged for this extension. This targeted result is not a new aggregate gap
count. A fresh combined check includes all previous owners and this cold owner
to verify the complete selected source set; other framework gaps remain open.

### Completed cold-owner combination and active-host transition

`88e4c0d85bc4` passes **179 baseline tests twice**, zero nondeterminism, and
judges 165 mutants across the formatter/client/worker: **131 registered kills**,
**34 gaps** (25 timeout, seven survived, two unreached). Mutation judging takes
670.935 seconds. The seven cold-owner kills survive combination. This is the
latest complete three-source snapshot, not a whole-framework result.

Real overlapping-close probes then warm an old host and wait on its actual
Vitest global teardown's loopback-socket receipt. A replacement runs before
the old teardown is released to throw or exit 7. Both probes preserve new-host
versions `[0,1,1,0]` with transform counts `[1,2,2,3]`. The receiving oracle
uses the shorter `[0,1]` sequence; the existing compilation oracle retains
its full repeated/restored sequence. `closing-isolation-gaps` (`2ce1cde350c0`)
passes four tests twice and rejects both old-host unconditional-clearing
mutants and both skipped-close calls. Its baseline workload is 23.9/17.4
seconds; mutation judging is 13.1 seconds. This receiving witness has real
host cost and is not described as a few-second pure check.

The refactor groups worker and owning scope as one active host and extracts
`retainActiveHost`. Its model uses authored presence/identity relationships
and rebuilds distinct opaque objects with identical fields. It preserves
worker identity and opaque scope, allowing a fresh container object. No new
state, fallback, threshold, callback order or internal resource-count law is
adopted. The original paired assignments were synchronous, so no callback
could observe a partial worker/scope update. The same real receiving oracle
passes after extraction; `9020431d5ffe` rejects two authored client-adapter
regressions through `closing isolation`.

The direct active-host oracle passes **15 tests twice** in 0.2/0.1 seconds and
rejects **six mutants** (three automatic, three authored), zero gaps and zero
nondeterminism (`c0b87422deff`). The authored neighbors cover structural
identity, retaining a failed host and losing the replacement's owning scope.
Mutation judging takes 0.6 seconds. Absent, current-failed and old-failed states
are required by construction; full string scopes are forwarded unchanged.
The real closing-host oracle supplies the receiving premise.

### Actual native-owner handoff

A file-owned actor, using the framework suite's before/after-all lifetime,
warms before named requests. Real Vitest global setup reads the host worker's
actual native bootstrap owner; the driver independently reads the caller's
real native context without changing it. Every selected case recreates the
starting actor. Temporary files are per drive and the final actor is closed.

The first version recorded raw task ids containing process/thread/log ids.
All four tests passed but were nondeterministic between baseline passes and
therefore judged nothing. No earlier survival is treated as closure or proof
that the witness could not distinguish ownership. Raw diagnostic receipts
showed the real stale-worker mismatch. The driver now consistently renames
only the caller identity while preserving null and other-owner distinctions.
No raw incidental id is promised output; no expectation was changed to match
production. Temporary debugging and local absolute paths were removed.

`bootstrap-owner-normalized-gaps` (`a194dd4b7a70`) passes **four tests twice**
in 4.0/3.7 seconds, zero nondeterminism, and rejects both authored lost-owner
and reused-previous-owner regressions through registered `bootstrap ownership`.
Mutation judging takes 1.5 seconds. Native metadata absence remains a witness
boundary: it is accepted outside gap checks and is not fabricated inside an
owning task. The earlier metadata-absence probes remain unsuccessful drivers.

The unchanged direct command oracle moves to the `self-oracle-0-command`
filename so existing lexical owner ordering reaches this cheap parser law
before slower receiving files. Its laws, histories, runs, fixed seed,
calibrations and ownership are byte-for-byte unchanged. No scheduler rule or
mutant timeout changes. The next full selected-source check includes the new
state helper, formatter, client and worker, all prior owners, and eleven
authored mutants. Earlier whole-framework gaps and timing remain open.

### Completed active-host combined check

At `3f8ad5c4`, run `81e0c27e1ae1` passes **202 baseline tests twice**, with
zero nondeterminism. It judges 174 mutants: **140 registered kills** and
**34 open gaps** (29 timeout, four survived, one unreached). All eleven
authored mutants are registered kills, including the old-host clearing
adapters and real native-owner regressions. The mutation phase takes
1453.602 seconds. This checks the four selected host-state, diagnostic,
client and worker sources, not the whole framework.

The earlier three-source run and this run share 143 keys. Three previously
open common keys are now killed, while five earlier kills now time out.
Additional receiving histories therefore have a measured cost within the
unchanged ten-second mutant allowance. Focused sensitivity does not prove
that the combined feedback loop can reach the same verdict in time. Whole
framework timing, other changed-source gaps and uncovered design remain open.

### Direct native-worker RPC evidence

The existing internal `request` function is exported without changing its body
or callers. A new owner exercises that actual function through real Node
Workers and MessagePorts: result data, reported errors, clone failures, thrown
Errors with causes, thrown null, exits 7/9 and twelve repeated reported errors.
It compares the result/evidence and actual Node warnings; no private listener
or buffer count becomes contractual. Real Vitest receiving owners remain.

`native-rpc-gaps4` (`6a6bbb6b3039`) passes **10 tests twice** in 1.0/0.8
seconds, zero nondeterminism. It reports **27 registered kills**: 14 under
`native RPC fidelity`, and 13 under the framework's built-in `no progress`
law. Those are distinct kinds of rejection, not 27 semantic assertions. The
mutation phase takes 22.89 seconds. Ten listed request mutants remain open
(nine survived, one unreached), and 68 other client mutants are uncovered by
this single-function owner; the combined owners still judge those functions.
This is focused evidence, not an updated aggregate closure claim.

The first draft's five false baseline failures came from comparing object
field insertion order through JSON text. Structural `differs` fixes that
checker error without changing expected values or histories. An intermediate
run also exposed a reversed calibration-law argument, and undefined rejection
values needed to be recorded without crashing the driver. Those draft runs
are preserved and are not production RED evidence. The final baseline and
calibration pass. A new combined check retains every receiving owner and all
eleven authored mutants under the unchanged ten-second allowance.

### Completed direct-RPC combination and native-cut witness

At `4a9b856e`, run `aa2dec3f5e8e` passes **212 baseline tests twice**, zero
nondeterminism, and judges 174 mutants: **147 registered kills**, **27 gaps**
(22 timeout, four survived, one unreached). The seven new shared kills were
prior timeouts; no earlier shared kill is lost. All eleven authored regressions
remain killed. The mutation phase takes 559.241 seconds with three contexts.
This remains the four-source host check, not whole-framework closure.

A separate native-cut oracle puts the RPC caller in a real Worker, allowing
the parent oracle to observe its termination. An independent unwrapped Worker
supplies the native exit reference. The cut is genuine native-runtime work
against an explicit fixture budget with a separate log, rather than just an
exit bearing the reserved number. Ordinary exits 0/7/9 keep the error-reporting
neighbor. No ambient owning context or hidden registry is changed.

The first two drafts pass six tests twice but judge neither selected mutant:
Node's TypeScript module format bypasses native ESM substitution. These are
unreached trials, not coverage. The driver now uses the existing supported
`copyRuntimeSource` API to bind the actually selected source and owning scope
before Node's own TypeScript stripping. Relative imports retain their original
directory; cleanup removes both the copy and its temporary log directory.

`native-exit-gaps3` (`bbe17ef64ba9`) passes **six tests twice** in 4.3/4.2
seconds, zero nondeterminism, and kills both the disabled cut condition and
deleted cut propagation through registered **native exit handoff** violations.
Mutation judging takes 7.5 seconds. Its lost-cut calibration passes. The earlier
real Vitest receiving probe distinguishes the original swallowed exit (0 plus
a fabricated failure) from preserved native exit 86; it is a receiving probe,
not an extra registered kill. These two focused kills are not substituted for
a new aggregate count; the next complete selected check keeps all prior owners
and eleven authored mutants. Other framework gaps and timing remain open.

### Combined native cuts and patched parser

Run `25951b724144` at `586876cd` passes **218 tests twice**, zero
nondeterminism. It kills **148/174 mutants** and leaves **26 gaps** (23
timeout, three survived). Both native-cut mutants are registered handoff
kills. The faster native RPC error-callback witness now times out because
the new exit file sorts before it. The mutation phase takes 556.613 seconds.
This measured regression is retained rather than claiming 25 aggregate gaps.

Rename the new owner from `native-exit` to `native-worker-exit`, placing the
faster `native-rpc` owner first in the existing lexical order. Contents are
byte-identical: laws, histories, calibrations, seeds, budgets and ownership
are unchanged. No scheduler or mutant allowance changes. The critical cold,
RPC and worker-exit owners are checked together against the lost callback
key and both cut keys; the complete new report remains separate.

Socket then blocks the newly pushed branch for `shell-quote@1.8.3`. The
first update pins **1.9.0**, covering GHSA-w7jw-789q-3m8p (patched 1.8.4)
and GHSA-395f-4hp3-45gv (patched 1.9.0). The host imports `parse`; the update
keeps its approved command law. `db677b1b7017` passes **29 tests twice**,
zero nondeterminism, and kills **20/20 parser mutants** in 2.785 seconds.
The other 85 client mutants are uncovered by that single-function owner,
not a claim of whole-client closure. No advisory exploit is reproduced and
no alert is ignored. The version and lockfile update is `ba1b49b8`.

`de4ed87d014e` then passes **23 tests twice**, zero nondeterminism, and kills all three callback/cut keys
through registered laws with the prefix owners combined on the patched
dependency. This is focused evidence; it is not substituted for a complete
changed-host aggregate.

### Current shell parser release

Socket's rescan reports GHSA-pqg4-j6r4-53mv, introduced in1.8.4 and fixed
in1.11.0, against the intermediate1.9.0 pin. The final pin is the current
stable **shell-quote1.12.0**. The published advisory query for1.12.0 returns
none; the same query for1.9.0 returns the newly reported advisory as a positive
control. No advisory behavior is reproduced and no alert is ignored.

`db677b1b7017` passes **29 tests twice**, zero nondeterminism, and
kills **20/20 parser mutants** with1.12.0. Its85 other-function uncovered
warnings remain outside that single parser owner. The superseded1.9.0 Arca
job was stopped and its partial baseline log retained; it supplies no completed
mutation aggregate. The next host combination uses the final release.

### Final-pin host combination and CI receiving context

At `2f7b39b0`, `4a5ebbd6ae3b` passes **218 baseline tests twice**, zero
nondeterminism, and kills **149/174 mutants**, leaving **25 gaps** (22 timeout,
three survived). The callback key is regained and no earlier shared kill is
lost. The mutation phase takes543.962 seconds. This uses shell-quote1.12.0
and all prior owners/eleven authored mutants over the four selected sources;
it is not a whole-framework closure claim.

CI's ordinary Test job then passes657/658 tests. The log oracle's `gap`
history fails because ordinary Vitest supplies no gap-runner output context.
The driver now supplies that receiving input locally only when it is absent,
restores the exact original descriptor during cleanup, and retains a real gap
runner's supplied destination when present. Model, expected multiplicities,
histories, calibration and ownership are unchanged. The real receiving hosts
still emit the authored console messages; no native owner context is forged.

`0c22941a682d` passes **5 tests twice**, zero nondeterminism, and
rejects both default-output forwarding mutations under `log retention` with
the actual gap-runner destination. The ordinary CI run supplies the original
RED; its GREEN on the new controlled receiving input is pending the next CI
run. No ordinary Vitest oracle command was run locally.

## Diagnostic interior evidence (2026-12-23)

At parent head `3a4725e9`, review CR2-004 exposed an observation gap in the
approved host-failure evidence law: deleting the middle of a long primitive
string or an array retained both boundary markers and passed the checker.
Both authored mutations survived the original 98-test owner. Each loses
required evidence in 8 of the 96 enumerated failure/request combinations;
this is an authored-case count, not a frequency estimate for user inputs.

The owner now checks the whole primitive string and every maximal numbered
array token in input order, without prescribing punctuation or line wrapping.
It retains every original history and adds two bound calibrations.
`diagnostic-interior-typed` (run `f82dd8b420b7`) passes 100 tests twice with zero
nondeterminism and kills all 39 mutants (37 automatic and both authored)
through the registered `failure diagnostics` law. No production change was
needed. ESLint and package TypeScript checking pass. This scoped result does
not close the other host or full-framework gaps.

## Receiving-host compatibility and isolation (parent 77e442f3)

The installed Vitest 5.1.2 API exposed two compatibility failures: its default
filesystem cache reused transformed code across distinct source graphs, and
its run API converted original global-setup failures into run results. The
original four-owner comparison failed 13 of 21 tests. Disabling cross-session
filesystem caching and calling Vitest's own idempotent setup boundary restored
all 21 tests passing, with zero nondeterminism reported. Vite's per-session memory
cache remains enabled. A later Vitest 4.1.12 check passes those 21 plus six
native-exit tests (`0ed039e5f32c`, baseline only).

The diagnostic law now also owns the runtime setup call. The first authored
compatibility check (`1e0c7596b8a3`) killed filesystem-cache restoration but did
not judge setup-error loss because that ownership was missing. This is an
open observation in that report, followed by widened ownership and a fresh
check; it is not counted as a kill. Current combined mutation checks are
pending at commit time.

Three further receiving families now have RED/GREEN evidence under the same
adopted host laws. Disjoint filename filters previously selected no file;
the real CLI selected both. Two of six filter tests failed before OR selection,
and all six pass afterward (`bd49b79f6786`). A helper-only source change
previously kept executing version 0 throughout inputs 0,0,1,1,0. The compilation
oracle retains the direct-file history and adds this imported-helper history,
checking names as well as transforms. It fails only the new history before
repair and passes all four tests afterward; received versions are 0,0,1,1,0
and helper transform counts are 1,1,2,2,3. The host now checks all loaded disk
sources before a receiving request.

Overlapping requests previously returned success while losing the first
report. Real sockets make the second request arrive while the first receiving
test waits, then release that test. Three of four oracle tests fail before
worker serialization; all four pass afterward, including a shared-worker
failure followed by success. Each report retains its own test and console.
The model fixes reported results while leaving scheduling free. Authored
restorations of these defects are included in the pending checks.

The native-exit driver now emits its actual selected, bound client copy to
JavaScript using the existing compiler. On Node 20.20.2 the raw-TypeScript
copy failed all six tests before RPC execution. The emitted copy passes all
six twice and kills both selected native-cut mutants (`23c822fe3ae5`), with
zero nondeterminism. The model, histories, native ownership and check are
unchanged. Driver load failures are not mutant kills.

All nine existing CI framework patterns select no test from the distinct
`self-oracle.framework-wiring` law. Both version jobs now invoke that file
explicitly on shard 9, retaining every existing shard command. The eight-
partition consistency check passes. Package types, ESLint, formatting and
whitespace checks pass for the edited files.

The current five-source host check includes runtime, client, worker, active-host
state and diagnostic formatting, and retains all earlier owners. A separate
Vitest 5 check covers the new authored regressions. Their results are pending;
the earlier four-source 149/174 result is not a current aggregate. Whole-
framework timing, earlier uncovered design, and host liveness remain open.
The real idle-exit probe confirms that a terminated cached worker is reused;
no recovery or deadline fix is claimed. A numeric run/close deadline has not
been adopted. The PR remains not ready.

The Vitest 5.1.2 regression check on the `e35c0650` source tree completed as
`7eb486d3c477`: 32 tests pass twice, zero nondeterminism, and all five authored
regressions are rejected through registered laws. Those are filesystem-cache
restoration, lost original setup failure, intersected filename filters,
overlapping report destinations and ignored imported-helper changes. No
production crash is credited. This is a targeted check, not the complete host
or full-framework gap result. The five-source automatic check is still running.

## Current-main and Windows receiving evidence

Main through `80e58a00` is merged at `ca869a6b`, including affected-condition
prioritization and the repository evidence store. The superseded five-source
check was stopped and retained as partial evidence; it has no final aggregate.

Real Windows 11 ARM64, Node 24.23.0 and Vitest 4.1.12 reproduce 18/25 failing
tests on the old source (`415e9febb28c`). Manifest keys used native separators
while Vite supplied normalized module IDs; receiving observations also assumed
one path spelling. `f7a4616f` normalizes source keys and canonicalizes only known
scratch-resource identities. The source/value/task/error expectations remain.
Four additional Vite-path histories exercise the passing neighbor as well.

The first repaired check passes every functional case but times out its single
context determinism unit. It is not GREEN. `94b92623` allocates all eight
context histories across two files sharing the original model, driver and
check. The original calibration runs once in the native-path file; each
history still gets its determinism repetitions. No timeout is increased.
`8c814c085703` then passes all 30 tests in one Windows baseline with zero
nondeterminism reported. These are 30 tests across five files, including the
retained CLI comparison. The VM is ARM64; x64 CI is a separate witness. The
three initial Windows path-check failures are resolved within these histories;
the unrelated prior x64 native-process access violation remains an open event.

## Configuration and invalidation receiving families

The current review extends the same adopted host promises. A custom config
selecting a setup from the request environment formerly kept the first setup
on the second request. Real CLI and host agree on alpha initially, then the
host still runs alpha while the CLI runs beta. `ed949c5464a0` fails two of three
tests; `58cf42ed7b6e` passes all three after environment inputs participate in
session selection. The fixed repository configs retain reuse across synthetic
oracle variables and reporting destinations. Environment-key order is
canonicalized; existing compilation histories now also reorder equal inputs.

An old helper replaced by a directory formerly rejects a subsequent unrelated
file with EISDIR. The real CLI still runs that file. `4a64f13f2bf9` fails that
history while the missing-file neighbor passes; `7f9f21725761` passes all five
tests after advisory source reads tolerate unavailable inputs. Actual import
errors remain Vitest's responsibility. A checkout-name filter also formerly
selects unrelated files; its new history fails before configured-relative
matching and all seven filter tests pass afterward (`3cc05b8b6ff7`).

An early request rejection could leave the overlap driver waiting for a socket
that could never connect. The authored first-request failure reaches the
backstop without a registered kill (`bbb6d3eabd74`). The driver now races
receipts against request settlement and releases/awaits work in cleanup.
`6bcd4c80dfe1` passes its four baseline tests twice and rejects both first- and
second-request faults through the registered request-isolation law. No
production deadline or driver timeout is added.

The local framework command now builds the trusted artifact before invoking
its existing test command. The build, package types, lint, formatting,
whitespace and shard checks pass. Oracles used for verification are run
through the gap check. The current five-source check passes 245 tests twice
(35.6s and 34.6s), zero nondeterminism, before judging its automatic and 23
authored mutants. The mutation result and updated Vitest 5 checks are pending;
this baseline does not close a gap or supersede an earlier final gap count.

Remaining policy cases are recorded without changing their laws. A real
65 MiB output probe returns all bytes from the warm host while the original
64 MiB wrapper returns ENOBUFS; the 1 MiB neighbor passes both. A stalled host
can also wait without a deadline. No numeric run/close or output budget has
been adopted. The absent-ambient-owner receiving attempt still measures an
owner because the framework restores its context. Its three original keys
remain open; the failed additive experiment is retained outside the repository,
with every existing owner and history unchanged. The PR remains not ready.

## Receiving configuration and fixture follow-up (2026-12-23)

This follow-up uses the existing 2026-12-22 promise that persistent real
Vitest preserves receiving registration, filtering, environments, errors and
timing-dependent outcomes. No host timeout or output-size threshold is added.

The configuration-environment driver now retains one report destination
through alpha/beta/alpha. Its earlier changing destinations could force new
sessions and hide a key that ignored only the selector. Three tests pass in
each reproducible baseline, and both the ignore-all-environment and
ignore-only-selector adapters are registered configuration-environment kills
(`393245d497dc` and `config-env-selector`).

The earlier overlap adapter survived on Vitest 5. Adding stdout observation
alone also left it alive; changing the actual worker on disk gave the same
result. The arrival receipt preceded preparation of the second session, so
the driver could release the first test before the mutant touched shared
output. The driver now warms the second configuration before the pair and
observes each result's direct stdout as well as its report. The same two
histories and bound calibration remain. Four tests pass twice and the
concurrent-handler adapter is a registered request-isolation kill
(`overlap-warm-second`). The receipt is installed by real configuration code,
so the witness does not require a global fixture to outlive its request.
The subsequent `overlap-config-receipt` run also records that kill.

A real receiving probe confirmed that a second failed setup could silently
succeed: one of two warm attempts ran the test, while both fresh CLI attempts
failed. Two successful warm requests ran setup once and teardown only at host
close, while the CLI ran two complete fixture lifecycles. The new fixture
oracle fails four of five tests on unchanged production, including both
primitive and Error retry histories and the successful fixture neighbor
(`fixture-lifecycle-red`). Closing the actual Vitest session after requests
with global fixtures gives five passing tests (`fixture-lifecycle-green`).
Fixture-free bulk sessions retain their source transforms. Additional declared
reach and current combined mutation evidence are pending.

The same probe found that an explicitly excluded file still ran, and that
one of three same-path configuration revisions used the prior setup. Rewriting
an imported setup source was a passing neighbor. The discovery oracle varies
direct/imported configuration and include/exclude eligibility, retaining all
receiving test and setup bytes. Three of four tests fail on unchanged
production (`discovery-red`). The host now refreshes changed configuration
inputs recorded by Vite and delegates eligibility and positional filtering
to installed Vitest; the same four tests pass (`discovery-green`). Authored
original-defect mutants and current combined checks remain pending.

Receiving probe directories now live under the configured tests directory,
with ordinary names. Those histories previously relied on constructing
specifications for files outside the discovery root. This changes only the
driver's resource placement: histories, predictions, calibrations, seeds,
runs, base budgets and ownership remain. Bulk framework requests already
supply their explicit receiving directory. No test timeout is raised.

## Preserve original source evidence before fixture disposal

The first combined checks at `91864f78` exposed a neighboring diagnostics
regression on both Vitest 4 and 5: the Error-with-cause history and its
calibration failed, while the other selected owner files passed. These runs
were intentionally stopped and retain only partial results. They are not
current aggregate mutation evidence.

A local unchanged-oracle run repeats the two failures out of nine
(`fixture-error-stack-red`). Vite discards source maps during session close;
Error stacks are lazy, so formatting the rejection afterward loses the
original setup location. The host now prepares the complete diagnostic before
closing that session. The worker forwards its name and text without replacing
the original evidence. The same nine receiving tests pass, and the
`format-after-disposal` adapter is a registered failure-diagnostics kill
(`5f245e68a57b`). Primitive throws still state that original source is absent.
The pure formatter also checks direct and prepared diagnostics against the
same independent model and unchanged authored inputs and calibrations.

Windows ARM64 snapshot `295279c0aac4` at `91864f78` passes all eleven tests in
both full baselines for the native and Vite context files and rejects the
native-manifest-key regression adapter. This is separate from Linux/Vitest
version evidence. The VM stopped cleanly after results were copied.

The completed five-source `d92cc43b` report is `2d6fdf670198`: 245 baseline
tests pass twice, 238/349 mutants are registered kills, and 111 gaps remain
(99 timeout, eight survived, four unreached). The Vitest 5 selection
`66ce1047fa08` passes 46 tests twice and kills nine of ten authored mutants.
Two adapters that survive on Vitest 4 expose Vitest 5-specific behavior and
are rejected by the installed-Vitest-5 receiving run. The overlap survivor
led to the later targeted repair above. No sum of those separate reports is
a new aggregate result. Whole-framework timing, broader source ownership,
idle-host recovery, deadlines and output budgets remain open.

The completed prepared/direct formatter run passes all 100 tests in both
baselines and rejects every selected source mutant, including both authored
interior-evidence deletions (`fixture-error-message-current2`). The receiving
nine-test diagnostic run and its disposal adapter remain separate evidence.
No earlier combined count includes this source change.

## Approved receiving deadlines, 2026-12-23

Decision by Kyle Mathews (GitHub KyleAMathews): each receiving run and close
uses the old 240-second subprocess guard. A nonresponsive setup, teardown or
close fails with contextual diagnostics, retires its worker, and allows later
requests to recover. Closing diagnostics name all known configuration and test
candidates; an unavailable original thrown value, stack or location is explicit.

The common client request boundary now arms and cancels that native deadline.
It clears the failed cache before starting retirement, preserves a different
active host, and discards workers whose native thread has already completed.
The diagnostics retain candidate paths across warm requests and closing.

RED `deadline-native-red` rejects two of seven tests on the original request
implementation. Current GREEN `dbfe017737eb` passes all seven deadline tests;
`deadline-recovery-current` passes six real-Vitest setup/teardown/close recovery
tests; `fad82470d679` passes five genuine terminated-worker continuation tests.
Only request-timer registration is controlled; real workers, receiving Vitest
and outer framework retain native clocks. Retirement observations forward the
real termination call and await its completion. No native ownership metadata
or worker events are fabricated. Expanded direct/prepared diagnostics pass
148 tests twice and kill 39/39 automatic mutants (`18746c6b718d`). These are
separate reports, not an aggregate closure result. The actual four-minute
native-timer receiving probe and deadline authored mutants remain pending.

CI at published `db03cca6` has 36 passing checks, with Publish preview queued.
The corrected full framework baseline has passed an hour and is still running.
No fast feedback-budget or current full automatic mutation closure is claimed.

## Completed deadline and recovery evidence

The client source is unchanged from `4c0a8aa0`; the receiving-driver follow-ups
are `2d757c09` and `627aff91`. The native package-directory probe waits on the
actual Node timer, with genuine blocked Vitest setup and close hooks. Setup
expires after 240008.040132ms and close after 240003.280690ms. Both report the
receiving operation, relevant configuration/test paths, and explicitly absent
original stack/source. Both retire their worker and pass the next independently
collected recovery test with no file or unhandled error. The earlier standalone
probe ran from the repository root, unlike the gap worker and old CLI; it
verified expiry but collected no recovery tests. It is not GREEN evidence.

Registered packet `7ff4b9ebb2ac` passes 166 tests in both baselines (18.0s and
18.2s), zero nondeterminism, and kills all thirteen authored deadline mutants.
They cover early/late boundaries, missing expiry, cancellation, retirement,
immediate cache recovery, completed-worker run/close, and omitted or partial
closing test/configuration candidates. This targeted packet does not replace
full automatic coverage. The expanded pure diagnostic check separately passes
148 tests twice and kills all 39 automatic mutants (`18746c6b718d`).

The new common close context exposed a receiving-observer defect in the old
overlap oracle: it treated `close.files` as another run and connected to its
already closed receipt server. Both requested reports still matched the model;
the extra cleanup error made all four tests fail. The observer now acknowledges
runs only. No history, expectation, calibration, budget or ownership changed.
The same four tests pass twice and kill all three queue/early-rejection adapters
(`ed9be07391d2`). The first broad automatic deadline run is provisional and was
stopped for this baseline failure. Its replacement is running with all relevant
component owners. No current full aggregate is inferred from partial packets.

The `db03cca6` full framework baseline is complete: all 1530 tests pass across
67 executed oracle files (13 source inputs, one baseline, no mutants, no
nondeterminism). This is the corrected generated-directory run, not the earlier
971/559 result on `c656672f`. The two runs share the report input ID
`a27b72719700`, so the source checkpoint and result-artifact hash distinguish
them. The corrected result JSON has SHA-256 3b316b0e6bd474f4b52350a72f202d2e469b3cfc016d226afec9dac1992d158c. The full Arca job,
including build/install, takes 4828 seconds; the gap progress line reports the
slowest individual file, 272.5 seconds. It is not the whole-run duration. The
seconds-scale feedback requirement remains unmet. This older full snapshot
does not replace current component or automatic mutation evidence.
The original broader host gaps, pure policy ownership and absent-owner source
boundaries still block readiness. CI for `627aff91` is pending; superseded runs
are historical. No output-size cap is adopted.

## Terminal receiving observations and current automatic gaps

Oracle-only follow-up `e72114d7` records a forwarded native delivery call and
an independent host-exit event in the disposable native-exit caller. After a
terminal observation, that caller explicitly exits instead of waiting for
unrelated retained handles. Genuine native cuts still exit before this cleanup.
The original four histories, model, comparison, calibration and ownership stay
unchanged. The six selected cut/delivery/cancellation automatic mutants are
registered kills when the native-exit and deadline owners run together
(`099314e8cb6b`); both baselines pass all thirteen tests. This targeted result
is separate from the complete component report.

The full automatic three-source rerun on `e72114d7` is `c7f4473dd428`:
296/296 baseline tests pass across 21 executed owner files, no nondeterminism.
Of 167 automatic mutants, 124 are registered kills and 43 remain gaps:
39 timeouts, three non-distinguished optional-owner accesses (client M74, M75,
M76), and the configuration-type guard's untaken branch (client M100). The
result JSON has SHA-256
`ef3dec75d247874f3a2e779ee5b899570bcf6269076ff4e7c654bcdcf6db299e`.
The preceding `627aff91` full run, `3fecd1331aa4`, has the same outcomes for
every key. No gap closed and no new gap appeared in this full comparison.
The targeted driver improvement therefore does not resolve the broader
routing/cleanup problem. Another generic run of the same design is not evidence
for closure and is not started.

The missing-owner histories cannot currently supply an absent ambient owner
while retaining the normal runner's registered attribution. Standalone calls
work, but are not registered kills. Worker metadata and hidden registries are
not changed to manufacture this premise. The configuration guard's non-string
path is also unobserved by the current histories; no narrower ownership or
accepted-survivor classification closes it. Timeout keys include request
cleanup, delivery, close and host-selection paths. A separate isolated kill,
such as client M3 under the deadline law, is not subtracted from their full-run
timeouts. The next repair must address the feedback design, rather than repeat
these component probes. The fast-budget and pure-policy ownership findings
remain open, and the PR remains not ready.

## Keep superseded CI previews cancellable

An old `db03cca6` workflow had passing checks and a queued preview. Its
`always()` preview condition kept that superseded run alive while newer PR
workflows stayed pending without jobs. Cancelling only that obsolete workflow
released the queue, after which the current workflow queued its first jobs.
Commit `c6a57b99` adds `!cancelled()` to that preview condition, preserving
skipped-needs and release-merge behavior. The existing workflow check gains the
cancelled passing-PR case: 8/9 pass before the fix, 9/9 after it. Formatting and
ESLint pass. This enforces the workflow's existing intent to cancel superseded
PR runs, and changes no package law.
