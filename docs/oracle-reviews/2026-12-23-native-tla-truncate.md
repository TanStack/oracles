# Complete truncate-readiness owner through TLA

The first prototype ran the complete expected-answer side of
`packages/db/tests/truncate-readiness-oracle.test.ts` through TLA:
**63 original histories and 324 observation points passed with all four old
TypeScript predictors/checkers disabled.** It covered both properties in
the file, while leaving DB's source and registrations unchanged. The later
actual-registration migration is recorded below.

## Frozen contracts

The existing `truncate-readiness.replacement-intent` law promises that the
last truncate in a transaction determines readiness intent. An omitted or
true intent makes a nonfailed Collection ready; `markReady:false` preserves
its current status. A loading error is terminal for that sync run, so
replacement rows still apply while status remains `error` at every
publication. A held optimistic row survives the replacement until its
handler settles. A later independent replacement clears the rows and follows
the same status rule.

The existing `truncate-readiness.reentrant-batches` law promises that
reentrant replacements queue behind the current publication and compose into
the final replacement's readiness intent. Its status-event sequence is
exact: no readiness event for a final false intent, or one `ready` event
otherwise. Its final key is 3.

Authority is the opening contract and law blocks of the existing owner,
the glossary's final loading-error rule, and the Collection sync-lifecycle
documentation it cites. No law, case, public cut, observation, reach
requirement, calibration, or run budget was removed or relaxed.

The preservation relation is **the same complete observations at the same
cuts**. The design-grammar trigger applies because this replaces an existing
model. The unchanged case tables supply:

- 54 replacement histories: loading/ready/error, held/unheld optimistic
  transaction, and every pair of omitted/true/false truncate intents.
- Nine reentrant histories: every pair of those intents on an initially
  loading Collection.

Replacement histories have five cuts, or six with a held optimistic row:
replacement status, replacement rows, optional held row, settled status,
later replacement status, and later replacement size. Reentrant histories
observe subscriber entry, final status/event sequence, and final keys.

## Model and observation mapping

[`TruncateObservations.tla`](native-tla-truncate/TruncateObservations.tla)
extends the unchanged `ReceiptSettlement.tla`. Its original `AcceptTruncate`,
`FinishRecovery`, and `HandlerReturn` actions supply the immediate-truncate,
receipt-observation and optimistic-settlement protocol. The added
observation layer supplies the target owner's status and exact row/key
promises, which the original receipt abstraction does not describe.

The parts and their jobs are:

| Part                                         | Job and witness                                                                                                                                                                                     |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Original receipt state `s`                   | Distinguishes immediate truncate application from an ordinary held write, and a persisting optimistic transaction from one whose handler returned. The held-row cut must still expose `optimistic`. |
| Current Collection status                    | A failed sync run cannot regain readiness. Error followed by default replacement distinguishes this from an unconditional-ready rule.                                                               |
| Last-intent rule                             | Selects readiness for each transaction/batch. A true first intent followed by false must not make the final batch ready.                                                                            |
| Observation stage                            | Aligns the existing driver cuts with model actions and the first replacement's payload versus the later empty replacement.                                                                          |
| Family and initial persistence configuration | Separate ordinary replacement from reentrant batch observations, and held from unheld paths.                                                                                                        |

First-intent inputs remain distinct action signatures, but no model state
stores them: the contract makes only the final intent observable at these
cuts. Histories still send both truncates through production. Default and
explicit true also remain distinct inputs even when their allowed results
agree. No `VIEW` or `SYMMETRY` reduction is used.

The imported receipt model has a recovery bracket. Here it is model-only
setup around the core truncate and receipt-observation cut; the driver does
not run persisted scoped recovery. Three independent reachability controls
reconstruct the bracket through the original `Init` and `StartRecovery`
actions and must fail `PreparedCutUnreachable`. This avoids assuming an
unreachable starting state.

An alternative was to expand every internal protocol step into an adapter
checkpoint. Observation-level TLA actions keep the existing public cuts and
require no adapter API extension. The receipt model's prior-write and fresh
demand histories remain separate; they are not silently credited to this
core receiving path.

## Transient publication checks retain their freedom

The replacement owner checks a committed status and every status seen by its
change subscriber or status listener. It permits any publication count. The
old and new checks are the following equivalent relations, where `owed` is
the status from TLA:

```text
committed = owed AND every publication status = owed
committed = owed AND every publication status = committed
```

The recorder therefore observes the actual committed status and the actual
relational fact `publicationsAgree`. It computes no expected status. TLA
supplies both owed values. A transient wrong publication makes the second
field false, even if the committed status is later correct. The retained
calibration that appends `ready` to a failed run's later publications rejects
at `later replacement status`.

Six compatibility controls keep zero, one, and three repeated matching
statuses allowed in each replacement model. Reentrant status observations
retain their full ordered array, including exact event count, because that
property's contract specifies it.

## Production driver and disabled reference

A temporary TypeScript AST transform exposes the original `cells`,
`reentrantPairs`, `runReplacementCell`, and `runReentrantPair`. It preserves
the actual Collection calls, callbacks, failure, commit, receipt await,
optimistic-handler release, reentrant writes and cleanup. Assertions become
data observations. The transform refuses unconverted assertion calls in
native driver bodies.

In native mode, these functions throw if called:

- `expectedReplacementStatus`
- `expectedLaterStatus`
- `expectReplacementStatus`
- `expectReentrantStatuses`

The old `expectedStatus` declaration and inline expected arguments are also
removed before evaluation. TLA supplies every expected field; JavaScript only
maps authored inputs/actions, decodes the alias's scalar/sequence/row-tuple
values, and records actual facts. Audit mode retains the original expected
expressions and comparisons as an independent comparison.

## Reproduce and results

After building the oracles package with the dependency-verification overrides
required by `AGENTS.md`:

```sh
node docs/oracle-reviews/native-tla-truncate/compare-truncate.mjs /path/to/tanstack-db
TRUNCATE_AUDIT=1 node docs/oracle-reviews/native-tla-truncate/compare-truncate.mjs /path/to/tanstack-db
```

Run this original transformation probe against an unmodified DB checkout at
the recorded base commit, rather than the subsequently converted registration.
The runner prints a fresh artifact directory containing the generated test,
TLA modules/configurations, and full JSON result. It records and checks the DB
commit and input hashes before and after the run. The saved
[`result.json`](native-tla-truncate/result.json) is against DB commit
`ff10ca7f170f676d0df5440db5b8cf8036912be4` and `tla@0.0.24`.

- Native: 63 histories and 324 observations, **zero old predictor/checker
  calls**, including the retained corrupted-driver runs.
- Audit: the same histories and observations; **225 old predictor/checker
  calls** on the clean cases, with all original comparisons passing.
- Both runs have observation digest
  `e1d9c44f1e52f9004f909da3b6c28b8f4c4cfa476ca41cd50e9dfe1d28ffa59e`.
- `initial-error` is required, predicted by TLA, and reached in **18**
  replacement histories in both runs.
- Three completed graphs contain **38 states and 92 transitions** in total.
  There are no unexplored states, reductions, or fairness assumptions.
- Test execution takes about **0.7 seconds**. Each preparation has a
  five-second deadline and explicit 100-state/200-transition bounds. The
  one-worker integration run has a 30-second failure backstop.

Checks demonstrate sensitivity and preserve the source owner's controls:

- **17 field corruptions** reject wrong statuses, publication disagreement,
  lost initial-error reach, wrong rows, a lost held optimistic row, wrong
  later size, missing reentrant entry, wrong event sequence, and wrong keys.
- **14 checkpoint controls** corrupt every cut of each held/unheld/reentrant
  path. Every comparison rejects its wrong value.
- **All three original calibrations remain:** a run that never fails, a
  failed run's later replacement publishing ready, and a replacement keeping
  the initial rows. TLA rejects each at its original intended checkpoint.
- Six compatibility controls preserve unconstrained publication counts.
- Three negated reachability controls reconstruct the original protocol
  bracket. Two wrong formal configurations fail their intended invariants:
  `HoldTruncate` at `TruncateVisibleOnAcceptance`, and
  `DelayAcceptanceSignal` at `AcceptedSignalFollowsAcceptance`.

ESLint, formatting and `git diff --check` pass. No DB defect was found; there
is no production RED/GREEN claim. This experiment changes no adapter or DB
production source and claimed no production-mutant coverage. The later actual
registration conversion adds the before/after gap comparison described below.

## Limits

This replaces the expected-answer side of the entire two-property
truncate-readiness owner. It does not replace the complete optimistic-history
model or the generated multi-receipt load oracle. The underlying
`ReceiptSettlement.tla` remains an exploratory abstraction; only the existing
truncate laws and their receiving paths are exercised here. Persisted recovery,
prior accepted writes, fresh subset success, receipt rejection, and arbitrary
runtime progress remain outside this experiment.

## Actual oracle-registration migration

The next experiment changes the real two-property DB owner, rather than a
transformed standalone harness. All four TypeScript predictors/checkers and
the old assertion-judgment transport are removed. `model` calls TLA's pure
prediction and `check` judges the semantic trace through the same prepared
graph. The production driver retains every Collection operation and existing
cut, including the optional held row and exact reentrant status sequence.

The original law statements, limits, ownership lists, 54 replacement cases,
nine reentrant cases, `initial-error` declaration, labels and three bound
calibrations remain. A failed replacement commit records its explicit return
obligation before rethrowing; unobserved setup and production failures remain
driver errors. Reach metadata stays visible to the framework and the actual
initial-error fact is also compared to TLA.

The DB checkout contains `TruncateObservations.tla` beside its original
`ReceiptSettlement.tla`, plus a typed loader in
`packages/db/tests/truncate-readiness-tla-model.ts`. Native filesystem
resolution is needed in jsdom: Vite rewrites a literal module-relative
`new URL` as a browser asset URL. Using Node's `fileURLToPath` and `resolve`
avoids that rewrite. No adapter API change was required.

The converted registration passes the original 69 tests through a focused
gap-check preflight, including all three retained calibrations. Explicit
ESLint, the repository's changed-file oracle lint and a focused TypeScript
check pass. A direct worker probe confirms the same three graph sizes,
with each preparation taking under 0.1 seconds on the development machine.

This is an unreleased cross-repository prototype. Both mutation campaigns
use a physical copy of the same built native adapter so imports resolve DB's
Vitest 5, rather than the adapter checkout's Vitest 4. The optional
`tla@0.0.24` engine and exact compiler dependencies are supplied locally.
DB's committed framework pin is still `0.0.9`, which has no `/tla` export.
Landing needs a framework release, the corresponding DB upgrade and a
pinned TLA development dependency. No local `file:` pin, publication or push
is part of this experiment.

The actual-registration campaigns use seed `20261223` and the same 1,292
stable mutant keys. Run `dc063fb0e139` is the unchanged registration;
`53bc332e615d` is the native registration. **All 63 old kills are retained.**
The native version kills 64, with no lost kills, and both pass all 69 tests
without typecheck diagnostics. The [key-by-key evidence](native-tla-truncate/registration-comparison.json)
records report hashes, input hashes and every retained kill.

The one additional kill removes the lifecycle transition table's `loading`
entry (`collection/lifecycle.ts:M12`). The baseline classified it as uncovered
with a detected crash. The native checker rejects it under the existing
replacement-intent law; a local single-mutant gap replay (`8fe0c544c9e4`)
confirms it. Recording the explicit commit-return violation lets the native
checker retain that evidence even when cleanup also throws.

Both focused reports still contain **813 gaps**, including 65 owned
production-crash outcomes. Uncovered outcomes change from 416 to 415 because of that extra
kill. No production source changed, no ownership was narrowed and no broader
coverage closure is claimed. The full reports are retained locally under
`/tmp/tla-registration-migration/tla-gap-before` and `tla-gap-after`.

## Model validation is now enabled

The [independent model-validation pass](2026-12-23-native-tla-validation.md)
checks the original receipt, readiness and retirement protocols, plus deletion
controls, with tla-ts and independently pinned TLC. The actual truncate
registration now prepares `TruncateValidation.tla`, whose state and action
properties restate its existing laws separately from the model's transition
and observation definitions. Three native configurations pass and twelve
wrong TLA variants fail their intended property.

A full repeat of the production mutation campaign with these properties
enabled, `8f6ac829091a`, passes 69 tests, retains all 63 baseline killed keys
and the extra kill, and still reports 813 gaps. The validation layer preserves
all allowed actions, observations and state identity relationships.
