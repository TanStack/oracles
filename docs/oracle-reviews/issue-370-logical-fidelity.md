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
primitive operand inputs, completion, ordered operand reads, and per-site
logical evaluation counts. There is no persistent model state. JavaScript evaluates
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

Calibrations corrupt completion, operand effects, logical reach, metadata,
reference identity, complete vectors, switch callbacks and emitted size. Six
authored controls restore frozen grouping, false dead evidence, nested
duplication, invalid nullish edits, false dispatch infection and omission of
valid inner nullish edits.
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
- Range: two to four operators per generated chain, up to six nested islands
  (eight for the growth law); Boolean, nullish, numeric and string
  values; January days 28–33. Fixed seed 370 and an unseeded campaign share
  the same grammar. Each required state has a constructed history.
- Exclusion: a top-level one-operator chain and a flat five-operator chain are
  outside the fidelity grammar; grouped histories still contain single-operator
  regions, and the existing validity grammar judges single operators directly. Invalid edited programs are independently parsed and omitted from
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

## Review repair and validation

The initial implementation at `e4c0ef59` had two production defects: unsound
repeated-local evidence after regrouping, and multiplication of nested logical
alternatives. The adjacent JSON links the historical record at that commit and records
the repaired contents by SHA-256, with separate RED, GREEN and mutant evidence.

`a && a && b` differs from its first token edit on one of four Boolean input
pairs, but carried dead-code evidence. `(a && a) && b` differs on none of the
four pairs and remains a passing control. The metadata oracle varies repeated
reads, prefixes, grouping, holder contexts and coercion effects. Its extension
failed before the metadata repair (10 of 19 test units), then passed.

At nesting depths four, six and eight, the reviewed emitter produced 21,216,
194,880 and 1,757,856 characters from 75, 99 and 123 source characters. Sharing
nested original forms reduced these to 3,816, 7,336 and 11,944 in the same probe.
The growth oracle fails on the old emitter, shrinking to depth six, and passes
on the shared representation. Source sharing was drafted as a semantic refactor
under the passing fidelity baseline; the numeric growth law was approved later.
Its historical RED therefore demonstrates the size defect, rather than a
RED-first sequence for that refactor. The approved deterministic bound is 128 times
source characters times (mutation sites + 1). Focused oracle units have a
five-second timeout.

The oracle now varies independently grouped nullish expressions, nested
regions, negation, ternaries, comma expressions, call arguments and active
non-logical mutants in operands. `a ?? (b ?? c) ?? d` requires exactly its
middle swap. Selection cannot discard that valid edit with its invalid
neighbors. Reference-valued logical results retain their input-relative
identity. The existing tree model parenthesizes composite operands, so its
node swaps still implement literal token edits within that grammar.

Implementation freedoms: hit callback order and variant-selection order are
free; per-site evaluation counts and ordered operand effects are contractual.
Adjacent forms considered were complete whole-region alternatives (simple but
multiplicative), context-specialized nested originals (the chosen form), and
shared runtime thunks (would introduce new scopes and change evaluation
contexts). No thunk or operand closure is introduced by the chosen emitter.

Run the reproducible focused gate from the repository root:

```sh
export pnpm_config_verify_deps_before_run=false npm_config_verify_deps_before_run=false
pnpm --filter @tanstack/oracles run test:oracle-gaps:logical
```

It uses the committed `vitest.logical-self.config.mjs` and eight authored controls
in `oracle-gaps/logical-mutants`. Its report gate checks baselines and semantic
kills, because the CLI itself can exit zero with gaps. Linux and Windows CI
invoke this gate. It is intentionally a selected control run, not full source
mutation closure. The latest gate passes 247 focused units and kills eight controls under their
expected laws; historical six-control runs preceded the repeated-group and
global-getter controls.

A full owner check uses the committed `vitest.fast-self.config.mjs` over
`schemata.mjs`, `mutation-switch.cjs`, `args.mjs`, `ending.mjs` and `report.mjs`.
Its result is tracked separately; selected controls never substitute for it.
All edited oracle files and their import graphs pass checkJs, including the
48 pre-existing diagnostics identified by review and 11 further diagnostics
in the edited subprocess oracle. The type repairs preserve runtime code except
for equivalent oracle-harness type narrowing and forwarding calls.

Run the real CLI cold/daemon/cache witness after building the package:

```sh
node docs/oracle-reviews/issue-370-integration.mjs
```

It creates a unique OS temp fixture, prints its artifact directory, checks both
logical swaps in all three runs, and stops its daemon in a finally block.
Earlier gap reports for regrouped logical sites should be rerun: they judged
the AST grouping rather than the reported token edit.

## Reproduce RED on immutable production

Use a disposable OS temp tree, with the current oracle files and built framework
but unchanged historical instrumenter. Run from the repository root. No install
or tracked-file edit is required. Choose `8b8a3d1ee4dcfffcc331069c9d2026e39d054902`
for the token-fidelity defect or `e4c0ef59` for the metadata and source-growth
defects. The command prints each failing checkpoint and its replay line.

```sh
export pnpm_config_verify_deps_before_run=false npm_config_verify_deps_before_run=false
pnpm --filter @tanstack/oracles build
red_tree=$(mktemp -d "${TMPDIR:-/tmp}/oracle-370-red.XXXXXX")
git archive e4c0ef59 | tar -x -C "$red_tree"
ln -s "$PWD/node_modules" "$red_tree/node_modules"
ln -s "$PWD/packages/oracles/node_modules" "$red_tree/packages/oracles/node_modules"
ln -s "$PWD/packages/oracles/dist" "$red_tree/packages/oracles/dist"
cp packages/oracles/oracle-gaps/gap-report-logical-*-oracle.property.test.mjs "$red_tree/packages/oracles/oracle-gaps/"
cp packages/oracles/oracle-gaps/vitest.logical-self.config.mjs "$red_tree/packages/oracles/oracle-gaps/"
cp packages/oracles/oracle-gaps/mutation-switch.cjs "$red_tree/packages/oracles/oracle-gaps/"
cp packages/oracles/oracle-gaps/gap-report-subprocess-oracle.property.test.mjs "$red_tree/packages/oracles/oracle-gaps/"
# For the original token-fidelity defect, substitute 8b8a3d1e below.
git show e4c0ef59:packages/oracles/oracle-gaps/schemata.mjs > "$red_tree/packages/oracles/oracle-gaps/schemata.mjs"
node "$red_tree/packages/oracles/oracle-gaps/index.mjs" --package "$red_tree/packages/oracles" --config oracle-gaps/vitest.logical-self.config.mjs --source oracle-gaps/schemata.mjs --sample 1 --contexts 1 --no-store --out "$red_tree/red-report"
```

The bounded Boolean-chain probe enumerates every operator arrangement with two
through four operators on every Boolean tuple. On the merged base, 228 of
2,496 flat site/input pairs (9.13%) disagree with the literal edit. Explicitly
parenthesized controls have zero disagreements in 2,496 pairs. The repaired
emitter has zero disagreements in both sets. Reproduce the counts and source
sizes with `node docs/oracle-reviews/issue-370-probes.mjs`. This domain does not
estimate effects on arbitrary JavaScript programs.

## Optional-call coverage found during gap closure

The full switch check initially killed 93 of 116 mutants, leaving 23 gaps
in `open`, `ran` and `chain`. Independent raw optional-chain programs exposed
16 of them across 1,216 source/site/input-sequence comparisons, with no baseline
disagreement. The committed subprocess oracle now varies skipped calls, nullish
returns, ordered reuse after exceptions, argument counts and returned identity.

Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-11: preserve and test
tolerant helper behavior for missing and consumed keys. `ran` supplies empty
arguments; a missing chain record means no recorded short-circuit. A flat
command journal checks pending openings, completions and consumption, plus
callbacks and numeric earlier-link propagation. Direct helper frames are judged
independently of source-level reentrancy, which remains tracked in issue #162.
The final switch run kills all 116 generated mutants with zero gaps.

The changed-line check against `e4c0ef59` kills all 88 selected mutants, with
zero gaps. Its four initial metadata gaps exposed missing positive identity
controls. Extending those controls to three- and four-read groups then found
a regression in the first repair: valid marks were lost in `(a && a && a) && b`.
The extended oracle failed before the repair. Stable-local identity recognition
now follows the remaining AND operands to the grouping boundary. A counted
global getter protects the distinction between stable locals and effectful reads.
The eight authored controls run separately in the CI gate, including controls
outside those changed lines. These remain selected checks; the whole-source
owner check is recorded separately.

`vitest.logical-validation.config.mjs` runs every unit in the edited logical
and subprocess files, including loader properties omitted from the short
feedback loop. Its latest complete file baseline contains 322 tests, with no skips. The broader
21-file baseline passed 35,194 tests, including all 33,397 validity units and
215 static units, before its determinism repeat and source mutation phase.
This broad snapshot predates the additional optional and positive-mark tests;
their current baselines are checked separately.

## Broad validation disposition

The latest full owner check passed 35,249 tests across all 21 oracle files,
with no nondeterminism. The earlier default-heap attempt ran out of memory.
The larger-heap attempt completed baseline validation but spent over five hours
on one mutant in the probe-form oracle. Kyle Mathews requested stopping the
broad gap run and sending this PR on 2026-12-15.

Before stopping, 16 mutants produced results: 13 killed and three open coverage
gaps in `schemata.mjs#isAnchor`. `M16` changes the OR at line 99 and survived.
`M19` removes `ts.isMethodDeclaration(node.parent)` and `M20` removes
`ts.isAccessor(node.parent)`; neither was reached by its owners. These are
retained as open coverage work. The focused runtime and changed-line results
above remain passing evidence, without a claim of full source mutation closure.

The passing test and mutant results precede the final merge of `origin/main`
at `ef99779e`. That merge preserves the new declarations-oracle selections
alongside the logical controls. Post-merge lint and checkJs pass. The three
new oracle headers use fenced contract examples for main's law-block rule.
The broad gap run remains stopped under the decision above.

## Final review enforcement repairs

Review 6354818242 identified four further gaps. Executed probes confirmed each
one before edits. The metadata oracle now checks the object-coercion label
exactly and rejects a wrong nonempty label. Optional-program traces record
whether a method receives its original receiver, keeping argument counts.
The helper journal includes two opens, one completion and three consumptions,
with separate result and infection calibrations.

Marker-like source paths caused instrumentation to throw even for a simple
optional call. The extended oracle failed under `optional program fidelity`
on unchanged production. Marker selection now avoids the source pathname as
well as the file text. The focused gate passes 257 units and kills nine
authored controls, including restoration of the path collision. Plain paths
and multiple marker suffixes remain in the grammar. Broad mutation closure
remains intentionally incomplete under the recorded maintainer decision.

The final review check also passed all 332 units in the complete edited
logical/subprocess files, with no skips or nondeterminism, and killed all nine
selected controls. This final focused validation follows the main merge and
review fixes. The larger baseline and source-wide partial results remain
historical evidence, with their original scope.
