# Accepted IndexedDB work through TLA

The complete expected-answer side of
`indexeddb.retirement-accepted-publication` runs through
`@tanstack/oracles/tla`: **all nine original histories and 81 observation
points pass with its TypeScript row model disabled**. This is a second
read-only replacement experiment, after
[Model D](2026-12-23-native-tla-model-d.md). It changes no DB oracle
registration or production source.

## Frozen law and observations

The existing law states: “Sync work accepted before closure publishes before
caller settlement and survives closure, while the closed Collection stays
crashed.” Its authority is the finish policy of
`review-evidence/deletion-tla/retirement_oracle.tla`, the opening contract of
`packages/db/tests/indexed-db/retirement-oracle.test.ts`, and that subsystem's
`ORACLE.md`. The source model judges authority and receipts; its observation
extension supplies the row values the existing property also checks.

The grammar is the original `acceptedCells` table: insert/update/delete,
crossed with explicit descriptor close, version upgrade, and database deletion.
There is one Collection and one manual optimistic handler. Its native write
has committed and its ordinary sync confirmation has been accepted, but the
handler remains held. The Collection's authoritative base still has the
initial rows. Managed closure happens before the handler returns.

The preservation relation is the same observations at the same cuts. The
design-grammar trigger applies because an existing model is being replaced.
No law, input cell, checkpoint, comparison field, or run budget was removed.
All thirteen original assertions are retained as nine structured observations:

| Observation                      | What TLA predicts                                                                 |
| -------------------------------- | --------------------------------------------------------------------------------- |
| Accepted source remains queued   | The initial authoritative base rows                                               |
| Caller after acceptance          | Pending                                                                           |
| Native already committed         | Durable rows containing the operation's effect                                    |
| First closed-connection check    | Crashed status, an observed retirement, and no status recovery after that event   |
| Caller after settlement          | Fulfilled                                                                         |
| Source at caller settlement      | The confirmed operation's rows                                                    |
| Accepted work survives closure   | The same authoritative base rows                                                  |
| Confirmation and optimistic drop | The same public rows                                                              |
| Final closed-connection check    | Crashed status, retirement observable, and its entire status suffix still crashed |

Each closed-connection observation combines the existing helper's three
assertions. It does not demand an exact number of status events. Rows retain
typed keys, all user fields, multiplicity and values. The original IndexedDB
contract equates a missing optional field with that field set to undefined;
the recorder preserves this freedom by removing undefined-valued user fields.
It retains all other unexpected fields. Native checks deliberately reject
extra fields with values and accept the undefined neighbor.

## Model and mapping

[`AcceptedPublication.tla`](native-tla-retirement/AcceptedPublication.tla)
extends the unchanged `retirement_oracle.tla`. Its parts are:

- The original `s` record retains native commitment, sync acceptance,
  pending publication, caller settlement, connection authority and status.
  Publication distinguishes an accepted-but-held write from the same write
  after its handler returns.
- `Operation` and the authored row tuples supply insert/update/delete's
  mathematical row effects, independently of the TypeScript `apply` model.
  Mixed numeric/string keys use explicit type tags in TLA, then decode to
  their original JavaScript primitive types.
- `checkpoint` names the existing observation sequence. Read actions leave
  protocol state unchanged; the managed close uses the original `Close` action.
- The post-caller boundary combines the original `FinishHandler(1)` and
  `SettleCaller(1)` effects. The property promises no observation between
  those internal steps, so the adapter needs no checkpoint API change.

The starting accepted cut is a specialization of the original protocol,
rather than a new product assumption. For every operation, a separate
negated reachability control reconstructs that exact `s` record using the
original `Init`, `FinishRead`, `Decide`, `Admit`, `FinishNative`, and `Confirm`
actions. It must find the state and fail `AcceptedCutUnreachable`.

The older TLA model names its terminal retired status `error`; the current
production contract calls it `crashed`. The observation operator maps that
specific retired state to `crashed`. It introduces no recovery behavior.

The alternative was to add multi-action checkpoint composition to the adapter.
Observation-level TLA actions keep this property's original cuts and require
less adapter machinery. The source protocol remains available for its broader
interleaving checks. This experiment is bounded to the selected property's
accepted-before-close path.

## Driver and independent expected answers

The runner uses a temporary TypeScript AST transform to expose the existing
`acceptedBeforeSettlement` driver and `acceptedCells`. It redirects the five
row assertions, two caller assertions, and two closed-status checks into an
observation recorder. It preserves every production call, native IDB request,
held-handler release, read, and cleanup. It never writes the DB checkout.

In native mode, the old `apply` function throws if called, and its expected
arguments are removed before evaluation. In audit mode, the original expected
expressions and comparisons also run. Expected results in the native path
come entirely from TLA's `ALIAS Observation`. JavaScript only decodes scalars,
renders the typed row tuples as user records, and performs the existing
unordered-row normalization. It contains no expected row fold, receipt rule,
or caller-outcome rule.

The driver uses the repository's fake IndexedDB provider and controlled
transport. Raw IDB reads remain separate from Collection state. An unmanaged
inspector connection keeps upgrade/deletion blocked until the existing cleanup
releases it. This is the existing controlled receiving path, not a native
browser scheduling or durability claim.

## Reproduce and results

Build the oracles package with the dependency-verification overrides required
by `AGENTS.md`, then run:

```sh
node docs/oracle-reviews/native-tla-retirement/compare-retirement.mjs /path/to/tanstack-db
RETIREMENT_AUDIT=1 node docs/oracle-reviews/native-tla-retirement/compare-retirement.mjs /path/to/tanstack-db
```

Each command prints its artifact directory and a compact result. The directory
contains the generated test, configs, TLA source, and complete JSON report.
The runner records the DB commit and four input hashes, and rejects a run if
they change while it executes. The saved result is
[`result.json`](native-tla-retirement/result.json), against DB commit
`ff10ca7f170f676d0df5440db5b8cf8036912be4` and `tla@0.0.24`.

- Native: nine histories, 81 observations, **zero legacy row-model calls**.
- Audit: the same nine histories and 81 observations, **36 legacy row-model
  calls**, with all original comparisons passing.
- Both modes have observation digest
  `96896237821d832c06e7447c05f4c6917f1b69d84e82acea56b018ce60f7351f`.
- Three complete graphs, each with 24 states and 23 transitions: **72 states
  and 69 transitions** total, no unexplored states, no reductions or fairness.
- Each mode finishes in about one second of test execution. Preparation has
  a five-second deadline and 100-state/200-transition bounds per graph. The
  one-worker integration run has a 30-second failure backstop.

Controls preserve both sensitivity and the existing freedoms:

- **33 semantic corruptions** are rejected: lost operation effects, wrong row
  values, wrong key types, extra valued fields, missing/duplicate rows,
  premature/lost caller success, recovered closed status, missing retirement,
  and a later status recovery, once per operation.
- **27 checkpoint controls** independently corrupt every original observation,
  once per operation. Every native comparison rejects its wrong value.
- **Three compatibility controls** accept optional undefined properties as
  equal to absence, preserving the existing comparison domain.
- **Three reachability controls** find the accepted starting cut through
  original protocol actions.
- Three deliberately wrong formal configurations fail at their intended
  invariants: `dropAccepted` at `AcceptedWorkIsAccountedFor`, `rejectCommitted`
  at `TruthfulSettlement`, and `explicitClose` at
  `ClosedConnectionsDoNotBecomeReady`. They are invariant counterexamples,
  not timeouts, setup failures, or DB production-mutant runs.

ESLint, formatting and `git diff --check` pass. No DB defect was found, so
there is no production RED/GREEN claim. This work changes no adapter source;
the preceding adapter gap evidence remains separate. A repository conversion
still needs before/after gap runs preserving the existing mutant kills.

## Additional integration finding: failed ALIAS evaluation

The first row projection compared numeric and string keys directly. TLC
rejects that mixed comparison, which is why the model now tags keys. This
also exposed a distinct engine boundary: tla-ts can finish exploration
successfully while `getAlias()` returns the raw state plus an
`_ALIASEvalError` diagnostic instead of the intended observation record.
The adapter currently forwards that record to the projection; the initial
decoder therefore failed later while predicting, rather than during graph
preparation.

The runner saves a minimal `AliasError.tla` reproduction:

```tla
VARIABLE value
Init == value = 0
Next == value' = value
Broken == [answer |-> ("anchor" = 1)]
```

With `ALIAS Broken`, the recorded engine returns the fields `value` and
`_ALIASEvalError`, with the message “Attempted to check equality of string
\"anchor\" with non-string: 1”. This is recorded separately in
`aliasDiagnostic`; it is not a successful failed-preparation control. The
valid retirement models have no alias errors.

Strict handling remains an adapter integration limit. Treating a field name
alone as an error could also reject a legitimate user alias with that field;
this experiment adds no reserved-field policy. An unambiguous engine error
signal would let preparation reject failed aliases reliably.

The other retirement properties—paired operations, mixed prefixes and
committed continuations—and the deletion queue remain outside this
replacement experiment. The selected nine-history property is complete;
the entire retirement file has not been converted.
