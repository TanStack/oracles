# Preserve optional call continuations during instrumentation

Starting revision: `0175017bf0fbae54441bbf58474ebe2e330768d7`.

## Law and repair

Reuse the existing inert-instrumentation law of
`oracle-gaps/gap-report-mutant-validity-oracle.property.test.mjs`, and gap-report
law 3: a test that passes alone passes under the CLI. With no mutant active,
instrumentation must preserve the authored program's result, throw and getter
reads. TypeScript erases non-null assertions, so they cannot introduce a
JavaScript optional-chain boundary.

TanStack DB's exact B-tree bucket receiver exposed this failure:

```ts
group.buckets?.get(exact)!.add(key)
```

The instrumenter treated `get(exact)` as a standalone value because its direct
parent was a non-null expression. Its value wrapper ended the optional chain.
When `buckets` was absent, the original skipped the continuation while the
instrumented baseline tried to read `.add` of undefined. No mutant was active.

The repair follows call uses through expression wrappers before deciding whether
its consumer is a property read, element read or call. Those calls already lie
outside the documented `value-undefined` operator domain. The existing wrapper
predicate also serves the downward unwrap used for direct-eval recognition.
Original source text remains intact. In particular, parentheses that end an
optional chain keep that behavior.

## Oracle grammar and independence

The existing validity owner gains a property for its inert-instrumentation law.
It generates:

- no wrapper, non-null assertions, `as`, angle-bracket type assertions,
  `satisfies` and parentheses;
- one to three repeated wrappers;
- property, element, call and method continuations;
- integer values from -5 through 5.

Every history runs nullish and present receivers. The reference executes the
original TypeScript program after ordinary type erasure. The production driver
calls the real `instrument`, executes its output with no mutant active, and
records the result, throw name and reads of a counted getter. It never derives
expectations from the instrumenter's AST classifications or its output.

The required constructed state keeps a non-null continuation while retaining
generated depth, consumer and value. Both seeded and random campaigns run five
constructed histories for that state, plus their existing 80 generated histories.
A fixed history retains the original absent-bucket/get/add shape. All three
forms use the same model, driver and comparison. The calibration introduces a
TypeError into the absent-receiver observation and must fail that comparison.

Preservation relation: the same observations at the return checkpoint, under
the existing law. The grammar changes, not the expected semantics. The
expression, wrapper and consumer determine the legal program; receiver presence
separates optional short-circuiting from an ordinary call; result and getter
reads distinguish preserved behavior from a new throw or changed evaluation.
Differential execution fits this source-transformation promise more directly
than a second hand-written AST evaluator. No new product policy is adopted.

## RED, GREEN and mutant

The new grammar ran before the production edit. It rejected unchanged
instrumentation at `returned`, under `instrumentation with no mutant active is
inert`. One shrunk history is:

```json
{ "wrapper": "non-null", "depth": 1, "consumer": "property", "value": 0 }
```

The fixed absent-bucket method history also failed. The initial scratch
calibration had reversed callback arguments and threw independently; that
calibration error is excluded from the RED evidence. Its signature was repaired
before the final run. The original semantic comparison failures stand separately.

After the production repair, all 11 registrations of the new property pass,
including calibration and determinism checks. An authored mutant replaces the
call to `outerExpression(node)` with `node`, restoring the old receiver-use
classification. The gap check rejects it through the semantic law on a
reproducible route: one selected mutant, one killed, zero gaps, no baseline
failure and no nondeterministic tests.

The full existing validity owner also passes 33,406 tests in its unmutated
baseline. Its gap-check confirmation uses the same authored mutant and source.
Local source and oracle lint pass, and the package build passes.

Commands from the repository root:

```sh
pnpm --filter @tanstack/oracles build
node packages/oracles/oracle-gaps/index.mjs \
  --package packages/oracles --source oracle-gaps/schemata.mjs \
  --config vitest.2502-continuation.local.mjs \
  --mutants /tmp/2502-framework-mutants --only authored:lose-wrapper-use \
  --contexts 1 --seed 44500301 --out /tmp/2502-framework-continuation-green-final
pnpm exec eslint \
  packages/oracles/oracle-gaps/schemata.mjs \
  packages/oracles/oracle-gaps/gap-report-mutant-validity-oracle.property.test.mjs
```

The scratch config selects this property in the existing validity owner, in
Node with coverage disabled. The broader validation config selects the full
owner. Artifacts: `/tmp/2502-framework-continuation-red`,
`/tmp/2502-framework-continuation-green-final`, and
`/tmp/2502-framework-validation`. Scratch files are not part of the release.

## Reach-index refactor for the complete receiving run

The broad self-audit passed its 33,406-test baseline, then spent over ten minutes
building reach lists. `baselineOf` copied a site's entire growing test list for
every appended key. The original run was stopped by its recorded PID, preserving
that passing baseline without claiming a completed audit.

The replacement appends to each freshly allocated internal list. It changes no
returned order, membership, classification or public law. The existing
classification oracle's 282 tests pass both before and after; its ownership now
explicitly names `baselineOf`. A mutant that replaces the list with only its
latest key is killed on a reproducible route, with zero gaps and no baseline
or determinism failures. No model, grammar, generated run budget or expected
classification changed for this refactor.

A supplemental deterministic probe uses 2,000 test records that each reach four
sites. It counts array elements visited through the standard array iterator
during `baselineOf`. The old code visits 8,010,000 and the new code visits
14,000, while every site retains all 2,000 keys. This count includes other
array iteration in the function; it is not an elapsed-time claim or a new
product work threshold. Probe and results are
`/tmp/2502-reach-index-probe.mjs` and `/tmp/2502-reach-index-{before,after}.json`.
The oracle reports are `/tmp/2502-framework-classify-{before,after}`.

The final combined audit is `/tmp/2502-framework-validation-final`. Both
unmutated passes run 33,688 tests (33,406 validity and 282 classification), with
zero nondeterministic tests. The two authored mutants, lost wrapper context and
lost prior reach, are killed on reproducible routes. The report has zero gaps,
zero crashes and zero unowned warnings. It judges both changed source files
through the existing owners. The DB receiving audit remains the five-mutant
audit below.

## Receiving evidence

With this fix applied to its pinned oracle-tool version, TanStack DB's cursor
and WHERE owners pass the instrumented baseline: 76 and 29 tests respectively,
with no nondeterministic tests. The gap check kills all five review mutants:
zero-as-unbounded limits, wrong ordering paths, insert/update relabeling,
comparator-group substitution for exact buckets, and stale bucket reuse after
writes. There are zero crashes, zero unowned warnings and zero gaps in that
selected audit. The normal five-file DB run passes 623 tests.

The receiving result uses the same patch on the installed dependency, not a
substitute source path. Artifacts: `/tmp/2502-gap-installed-patch/summary.md`
and `results.json`. DB production source and product expectations are unchanged.

## Limits

This repair judges a synchronous bounded wrapper grammar. It observes error
names, not messages, and the counted getter reads. It does not establish
asynchronous interleaving or every possible optional-chain syntax. The selected
source mutant proves the repaired distinction; it is not an exhaustive mutation
audit of the instrumenter. The existing validity owner's wider limits remain.
