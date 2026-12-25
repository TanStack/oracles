# Complete Model D through TLA

The complete expected-answer side of TanStack DB's Model D runs through
`@tanstack/oracles/tla`. **All 946 existing histories and 5,544 checkpoints
pass with the TypeScript predictors disabled.** No adapter API extension was
needed. This is a runnable replacement experiment; it does not claim that
DB's checked-in oracle registration has been migrated.

## Frozen contract and design

The law is the existing `includes-temporal.lagging-source` law, with its
existing consumer/shape cells, operations, checkpoints, six declared states,
and observations. Its authority is the contract beside Model D in
`packages/db/tests/query/includes-temporal-oracle.test.ts`, backed by
`packages/db/src/query/live/ARCHITECTURE.md`. No law, history, observation,
freedom, or run budget was removed or changed. Kyle Mathews approved testing
the complete changeover on 2026-12-23.

The preservation relation is **the same complete observations at the same
checkpoints** within Model D's existing enumerated domain. The design-grammar
trigger applies because this replaces an existing model. The parts are:

| Part                               | Job and distinguishing witness                                                                                                                                                                                       |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Existing readiness protocol        | `InitialReadiness.tla` supplies `UpdateConsumers`, its readiness rules, acquisition records and invariants. `deliver → settle → source-ready` distinguishes settled demand from Collection readiness.                |
| Source-row relation and parent key | Predict query membership independently of the production graph. Rekey retires parent 2, so a later write for parent 2 does not match, while a change for parent 3 does.                                              |
| Effect event sequence and count    | Retain every row written after suppression ends, in order. A change after settlement emits; the same change before settlement is suppressed. A matching write after rekey can also exit the unmatched left-join row. |
| Read request and captured result   | A read started after delivery waits for readiness, captures those rows once, and does not acquire later writes. `queryOnce` starts at setup; the other reads start at delivery.                                      |
| Replay publication boundary        | Preserve the existing `postIds: null` observation while replay is pending. Its real-production twin still compares the unmasked rows.                                                                                |
| Consumer selection                 | Chooses the existing public observation schema and the point where a read starts. It contains no production implementation state.                                                                                    |
| Input-prefix node                  | Limits the finite search to prefixes of the original enumerated inputs. It governs legality only; no expected or observed value enters that grammar.                                                                 |

The added observation model is
[`ModelD.tla`](native-tla-model/ModelD.tla). It extends the **unchanged**
`InitialReadiness.tla`; it does not reproduce production scheduling or its
incremental graph. Source rows form a relation, queries select IDs from that
relation, reads capture one result, and Effects accumulate the permitted
later emissions. Fixed inherited protocol fields remain to reuse the original
module; this is not a claim that the combined representation is minimal.

`Setup` corresponds to the observation after the driver's setup/start.
Each `Step` corresponds to one production operation and its existing timer
turn. Compound fulfillment/truncate is atomic at that observation boundary.
This aligns the model's actions with the existing checkpoints and removes
the earlier need to expand one production operation into several observed
formal actions. No checkpoint adapter was added.

Two adjacent designs were considered: adding grouped-action checkpoints to
the adapter, or exposing the observation boundaries as TLA actions. The
latter keeps the existing production cuts and leaves grouping in the
specification, where the operation's semantics can be checked. The original
readiness-only graph remains useful for its broader protocol exploration;
the observation extension supplies the complete Model D result.

## Reproduce

Build the oracles package with the dependency-verification overrides required
by this repository's `AGENTS.md`, then run:

```sh
node docs/oracle-reviews/native-tla-model/compare-model-d.mjs /path/to/tanstack-db
MODEL_D_AUDIT=1 node docs/oracle-reviews/native-tla-model/compare-model-d.mjs /path/to/tanstack-db
```

The first run uses TLA alone. The second additionally checks every old
TypeScript prediction against TLA. Each run prints a fresh artifact directory
containing the generated test/configuration, complete input cases, per-shape
TLA modules/configurations, and JSON report. Both require the DB checkout's
existing dependencies. The runner uses the oracles checkout's built entry
and DB's `db-ivm` source so stale workspace builds cannot supply that dependency.

The probe extracts Model D's original `cells` table and declared states. It
does not maintain another copy of the history grammar. An input-only prefix
tree becomes `InputGrammar.tla`; there is one complete finite graph per
query shape. Each preparation has a five-second deadline, 5,000-state and
5,000-transition bounds, no reductions, and `CHECK_DEADLOCK FALSE` because
completed input histories terminate. The integration run has one worker and
a 30-second failure backstop. No fairness assumption is added.

In native mode, a temporary Vite transform replaces six old model functions
with throwing guards: `initiallyReady`, `expectedLiveQueryObservation`,
`expectedReadObservation`, `expectedEffectObservation`, `postMatchesShape`,
and `recordLaggingSourceWrite`. It removes their unused bookkeeping calls
from the driver while preserving every production operation, read startup,
observation and twin comparison. Calling `projection.recompute` also throws.
The original DB source is never written. Audit mode retains that source's
original predictor and driver bookkeeping.

TLA's `ALIAS Observation` supplies every expected field. JavaScript only maps
operation names to signatures and decodes booleans, numbers, integer
sequences, and explicit null/undefined sentinels. It implements no readiness,
row membership, event, or read-result prediction. The existing driver's
acquisition-count normalization and replay row mask remain unchanged.

## Results and controls

The saved result is [`result.json`](native-tla-model/result.json).
DB was at `2a58e5947b0b5c5b4c562e3c7a987c6420149103`; the three original
input hashes are recorded in the
[initial adapter evidence](2026-12-23-native-tla-model.md).

- Native: 946 histories, 5,544 checkpoints, **zero old predictions**,
  zero mismatches or execution errors, about 10.6 seconds.
- Audit: the same 946 histories and 5,544 checkpoints, **5,544 old
  predictions**, all accepted by TLA, about 10.5 seconds.
- Both production runs have observation digest
  `87332fee039d5724b68fc75dff38079a60b7a6def8fe9892312b0625bb4fada2`.
  Removing the unused model bookkeeping changed no recorded observation.
- Seven successful finite searches: **2,590 states and 2,583 transitions**
  in total, with no unexplored states. This exhausts the encoded original
  input-prefix grammar, not arbitrary DB executions.

Consumer coverage is 352 live-query histories, 224 Effects, 58 `queryOnce`
reads, 202 `toArrayWhenReady` reads, and 110 `stateWhenReady` reads. All seven
original query shapes run, including the ordered window and default eager
mode. The case table also retains same-turn replay, unresolved aborted
transports, source reload, both late obsolete outcomes, literal results, and
reentrant truncate before a literal result.

Every original declared state is still required and reached:

| State                                                           | Histories |
| --------------------------------------------------------------- | --------: |
| Held replay after same-turn initial fulfillment                 |        12 |
| Direct replay settled with aborted initial transport unresolved |        24 |
| Joined replay settled with aborted initial transport unresolved |        24 |
| Reload settled after replacing a held initial replay            |        24 |
| Direct replay replaces a reentrant literal initial acquisition  |         2 |
| Joined replay replaces a reentrant literal initial acquisition  |         2 |

Eight corrupted-trace calibrations are rejected through the native
`model.check`: readiness, preload settlement, visible row IDs, acquisition
count, twin disagreement, entered Effect row IDs, other Effect events, and
resolved read IDs. Row/read/event calibrations use histories with actual
nonempty results; the other-event calibration reaches a positive exit count.
The JSON result retains each selected history, checkpoint and verdict.

Two deliberately wrong formal configurations are also rejected during
preparation. `OldRule = TRUE` on the direct source violates
`ReadyWhenCovered`; `IgnoreEager = TRUE` on the eager root violates
`ReadyMeansCovered`. These are invariant counterexamples, not timeouts or
setup failures. They demonstrate that the original readiness rules and
invariants are active in the extended specification.

No DB defect was found, so there is no production bug RED/GREEN claim. This
work changes no adapter production source; its preceding full gap check
remains the 78-test, 205-mutant run documented in the adapter evidence. The
new integration scripts pass ESLint and formatting checks.

## What this establishes

Every expected answer of **this Model D** can come from TLA, including its
full observations and its existing limits. There is no residual TypeScript
expected-answer model in the native path. The prior readiness-only probe is
superseded by this complete experiment.

The DB repository's oracle registration and expectations remain untouched.
An actual repository conversion must still preserve its before/after mutant
kills with the same seed under the normal gap workflow. This read-only
integration experiment claims feasibility and complete observation
agreement, rather than new mutation coverage over DB production.

This does not establish complete replacement of Models A–C, the other TLA
models in DB, real-provider behavior, or arbitrary generated histories. The
source model remains finite and uses the controlled fixture's IDs and
grammar. The flat text decoder is local to this experiment; no general TLA
value codec or automatic checkpoint inference was added to the adapter.
