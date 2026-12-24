# Native capture state during setup

The existing `oracle-gaps.capture-child-ownership` law assigns native events
only to the execution that launched them. A completed execution's event must
not enter another test's rows, including when the event is already pending
while the next capture installs its input-read listener. Authority is the
README's native-telemetry promise and the documented ownership rule on
`capture-setup.mjs#foldChildren`. The model, law statement, limits, comparison,
run count, fixed seed, and existing constructed histories are unchanged.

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
`children` checkpoint. Its observations remain both tests' hit sets,
pre-test ownership state, local-context fidelity, and final-fold cut count.
The pure model gains no state or branch. Event arrival during setup is a
history dimension, not a new expected result.

The parts list used for the design-grammar check is:

- The startup-event kind positions a completed owner's event before capture
  initialization. It varies over `none`, `hit`, `infect`, `calls`, `cut`, and
  `outcome`.
- The existing test pair varies duplicate display names, late completion,
  final-fold cuts, site IDs 1–8, and child-context options.
- The unchanged model predicts ownership from the test pair. The completed
  owner's startup event adds no hit or cut to either execution.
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
The source change relocates existing initializers and adds two explanatory
comment lines.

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
assertions are diagnostic evidence and supply no oracle mutation credit. The
maintainer's decision to retain it as a one-off script or give it an owning
oracle is pending; this remains a merge gate.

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
