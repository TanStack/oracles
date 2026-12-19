# Probe scope: record only the probes a property binds (#475)

Reviewed base: `442421d` (origin/main, after #473). The branch is `fix/475-unbound-probe-determinism`: `f453311` (the fix) and `d92a99a` (the review follow-up).

## What changed

- A history's probe window holds the probes that the property's declared or measured states bind (`options.probes`), and records only those. A call of any other probe is ignored, also after the history ended (`src/oracle-property.ts#<module>`, `__oracleProbe`).
- Every path that records a history passes the bound probes: `runOne` (generated, fixed and constructed units, replays, forced controls), `repeatedRecord` (determinism), `runBoundCalibration`, and both `calibrationTests` paths.
- A late call of a bound probe still fails the run, one uncaught error for each call. The error is thrown from a microtask, not at the call, so production's work does not unwind and a `catch` in production cannot hide it. The follow-up commit queues it on the real `queueMicrotask`, captured when the module loads, so a test that fakes `queueMicrotask` cannot drop the error or throw it inside another history.

## Laws and authority

The owner is the framework self-oracle (`tests/oracle-property-self-oracle.test.ts`, property `self-oracle.framework`), laws `determinism` and `agreement`.

| Law                      | Statement                                                                                                                                                                                                                                                                      | Authority                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `determinism`            | For every history, the determinism test compares the reach and the entry of the probes that the property's declared or measured states bind, and no others. This holds also for a property inside an enclosing suite.                                                          | Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-18, TanStack/oracles#475.                   |
| `agreement` (late calls) | For every bound probe call after its history ended, the run reports one uncaught error. This holds also when the work that makes the call catches what it throws, and when that work fakes `queueMicrotask`. A probe that no state binds reports nothing when it arrives late. | The same decision for the unbound part. The microtask form is open for the maintainer (see Limits). |

## Reach

Required states (`probeScopeStates`), each entered by a constructed history in both campaigns. Counts are from the GREEN run of the follow-up commit (fixed seed 1 / random seed):

| State                             | Constructed history                                        | Histories |
| --------------------------------- | ---------------------------------------------------------- | --------- |
| `unbound-probe-unjudged`          | probe scope: unbound noise, caught and faked late calls    | 2 / 2     |
| `late-probe-caught-reported`      | the same                                                   | 2 / 2     |
| `late-probe-faked-clock-reported` | the same                                                   | 2 / 2     |
| `bound-probe-noise-caught`        | probe scope: bound entry noise, also in an enclosing suite | 2 / 2     |
| `bound-probe-noise-nested-caught` | the same                                                   | 2 / 2     |
| `bound-probe-reach-caught`        | probe scope: bound reach noise                             | 2 / 2     |

## Before and after

Focused command (from `packages/oracles`):

```sh
npx vitest --run --config vitest.oracle-framework.config.mjs --maxWorkers=2 -t '^self-oracle\.framework(?: | > )(?:(?:fixed seed 1|random seed): probe scope|fixed history: (?:the determinism test compares the probes|a probe no state binds|a probe called after|a late probe call is reported))'
```

- **RED, `f453311`'s oracle on `442421d` production:** 4 of 11 selected tests failed. Example: "child reported 0 late probe calls, owed 14 to 14" for `a late probe call is reported though the work that makes it catches the error`.
- **GREEN, `f453311`:** 11 of 11 passed. The neighboring framework units (152 tests) and the four other owner files (90 tests) passed.
- **RED, the follow-up's oracle on `f453311` production:** 3 of 12 failed: both campaigns of `probe scope: unbound noise, caught and faked late calls` and `fixed history: a late probe call is reported though its work fakes queueMicrotask`, each with "child reported 0 late probe calls, owed 4 to 4" (or "owed 14 to 14"). The faked `queueMicrotask` held the reports, and restoring the real timers dropped them.
- **GREEN, follow-up (`d92a99a`):** 12 of 12 focused tests passed. The whole self-oracle (`npx vitest --run --config vitest.oracle-framework.config.mjs`) passed 894 of 894 tests. The framework's generated campaigns (`fixed seed …: generated`, `random seed: generated`) passed with the widened draft grammar.

## Mutants

Each mutant replaced `src/oracle-property.ts` (or the fixture, for f1) for one focused run:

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

## Gap check

`node packages/oracles/oracle-gaps/index.mjs --package packages/oracles --source src/oracle-property.ts --diff-base origin/main --seed 20261218` (run `c5ab63b00375`, on `f453311`): 25 of 1539 mutants are on changed lines, 0 gaps, and all 25 are uncovered warnings. The gap check counts only `*oracle.property.test.*` files as oracle files, so it does not run the framework self-oracle, which owns this code. A filtered `--ordinary` run with the self-oracle's probe and determinism units ran its baseline for more than 19 minutes and was stopped. The hand mutants above stand in for it.

## Limits

- The microtask form of the late-call report goes further than the scope decision. Issue #475 records no decision on it. Its second comment proposed recording a late call for the determinism report instead.
- Each synthetic spec binds one probe, so a bound record holds at most one probe, and the sort of the determinism record has no witness.
- The faked-clock dimension fakes `queueMicrotask` inside the late work itself. A later history that fakes it and flushes the fake queue (the error thrown inside another history) is not generated. The fix covers it because the report never enters the fake queue.
- A late call that lands after its test file finished is not reported. The fixture's files wait 50 ms after their last test.
- A property that binds no probe reports no late call, so unawaited work that calls only unbound probes stays silent.
