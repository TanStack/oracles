# Native capture state during setup

The existing `oracle-gaps.capture-child-ownership` law assigns native events
only to the execution that launched them. A completed execution's event must
not enter another test's rows, including when the event is already pending
while the next capture installs its input-read listener. Authority is the
README's native-telemetry promise and the documented ownership rule on
`capture-setup.mjs#foldChildren`. The law statement, limits, run count, fixed
seed, and existing constructed histories are unchanged. The ownership
comparison also observes infection records, call counts, and branch outcomes.

## Defect and receiving witness

PR #495's Windows CI first reported a native Node exit `0xC0000005` in the
runtime-source scope oracle. Its single retry passed that oracle but failed
`capture-child-ownership > determinism: constructed history: final fold cuts`
with a missing `children.jsonl` file. These are distinct failures; this repair
does not claim to fix the native Node exit.

The missing-file failure reproduced on unchanged production with CI's exact
Node 24.8.0 x64 executable, running under Windows 11 ARM64 emulation. The
original child-ownership histories were run at a diagnostic multiplier of
five. The nested Vitest result retained the underlying failure:

```text
ReferenceError: Cannot access 'inTest' before initialization
  at foldChildren (.../harness/capture-setup.mjs)
  at .../harness/capture-setup.mjs [input-read callback]
  at record (.../inputs.mjs)
```

The module had published its read callback before initializing the state that
`foldChildren` reads. Reading `NODE_OPTIONS` during setup could invoke the
callback and encounter an already-pending owned event. The nested test module
then failed to load, leaving no capture file. The previous driver discarded
the nested Vitest result and reported only that missing output.

This was a real warm Vitest run using the existing native-event producer,
before the new controlled startup-event dimension was added. It supplies the
receiving witness for the premise that a setup-time read can encounter a
completed execution's event. Windows ARM64 emulation does not establish
identical native engine behavior on x64 hardware.

## Grammar and preservation

The preservation relation is the named launch-ownership law, at the existing
`children` checkpoint. Its observations cover both tests' hit sets,
infection records, call counts, branch outcomes, pre-test ownership state,
local-context fidelity, and final-fold cut count. The pure model gains no
state. Event arrival during setup is a history dimension, not a new rule.

The parts list used for the design-grammar check is:

- The startup-event kind positions a completed owner's event before capture
  initialization. It varies over `none`, `hit`, `infect`, `calls`, `cut`, and
  `outcome`.
- The existing test pair varies duplicate display names, late completion,
  final-fold cuts, site IDs 1–8, and child-context options.
- The model predicts ownership from the test pair. The completed owner's
  startup event contributes no telemetry to either execution.
- The driver records nested run errors as data and retires a failed lab
  before another history can reuse it. Cleanup failure remains a distinct
  `AggregateError`.

No parts or model rules were removed. One constructed history forces a pending
completion during setup; another forces its nearby no-pending-event case.
The old histories remain in both fixed and random campaigns. The model
continues to allow the existing cut behavior.

The history grammar takes back all six startup kinds and reconstructs the
receiving witness with `startup: 'none'`. It rejects a nearby unknown event
kind, site ID zero, and a negative child budget. The startup axis contributes
the initialization window that the old grammar left to incidental runtime
conditions. It does not narrow any previous history axis.

Initializing the state before callback publication preserves setup input
tracking. Delaying the listener until module end would leave setup reads
outside that capture window, so that alternative was not used.

## RED and GREEN

The controlled history failed unchanged production under `launch ownership`
at checkpoint `children`, rather than as a test-driver setup error. Its
smallest reported history was:

```json
{
  "startup": "hit",
  "duplicate": false,
  "late": false,
  "cut": false,
  "id": 1,
  "manifest": false,
  "active": false,
  "probes": false,
  "budget": null
}
```

The controlled regime failed 1 of 1 selected checks. This measures the
constructed witness; an incident-frequency estimate was not made.

After moving the state initializers before callback publication, that same
check passed. There is no new production branch or alternate event path.
The source change relocates existing state declarations and adds two
explanatory comment lines. A final cleanup removes the redundant initial
`clocked` value while retaining its declaration before callback publication.

On Windows with Node 24.8.0 x64, all 31 child-ownership checks passed, with
fivefold diagnostic generation, including both startup regimes and both
calibrations. The exact runtime-source scope seed `149887762`, path `22`,
also passed. The diagnostic multiplier is not committed to the oracle.

The authored mutant `fail-on-completed-event-during-setup` makes a pending
completed-owner event raise the original `ReferenceError` instead of being
ignored. The constructed setup history rejected it under `launch ownership`.
The focused Windows gap check classified it as **killed**, with zero production
crashes and zero gaps. That one-mutant sensitivity run is explicitly partial.

## Reproduction

Build the package first. Run the component source check through its background
interface; use the PID and log path that `start` prints:

```sh
pnpm --filter @tanstack/oracles build
node packages/oracles/oracle-gaps/index.mjs start \
  --package packages/oracles \
  --source oracle-gaps/capture-setup.mjs \
  --config oracle-gaps/vitest.fast-self.config.mjs \
  --mutants packages/oracles/oracle-gaps/capture-bootstrap-mutants \
  --seed 20261210 --contexts 2 --out capture-bootstrap-proof
node packages/oracles/oracle-gaps/index.mjs watch --log <log> --pid <pid>
```

For the focused mutant check, select
`--only authored:fail-on-completed-event-during-setup`. For an original-defect
RED, retain the revised oracle and restore `capture-setup.mjs` from base
`7ee4b1a7`, then run the same check without mutants. The no-pending-event
constructed history is the neighboring control. Restore the repaired source
before the GREEN run.

## Review and limits

The initial checklist assessment is a self-review. CodeRabbit subsequently
reviewed source head `4e7ca48a` and identified the driver-error boundary below. ORC-001 through ORC-007, ORC-010, and ORC-012 through
ORC-016 apply: their evidence is the unchanged authority and model, generated
startup axis, real capture entry point, structured error observation,
calibrations, fixed and random campaigns, controlled RED/GREEN, authored kill,
receiving witness, and declared reach. ORC-008 does not apply because model
state is unchanged. ORC-009 introduces no new model vocabulary. ORC-011 was
not triggered by a named shared semantic fault; the model remains independent
of the initialization order being repaired.

ESLint, formatting, the package build, and package TypeScript checking pass.
An explicit JavaScript semantic check reports the same nine diagnostics as
base, with no new diagnostics; the package tsconfig does not cover `.mjs`
oracle files. No suppression was added.

The component configuration is the repository's standard self-check and
excludes its separate full CLI end-to-end campaign. A general-configuration
attempt was stopped while still in its baseline and supplies no pass or gap
verdict. Full CLI integration remains a CI gate. The component source gap
check and current-head CI are additional merge gates; their completed results
are recorded below before merge.

Source identities at implementation commit `b295a02a`:

- `packages/oracles/oracle-gaps/capture-setup.mjs`: `be8247cf222df4c3b6fada487f8f576481ebae9b`
- `packages/oracles/oracle-gaps/gap-report-capture-records-oracle.property.test.mjs`: `1c471346168a77a8f4b21b23ba958f74c7f3cbd9`
- `packages/oracles/oracle-gaps/capture-bootstrap-mutants/semantic.json`: `3c7f3badccf66ecea0362750b9cc4a1c85c94bd3`

## Driver-error boundary review

CodeRabbit review 6499332767 identified that the first diagnostic catch also
converted the driver's own deadline into a behavioral observation. The same
problem affected a rejected nested-host promise. With no returned nested run,
there is no ownership result for the check to judge.

A controlled-clock probe of the actual `childDriver`, `bounded`, model, and
check bodies reproduced both cases on the reviewed code. Each cleaned up its
lab, emitted one `children` observation, and incorrectly reported
`launch ownership`. The nearby completed-run case with missing capture output
correctly reported that law.

The catch now rethrows after cleanup if the nested run never returned. The
same probe shows that deadlines and host rejections emit no observation and
remain driver errors, while completed capture failures still reach the
ownership comparison. Run the committed probe from the repository root:

```sh
node docs/oracle-reviews/probes/capture-driver-errors.mjs --expect-fixed
```

The probe's original three scenarios use a controlled timer and host. No 30-second wait
or clock-speed assumption is involved. The production initialization repair
is unchanged by this review fix. The component mutation check was restarted
with this corrected driver so a deadline cannot supply a behavioral kill.

The post-review oracle source blob is `651e2471a7775582f9f76e3514c8d43e579a6774`. The original authored mutant
was rerun after the guard: its one selected baseline check passed and the
mutant was killed by `launch ownership`, with zero gaps. This sensitivity run
is explicitly partial.

## Completed-run diagnostic review

Review 6499486348 supplied three additional findings and two probe comments.
The completed-run diagnostic path now uses only the current fixture's modules,
matching the production consumer's file selection. A stale `fixture-b` module
and its expected test failure no longer enter a later `fixture-a` diagnostic.

The driver also distinguishes host I/O faults from owed capture data. A
controlled read fault (`EACCES` or `EIO`) on either output is rethrown after
cleanup. A missing output or malformed JSON is retained as a failed record
observation: the existing capture-record fidelity contract owes structured
record data for these valid fixture histories. Current-module errors are
observed even if readable output also exists. Unhandled host errors without
current-module errors remain driver failures.

The standalone probe now asserts `kind === 'violation'` and the exact
`launch ownership` law. Its wrong-checker control rejects the truthy `pass`
object. Fifteen controlled scenarios cover deadlines, rejected hosts, stale
modules, read faults on both output files, missing capture/state output,
malformed capture data, readable output with a current-module failure,
readable output with a host error, a host returning no current fixture, and a
clean completed run.

Before these repairs the controlled run attached stale errors, counted three
host-read faults as behavioral violations, and accepted readable outputs with
a current-module or host failure. The same scenarios now retain driver-error
classification, isolate current diagnostics, and reject current capture
failures. The clean run stays passing and keeps its warm lab. The revised real
ownership oracle passes all 31 checks.

The standalone reproduction script is not named by an `owns` entry. Its
assertions are diagnostic evidence and supply no oracle mutation credit.
Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-24: keep
`capture-driver-errors.mjs` as supporting evidence and a manually run
reproduction outside oracle ownership. It is not part of automatic CI.

A completed host response containing no current fixture, including a response
with only an earlier fixture, is also a driver failure. Controlled neighboring
cases exposed the same false-violation path as a deadline; the phase guard now
rejects those unavailable results before reading capture output.

After these diagnostic repairs, the real ownership property again passes all
31 checks and the authored startup-failure mutant is still killed by
`launch ownership`. That source sensitivity run is partial and supplies no
complete-module coverage claim.

Final diagnostic source identities:

- `packages/oracles/oracle-gaps/gap-report-capture-records-oracle.property.test.mjs`: `2ca4730524b22a2dfac777b7a44b74e86b8dfb19`
- `docs/oracle-reviews/probes/capture-driver-errors.mjs`: `0e5aa01c8e50d7808960061912bdf362a9b1c4f8`

## Mixed host errors and complete event observations

Review 6499759707 found that a returned run could contain both a current
capture-module error and an unhandled host error. The prior catch converted
that mixed failure to a launch-ownership observation and discarded the host
error. Two controlled cases reproduced it: one with readable output and one
with missing output. Both produced a behavioral violation before the repair.
The repaired driver checks independent host failures first, retains both sets of errors,
and rethrows after cleanup. Both cases now emit zero observations; the clean
completed-run control still passes. The probe included twenty modes at that review.
These diagnostic assertions supply no oracle mutation credit.

The same review identified generated native event fields that the driver did
not observe. Existing late-completion histories now append infection, call,
and branch-outcome events as well as hits. The model predicts empty infection
and outcome records and zero instrumented call counts for the fixture's valid
executions. It retains the existing final-cut behavior. This strengthens the
existing launch-ownership law at its existing checkpoint, with no new law or
history filter. The design-grammar parts are owner identity, native telemetry,
and host completion; each serves the existing ownership or driver boundary.

Three authored mutants independently admit a completed owner's infection,
call, or outcome event. Before the observation repair, all three survived the
real gap check as `not-observed`, with 31 baseline checks passing. This is the
measured three-of-three defect family, rather than an incident-rate estimate.
The extended observation and field-specific calibrations judge the same three
mutants after the repair. All 34 ownership checks pass, and all four authored
mutants (the original startup defect plus the three telemetry defects) are
killed by `launch ownership`, with zero crashes or gaps. This four-mutant
sensitivity check is explicitly partial.

The broad Arca attempt at head `87850cfd` passed all 185 baseline checks twice
(653.5 s and 672.2 s, no nondeterministic tests). It stopped at timeout results
for `capture-setup.mjs:M5` and `M6`, field-drop mutants on the unchanged
fallback-state initializer at line 65. Eight mutant results were retained.
That run is incomplete: its timeouts are not behavioral kills or evidence of
a production defect. No complete-module mutation verdict is claimed.

Vitest can report the same capture failure again as an unhandled error while
unwinding host work. A real run of the startup mutant exposed that neighboring
case. The driver recognizes a mirrored current-module failure only by object
identity, or by matching error kind, message, and the first throwing stack
frame. An unrelated host error with the same message remains a driver error.
Controlled mirrors with different continuation frames preserve the capture
observation; a mirror plus an independent host error is still rethrown. The
original startup mutant is killed after this distinction, rather than merely
crashing its owner.

ESLint passes after the repair. The explicit JavaScript semantic check still
has the same nine diagnostics as base, with no new diagnostics.

Review-three source identities:

- `packages/oracles/oracle-gaps/gap-report-capture-records-oracle.property.test.mjs`: `658de0e3ab5f0b680974f20bcc3cb91775d4ac41`

- `packages/oracles/oracle-gaps/capture-bootstrap-mutants/semantic.json`: `e1763dd644f908b8381f1eafd458f5eb6db52773`

- `docs/oracle-reviews/probes/capture-driver-errors.mjs`: `6732dad256dd186468b248fa74e8aa8c2c6c7d19`

## Repeated diagnostic reports

Review 6500163976 found that one current capture error could account for an
unbounded number of matching unhandled reports. The diagnostic probe varies
the excess over two and three reports for one capture error. Both controlled
cases incorrectly became ownership observations before the repair. The driver
now consumes a capture report when matching its mirror; remaining host reports
are rethrown after cleanup. The two excess-report cases now emit zero
observations, while the single mirror and clean-run controls retain their
previous outcomes. The manual probe now has 22 modes.

The same review proposed extracting this diagnostic classifier into a new
oracle-owned helper. Its permanent classification coverage is outside this
PR's approved manual-reproduction scope. The script remains supporting
evidence, with no oracle mutation credit. No new product law is introduced.

At source head `938e2e2f`, the real Windows run passed all 34 ownership checks
and killed all four authored mutants with zero crashes or gaps, using Node
24.8.0 x64 under Windows ARM64 emulation. Reports were retained before the
repeated-report guard was changed. The guard's final receiving check is
recorded separately before merge.

After the repeated-report guard, all 34 real local ownership checks pass
and all four authored mutants are killed by `launch ownership`, with zero
crashes or gaps in the explicitly partial sensitivity run. ESLint passes;
the JavaScript semantic check still has nine base diagnostics and zero new ones.

## Final Windows receiving check

At source head `df5daf29238b0c9b0b5707de3a72958a733837f7`, the final
Windows run passes all 34 ownership checks and kills all four authored mutants
under `launch ownership`, with zero crashes or gaps in the partial sensitivity
check. All 22 manual diagnostic scenarios pass. This uses Node 24.8.0 x64,
CI's exact executable build, on Windows 11 ARM64 emulation. It does not claim
native x64 hardware equivalence. The reports were downloaded and the temporary
VM was shut down cleanly.

The final functional source identities are:

- `packages/oracles/oracle-gaps/capture-setup.mjs`: `be8247cf222df4c3b6fada487f8f576481ebae9b`

- `packages/oracles/oracle-gaps/gap-report-capture-records-oracle.property.test.mjs`: `a40a4f857ecf297026a57462dd354768d2db8492`

- `packages/oracles/oracle-gaps/capture-bootstrap-mutants/semantic.json`: `e1763dd644f908b8381f1eafd458f5eb6db52773`

- `docs/oracle-reviews/probes/capture-driver-errors.mjs`: `e396b0edd9866d86c32bc8515554ae51ae4ea619`

## Manual probe early settlement

Review 6500266857 found that the manual probe waited only for installation of
its controlled timer. If driver setup rejected first, that wait never
completed. Controlled fixture rejection and an actual missing runtime-source
copy both reproduced an unsettled top-level await (Node exit 13) before the
probe could report the failure or remove its temporary directory.

The manual probe now races timer readiness against driver settlement. It
reports an early setup failure and runs cleanup without trying to invoke an
uninstalled timer. Both pre-timer histories and all prior controls pass: 24
manual scenarios in total, with no temporary directories remaining. ESLint
and formatting pass. The production source and registered owning oracle are
unchanged, so their final Windows and four-mutant evidence above remains for
those exact functional source identities. The manual assertions supply no
oracle mutation credit.

The repaired manual probe source is `4e9678c25c12f07112e8181106ac2d5410b050ec`.

## Changed-site check and clock-state cleanup

The standard component check with changed-line selection at `938e2e2f` passed
all 188 baseline checks twice (872.0 s and 752.8 s; no nondeterministic tests).
It killed the `inTest` false-to-true mutant under `capture record fidelity`,
then stopped at a timeout for the initial `clocked` value, after 17 of 186
selected checks. That incomplete attempt supplies no passing changed-site
mutation verdict.

The initial `clocked = false` write is redundant. Native work records its
clock state in `nativeClocked`, and `beginTest` sets the per-test flag from that
state. Existing reads use boolean conditions. The final cleanup retains the
initialized `let clocked` binding before callbacks and removes the redundant
initial value. Native-event and test-start assignments remain unchanged. This
removes executable initialization code; no law, model, history, ownership list,
observation, or timeout is weakened. The final receiving check includes the
same continued-property witness that killed the bad `inTest` state, as well as
the startup and late-event ownership histories.

After removing that default, all 35 focused receiving checks pass. The bad
`inTest` state and all four authored startup/telemetry mutants are killed
under the existing capture and ownership laws, with zero crashes or gaps.
This five-mutant sensitivity check is explicitly partial.

At cleanup source `a83b817c`, Windows on Node 24.8.0 x64 passes all 35
focused baseline checks and all 24 manual diagnostic modes. The four authored
mutants are killed by `launch ownership`. The combined five-mutant diagnostic
runner exits 1 because the additional automatic `inTest` mutant exhausts its
copy budget after five tests, before reaching the continued-property witness;
its result is `uncovered` with a detected timeout, not a kill.

Running that same existing fixed-seed continued-property witness first in a
separate focused gap check kills the `inTest` mutant under `capture record
fidelity`. No production, oracle, expected result, or time limit changes for
that ordering probe. The five selected changes are therefore detected across
the focused Windows runs; the earlier combined timeout remains recorded.

To reproduce that ordering check, use a task-local Vitest configuration beside
`oracle-gaps/vitest.config.mjs` with the following test selection:

```js
import config from './vitest.config.mjs'
export default {
  ...config,
  test: {
    ...config.test,
    include: ['gap-report-capture-records-oracle.property.test.mjs'],
    testNamePattern:
      '^oracle-gaps[.]capture-test-records(?: | > )fixed seed 20261209: continued property task$',
  },
}
```

Run the gap check's `start`/`watch` interface with that configuration,
`--source oracle-gaps/capture-setup.mjs --seed 20261210 --contexts 1` and
`--only oracle-gaps/capture-setup.mjs:M172` at the recorded source commit.
This selects an existing history; it changes no registered oracle or timeout.

## Final changed-site and CI results

At functional source `a83b817cf3265edc353962fe396d640a5d6bdb44`, the final
standard component check passes all 188 baseline tests twice (637.2 s and
640.3 s), with no nondeterministic tests. It kills the remaining changed-line
`inTest` mutant under `capture record fidelity` and finishes with zero gaps and
a non-provisional report. All component histories remain selected. The source
selection uses `--diff-base 7ee4b1a7`, so this is a completed check of changed
production sites, explicitly partial for the whole module. It is not a claim
that the earlier unchanged fallback-state timing results have been closed.

The source head also passes the complete GitHub PR workflow:
https://github.com/TanStack/oracles/actions/runs/51654756258.
CodeRabbit's latest completed source review covers `df5daf29`; its later
check was skipped. The subsequent manual-probe scheduling repair and redundant
clock-initializer removal have the separate evidence recorded above. The
startup/telemetry oracle's law, model, histories and ownership are unchanged
since that review.

The review ledger accounts for 22 items: 10 fixed-now, 10 duplicate, 2 accepted-design. No review item remains open. Earlier whole-module timing limits are recorded separately above.

Final production source identities:

- `packages/oracles/oracle-gaps/capture-setup.mjs`: `7b6d1c8dd2da9d45da01feb36be9cb1894599359`

- `packages/oracles/oracle-gaps/gap-report-capture-records-oracle.property.test.mjs`: `a40a4f857ecf297026a57462dd354768d2db8492`

- `packages/oracles/oracle-gaps/capture-bootstrap-mutants/semantic.json`: `e1763dd644f908b8381f1eafd458f5eb6db52773`

- `docs/oracle-reviews/probes/capture-driver-errors.mjs`: `4e9678c25c12f07112e8181106ac2d5410b050ec`
