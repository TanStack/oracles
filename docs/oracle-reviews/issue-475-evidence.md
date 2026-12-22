# Probe scope: record only the probes a property binds (#475)

Reviewed base: `442421d` (origin/main, after #473). The branch is `fix/475-unbound-probe-determinism`: `f453311` (the fix), `d92a99a` (the review follow-up), and `97df657` (the second bound probe, and the maintainer's decision on the late-call form).

## What changed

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
