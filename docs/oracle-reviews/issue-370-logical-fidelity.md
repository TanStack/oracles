# Issue #370: logical token fidelity

The branch first fast-forwarded to `origin/main` at
`8b8a3d1e`. The adjacent JSON record identifies the exact production and
oracle contents by SHA-256 and keeps the CLI integration results.

## Contract and design

Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-11: a logical swap
must execute the literal reported token edit, preserving its completion,
operand effects and reached sites. Invalid JavaScript edits are omitted.
Explicit source parentheses remain binding boundaries.
The existing 2026-11-09 super-region exclusion remains in force: a logical
operator controlling `super()` must introduce no site or unallocated helper
hit. Both AND- and OR-controlled constructors reconstruct this boundary.

The new `oracle-gaps.logical-token-fidelity` law owns `instrument` and the
shared mutation switch. Its parts are raw source, operator-token spans,
primitive operand inputs, completion, ordered operand reads, and ordered
logical-site hits. There is no persistent model state. JavaScript evaluates
raw source with each literal edit for the result and read trace. A separate
TypeScript walk over that edited source supplies logical-site markers;
production instead flattens regions and rebuilds precedence with stacks.
Node compilation decides which reference edits are valid.

The existing mutant-validity oracle's refinement law is strengthened:
logical swaps and returned-undefined mutants compare complete input-indexed
run vectors, rather than a distinguishability bit or a hash. No old history,
seed or calibration is removed. Its metadata and annotation laws remain.

The design-grammar triggers are the existing validity boundary's multiple
laws and the first mutation check's missing observations. The parts above
implement the approved preservation relation. Removing values misses the
original defect; removing operand effects misses duplicated/skipped reads;
removing site hits misses associative regrouping and false dispatch work;
removing syntax checks admits invalid nullish edits.

## RED and calibration

Before production changed, the new law failed through oracle-gaps at
`completed`, under `token fidelity`. The shrunk witness was a flat three-term
AND chain with inputs `[true, false, false]`: the literal first edit returns
true, while the old generated mutation returns false. The January 32 witness
also failed. Parenthesized controls passed.

Calibrations corrupt one mutant completion, an operand-effect trace, and a
logical-site trace. Three authored controls restore frozen grouping, count
dispatch as site evaluation, and re-enable invalid nullish token edits.
They are implementation-session controls, not independent reviewer mutants.

## CLI integration

A scratch package uses the actual CLI, Vitest, oracleProperty and selected
date-validator source. Its independent model accepts January days 1–31,
rejects days 0/32/33, and rejects overflow month 13. The overflow-month history
is needed to distinguish the later logical swap; January overflow alone does
not distinguish it.

Both swaps were killed by `valid date` in a cold `--no-store` run, the first
`--daemon` run, and a repeated daemon run. The repeat reused all four evidence
units, computed none, and kept both kills. Each run had a passing baseline,
zero gaps and no nondeterminism. The daemon was stopped afterwards.

## Grammar and limits

- Reconstruction: the first-AND witness, last-OR counterpart, impossible UTC
  day, explicit left/right grouping, and valid/invalid nullish chains.
- Ablation: operator identity changes precedence; chain length exposes inner
  sites; grouping fixes binding; primitive values expose value propagation;
  throwing reads expose evaluation order and short-circuiting.
- Range: two to four logical operators; Boolean, nullish, numeric and string
  values; January days 28–33. Fixed seed 370 and an unseeded campaign share
  the same grammar. Each required state has a constructed history.
- Exclusion: a one-operator chain and a fifth operator are outside the bounded
  grammar. Invalid edited programs are independently parsed and omitted from
  the expected site set; parenthesized neighboring edits remain required.
- The new oracle covers synchronous JavaScript. It does not establish async,
  generator, loader, arbitrary TypeScript-wrapper or Svelte behavior.
- Removing the super-region guard initially survived the static oracle:
  generated helpers called the runtime with an undefined site ID, while the
  constructor still completed. Recording unallocated helper hits exposes
  this defect, including the false reach/work it would add to native telemetry.
- The neighboring checks select logical/coercion validity histories and
  derived-constructor/probe static histories. They are focused checks, not a
  claim that the entire existing 33,000-plus-history validity suite ran.

## Validation scope

The final changed-line gap check passed 148 baseline tests: 35 logical-token
fidelity tests, 95 selected validity histories and 18 scope tests. All 81
selected mutants (78 operator and three authored) were killed, with zero
gaps, crashes, nondeterministic tests or failing baseline tests. The preceding
neighbor run also passed 15 derived-constructor/probe static tests; its one
guard survivor was killed after adding the super-region telemetry histories.
The new oracle is included in the fast package command and Linux/Windows CI.

Lint passes for each changed oracle and production file. The new oracle
passes `tsc --allowJs --checkJs --noEmit --skipLibCheck --module nodenext
--target es2022`. Checking the two older oracle files and their dependency
graph reports 48 existing TypeScript diagnostics on both original and
modified versions, with no added diagnostic (paths and shifted lines
normalized).

Heavy checks ran on remote Linux workers. No host lifecycle changes were
made; superseded jobs were stopped by their exact job names. The broad
enumerated validity and static baselines were stopped after exceeding this
task's useful feedback window; the focused neighboring baseline was green.

ORC-001–007, 009–013, 015 and 016 are addressed by the law, independent
references, generated/constructed histories, production driver, calibration,
recorded RED/GREEN evidence and per-input comparisons. ORC-008 does not add a
state-minimality obligation because the model is stateless. ORC-014's loader
handoff is limited to the real Vitest CLI witness; native subprocess delivery
is not claimed by this change's integration evidence.
