# Calibration insertion in the framework self-oracle

Base: `80e58a00a2c94edc590f76b222a47ecab97076cc`.
Original reviewed source: `packages/oracles/tests/oracle-property-self-oracle.test.ts`, Git blob `9c1d05d5b356ebbaae471cc66701910098928c12`.

## Preserved contract and cause

The existing calibration law in `src/oracle-property.ts` requires a stable
constructed history for each property id and calibration name. This repair
changes the self-oracle's supplied declaration, not the product law or framework.
It adds no ownership exclusions, history filters, skips, or relaxed comparisons.

The failing declaration has construction `c`, a calibration explicitly bound
to `c`, and an unused default selector for `constructed-0`. That is a valid
input because the explicit binding overrides the default. The self-oracle
then inserts an unrelated calibration without a binding. That entry inherits
the unusable default and makes the comparison child fail registration.
The missing log is reported as changed histories.

A captured original run records `calibration: cal-0` on `[0, 0]`, with origin
`constructed:c`, and no reordered invocation log. The fixture's binding rule
is `calibration.history === undefined ? spec.calibrationHistory :
(calibration.history ?? undefined)`. An explicit `null` therefore keeps the
inserted entry unbound. The driver and receiving-declaration interpreter now
use one input-construction helper. The rule comparing the original named
histories remains unchanged.

## Histories, reach, and sensitivity

The original nested, seedless regression retains the prefixed construction,
explicit selector, unused default, numeric difference and noise/throw options.
The new required construction varies the source seed, input prefix, construction
name, nesting, and unused default selector. Missing fixed names, missing
constructed names, and an enumerated selector on a generated source all belong
to this family. No generated value leaves the existing arbitrary's domain.

`bound-unused-default` requires an actual loaded comparison child and a recorded
invocation of an original named calibration. Both fixed and random campaigns
enter it twice: one fixed base and one drawn base, preserving the existing
cost policy. A bound calibration appends an item to one reordered history and
requires the existing calibration law to reject it. Normal unequal test names,
metadata, arbitrary behavior, and candidate-search outcomes keep their existing
comparisons.

The design-grammar trigger is the existing boundary's many laws. The preserved
parts are the original declaration, unused default, explicit binding, inserted
entry, and two histories. Explicit unbound insertion avoids activating the unused
default. Binding the inserted entry to an existing construction is an adjacent
input form, but adds a selection dependency to an unrelated entry. No model state
or allowed outcome changes, and no formal state model is needed.

## Evidence

- CI run `51445762817`, job `158977075400`, found the calibration violation on
  input 3 of its generated campaign, then shrank it 27 times. That is one
  failure among three visited initial inputs, not a population estimate.
- Seed `623600210`, path
  `2:0:0:0:1:0:0:0:1:1:1:1:1:3:6:6:6:6:6:6:6:6:6:6:6:6:6:6`
  reproduces the same failure on the CJS-removal branch and unchanged main.
- RED run `063310c91b8f` adds the fixed regression before the driver repair.
  One of two selected checks fails with the original calibration comparison.
- GREEN run `390e7889b9d5` passes the five focused checks after the repair.
- With the new wrong-history calibration, run `8cd4efbe4d85` passes the six focused checks in 39.4 seconds, including calibration sensitivity.
- The original CI seed/path replay also passes after the driver repair.
- ESLint, Prettier and the package TypeScript check pass.

All local executions use the gap check. These are baseline-only runs and do
not establish mutation coverage of the unchanged framework. A broader failing
RED campaign was stopped by its recorded pid while shrinking the known driver
failure. Setup/type errors from an earlier misplaced test insertion are not
counted as RED. Broader compatibility checks run separately on Arca.

## Reproduction

The following configuration selects the new fixed/generated histories and their
calibration. It does not change the registered campaigns or product input domain.

```sh
export pnpm_config_verify_deps_before_run=false
export npm_config_verify_deps_before_run=false
pnpm --filter @tanstack/oracles build
cat > packages/oracles/.scratch-calibration-focus.config.mjs <<'JS'
import config from './vitest.oracle-framework.config.mjs'
export default { ...config, test: { ...config.test, include: ['**/oracle-property-self-oracle-01.test.ts'], testNamePattern: 'calibration insertion' } }
JS
node packages/oracles/oracle-gaps/index.mjs start \
  --package packages/oracles --source src/oracle-property.ts \
  --config .scratch-calibration-focus.config.mjs --no-mutants --contexts 1
# Use the PID and LOG that start printed. Repeat watch until done.
node packages/oracles/oracle-gaps/index.mjs watch --pid "$PID" --log "$LOG"
rm packages/oracles/.scratch-calibration-focus.config.mjs
```

## Checklist and limits

ORC-001/003: the law and authority are unchanged. ORC-002/005/011: the original
metamorphic comparison still observes the real framework through Vitest.
ORC-004/007/015: the existing arbitrary admits every added history, fixed and
random campaigns remain, and recorded calls establish the required state.
ORC-006/013: the wrong-history calibration preserves the input premise and
changes the observation at the intended comparison. ORC-009: names use the
existing synthetic declaration, binding, history and invocation vocabulary.
ORC-010: temporary generated directories retain their existing cleanup.
ORC-012: source identity and RED/GREEN evidence are recorded here.
ORC-016: all new cases are inputs or calibrations of the existing oracleProperty.
ORC-008 adds no obligation because the model has no new state.
ORC-014 uses the existing real Vitest receiving driver with unchanged premises.

No runtime package behavior changes, so this test infrastructure repair has no
release changeset. It does not claim a full framework mutation audit or change
the existing campaign budgets. PR #495's packaging code remains separate.

## Main integration, 2026-12-24

Main `855b65c4` moved the shared oracle into
`tests/oracle-property-self-oracle-suite.ts` and left registration wrappers in
`oracle-property-self-oracle*.test.ts`. The original calibration edits were
carried into that suite unchanged, with every added and removed line compared
against the original reviewed patch. Main's wrapper is retained byte-for-byte.
The merged suite blob is `31b5038c0ae22b327c8c01c52faa7c87daa0842e`.

The focused gap-check baseline passes all 6 selected checks in the first
partition, including the required generated cases, original regression, and
wrong-history calibration. Lint, package typechecking, and build pass.
No law, comparison, grammar bound, budget, or ownership was weakened.
