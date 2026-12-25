# Use a TLA specification as the model

The experimental `@tanstack/oracles/tla` entry prepares a finite TLA state
graph and supplies the `model` and `check` parts of an `oracleProperty`.
Expected observations come from the specification. You keep the oracle's
laws, history grammar, production driver, ownership, and calibrations.

Install `tla@0.0.24` as a development dependency. It is an optional peer of
`@tanstack/oracles`; the main entry and browser-safe `route` entry do not
load it. This prototype pins the engine version because its graph callback
and action-signature format are the integration boundary.

## Prepare the model once

```ts
import { oracleProperty } from '@tanstack/oracles'
import { tlaModel } from '@tanstack/oracles/tla'

type Operation = 'Increment' | 'Reset'

const counterModel = await tlaModel({
  file: new URL('./Counter.tla', import.meta.url),
  limits: {
    timeoutMs: 5_000,
    maxStates: 3,
    maxTransitions: 6,
  },
  actions: (history: ReadonlyArray<Operation>) => history,
  checkpoint: (_action, index) => `counter ${index}`,
  project: (state) => Number(state.count),
  law: 'counter follows TLA',
})

oracleProperty({
  id: 'counter.follows-model',
  law: counterLaw,
  owns: ['src/counter.ts#createCounter'],
  histories: counterHistories,
  driver: driveCounter,
  model: counterModel.predict,
  check: counterModel.check,
  calibrations: counterCalibrations,
})
```

`Counter.tla` has a sibling `Counter.cfg`:

```tla
---- MODULE Counter ----
EXTENDS Integers
VARIABLE count
Init == count = 0
Increment == count' = (count + 1) % 3
Reset == count' = 0
Next == Increment \/ Reset
Bounded == count \in 0..2
====
```

```text
INIT Init
NEXT Next
INVARIANT Bounded
CHECK_DEADLOCK FALSE
```

The driver records exactly one observation after each operation, using the
checkpoint name chosen above. Its values are ordinary production return
values. `project` computes the corresponding public observation from each
specification state; it must be pure and must not import production.

In Vitest's jsdom environment, Vite can rewrite a literal
`new URL('./Counter.tla', import.meta.url)` as a browser asset URL. The worker
needs a filesystem path. Resolve it through Node in that environment:

```ts
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const file = resolve(dirname(fileURLToPath(import.meta.url)), 'Counter.tla')
```

Pass `file` to `tlaModel`. This also keeps sibling TLA module resolution on
the filesystem.

A complete example is in
[`tla-counter-oracle.property.test.ts`](../tests/tla-counter-oracle.property.test.ts).
Its expected answers are supplied entirely by `Counter.tla`, including its
wraparound and reset behavior.

## TypeScript specifications

Use a `.tla.ts` file to have tla-ts compile the independent model first:

```ts
let count = 0

export const increment = () => {
  count = (count + 1) % 3
}

export const reset = () => {
  count = 0
}

export const bounded = () => count >= 0 && count <= 2
```

Pass its file URL to `tlaModel`, and map histories to the exported action
signatures, here `increment` and `reset`. TypeScript imports resolve relative
to that file. Plain `.tla` modules resolve sibling `.tla` files; standard
modules are left to tla-ts.

## What the adapter promises

- Preparation runs in a separate Node worker. The explicit deadline covers
  loading, compilation, and exploration. State and transition budgets stop
  oversized graphs; a failed preparation returns no model. The worker and
  its deadline timer are released before the promise settles.
- `statistics` reports the collected state and transition counts. A successful
  preparation is a completed finite search within the specification's
  configuration, including any declared constraints. It is not a claim
  about inputs outside that configuration. A checker stop request with
  unexplored states is rejected even if the engine reports `success`.
- `predict(plan)` reads only the prepared graph and plan. A history whose
  next action has no model successor is a setup error: fix its grammar or
  resolver. It is never silently filtered or treated as a stuttering step.
- `check` accepts any allowed path, retaining hidden state identities when
  different states produce equal public observations. It rejects a trace
  assembled from incompatible paths. An earlier wrong observation is
  reported before a missing suffix; complete histories also owe every
  checkpoint and the exact trace length.
- There is no process-wide or disk cache. Reuse a prepared object across
  laws; preparing again rereads the specification and imports.

## Validate the model and check production against it

A TLA-backed oracle has two separate obligations: the model must satisfy its
stated properties, and production must conform to the model. Preserving an
old TypeScript oracle's judgments establishes migration fidelity; it does
not validate the model's rules.

Before adopting a TLA model, validate its original protocol configuration
independently of the production history generator. Retain its invariants,
temporal properties, fairness assumptions and finite bounds. A graph limited
to the oracle's existing history prefixes must not be the only model check.
Include deliberately weakened models that produce the intended named
counterexample. A parser error, evaluation error, timeout or incomplete
search does not satisfy that control. Cross-check a new integration with an
independent checker such as TLC, recording its version and configuration.

When extending a protocol with rows, statuses or events, add properties for
that observation layer as well. Checking only inherited protocol invariants
does not validate the added rules. Put the appropriate properties in the
configuration passed to `tlaModel`: preparation checks them before returning
a graph. Keep larger protocol checks and their negative controls in a
separate validation stage, tied to the exact specification hashes.

The [model-validation experiment](../../../docs/oracle-reviews/2026-12-23-native-tla-validation.md)
checks the original receipt, readiness and retirement configurations with
tla-ts and TLC, including fairness and no-fairness controls. The actual DB
truncate registration also checks its added state and action properties on
every preparation. Twelve deliberately wrong TLA variants calibrate those
properties. Its allowed actions and observations remain unchanged.

## Prototype boundaries

The first version checks sequential named actions, with one checkpoint
after each action. It has no automatic internal-step closure, action
linearization, initial-state observation, or wildcard action matching.
The oracle's driver must establish the model's starting conditions.

Action keys are the engine's exact `signature` strings, such as `Put(1)`.
The adapter does not parse human-readable trace labels. For an
argument-sensitive contract, every argument distinction must appear in the
signature. If tla-ts omits those arguments, use distinct concrete wrapper
actions in the specification; mapping all such calls to one name would
lose the input distinction.

Use `configFile: new URL('./safe-eager-lazy.cfg', import.meta.url)` to
select a complete TLC configuration. It replaces the sibling `.cfg` or the
configuration generated from `.tla.ts`; it is not merged with either. An
unreadable selected file rejects preparation. String paths resolve from the
current working directory, and file URLs identify their own location.

Omit `checkDeadlock` to preserve the selected configuration's
`CHECK_DEADLOCK` policy. An explicit `checkDeadlock: false` permits terminal
states, while `true` requires the checker to reject deadlocks. This override
changes only that check; constants, invariants, constraints and temporal
properties still come from the selected configuration. Choose the same
policy used to validate the original specification.

State fields are formatted **TLA+ strings**, including the `ALIAS` record
for a compiled `.tla.ts` model. For example, an integer is `'2'`, a boolean
is `'TRUE'`, and a sequence is `'<<1, 2>>'`. The projection explicitly
converts these to the observations your driver records. A general codec
for compound JavaScript values is future work.

`VIEW` and `SYMMETRY` reductions are rejected in this prototype. Collapsing
states without a checked preservation relation could erase distinctions
that a production history needs.

The engine checks temporal properties and fairness declared by the
specification during preparation. Matching finite production traces does
not establish that production satisfies those fairness assumptions or
eventually completes an operation. Give runtime progress its own oracle
law and observation budget.

Run these oracles through the normal gap check. Replay, shrinking,
calibrations and production ownership remain on `oracleProperty`.

## Replace a complete existing model

The TLA specification can supply every expected field, including rows,
read results and events. Give its observation operator the same boundary
as the production driver's checkpoint. When one production operation spans
several internal protocol steps, an observation-level TLA action can describe
that whole boundary. The driver then records one real observation per action.

The [complete TanStack DB Model D experiment](../../../docs/oracle-reviews/2026-12-23-native-tla-model-d.md)
extends an existing readiness specification with its full public observations.
It checks all 946 original histories and 5,544 checkpoints using TLA alone,
with the old TypeScript predictors disabled. Its separate audit mode compares
the old and new predictions at every checkpoint. This is a reproducible
migration experiment; the DB oracle's checked-in registration remains unchanged.

The [IndexedDB retirement experiment](../../../docs/oracle-reviews/2026-12-23-native-tla-retirement.md)
replaces every expected answer of the accepted-publication property, including
full rows, disk reads, caller settlement, and retired status. It also records
an engine limitation: a failed `ALIAS` evaluation can arrive as raw state with
diagnostic data. The adapter currently passes that record to the projection.

The [complete truncate-readiness experiment](../../../docs/oracle-reviews/2026-12-23-native-tla-truncate.md)
extends a receipt specification to supply all expectations of two existing
properties: 63 histories and 324 observation points, including transient
publication statuses, failed sync runs, held optimistic rows, and reentrant
batches. It retains both properties' observation freedoms and calibrations.
Its subsequent actual-registration conversion validates the observation
model's state and action properties before using the graph, and retains
every baseline mutant kill.
