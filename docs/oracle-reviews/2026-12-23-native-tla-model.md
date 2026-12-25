# Native TLA model prototype

Working-tree evidence based on `80e58a00a2c94edc590f76b222a47ecab97076cc`.
The owned source files are listed below; this record travels with their
change rather than claiming validation of another checkout.

## Contract and design

Kyle Mathews (GitHub KyleAMathews), 2026-12-23, approved prototyping the
proposed native TLA model adapter. The specification supplies expected
observations independently of production; `oracleProperty` retains its
laws, histories, driver, ownership, calibrations and replay.

The design grammar applied because the path model has branching choices
and the first gap run found more than three gaps in a function. The parts
are a prepared graph, action signatures, state identities, public
projections and the still-possible path prefix. Identity is necessary:
states with the same observation can permit different later observations.
The check preserves every allowed path and judges each recorded checkpoint
before completeness. It never uses production output to create an allowed
transition. A pure collector owns preparation decisions; compilation,
file loading and worker delivery are exercised through real wiring.

The rejected alternative was to execute a second TypeScript reference
model beside the specification. That would leave the TLA model advisory
and duplicate its semantics. This prototype prepares the checker graph
once and follows it synchronously for each history.

The path oracle independently expands complete paths of small generated
relations. Its axes vary initial states, transition masks, visible values,
action sequences and corruptions. Empty histories, disabled actions and
correlated nondeterministic paths are constructed. Its scope is three
states, two signatures and at most four actions; it samples that grammar,
not the whole finite space. The counter example's expected answers come
entirely from `Counter.tla`.

## Integration defect and regression

A direct probe of `tla@0.0.24` found that this specification can stop with
`status: "success"`, two discovered states and one queued state:

```tla
---- MODULE Stops ----
EXTENDS Integers, TLC
VARIABLE count
Init == count = 0
Next == /\ count' = count + 1 /\ TLCSet("exit", TRUE)
====
```

Configuration: `INIT Init`, `NEXT Next`. A status-only guard would publish
a partial graph. One of the collector oracle's ten enumerated inputs
reproduces the incomplete successful result. The gap-check baseline failed
on that input before the fix (`/tmp/oracles-tla-incomplete-red/summary.md`).
The collector now requires zero queued states as well as a successful
status. The real probe then rejects with
`TLA model: preparation stopped with unexplored states (1)`.

This is an adapter integration defect, not a claim that the checker must
use a different status for an explicit stop request.

## Validation

Production source selected together for the gap check:

- `packages/oracles/src/tla.ts`
- `packages/oracles/src/oracle-tla.ts`
- `packages/oracles/src/oracle-tla-prepare.js`
- `packages/oracles/src/oracle-tla-worker.js`
- `packages/oracles/tests/fixtures/tla-model/counter-under-test.ts`

The independent specifications and oracle files are test inputs, rather
than production mutation targets. The Vite entry and export-map changes
are verified by the packed-module check.

Commands run with both dependency-verification environment overrides from
`AGENTS.md`:

```sh
pnpm --filter @tanstack/oracles typecheck
pnpm --filter @tanstack/oracles build
node packages/oracles/oracle-gaps/index.mjs start \
  --package packages/oracles \
  --source src/oracle-tla.ts,src/tla.ts,src/oracle-tla-prepare.js,src/oracle-tla-worker.js,tests/fixtures/tla-model/counter-under-test.ts \
  --contexts 1 --out /tmp/oracles-tla-final
```

The five oracle files have bound calibrations. They cover path acceptance
and rejection, checkpoint and trace completeness, compiler and sibling
imports, aliased values, graph budgets, invalid budgets, reduction refusals,
failure diagnostics, inert worker-module imports, worker completion,
startup errors, exit without a message, deadline delivery, and cleanup.
The worker tests control parent timers while using real Node workers;
an event that does not settle production advances the deadline so a
broken handler is a prompt law failure. Worker IDs and timer counts
check cleanup, independently of the implementation's calls.

ESLint, the TypeScript package check, the native `.tla.ts` integration
check, selected package-export and packed-module tests, and strict publint
are also part of validation.

Initial prototype run `88b8286875ab` (`/tmp/oracles-tla-final/summary.md`): all five
oracle files pass, 71 tests; all 193 generated mutants are rejected by a
law on a reproducible route. Zero gaps, zero production crashes, no
uncovered-source warnings. The native TypeScript and selected packaging
checks pass (five tests), as does strict publint. No oracle was weakened,
skipped or quarantined.

## Limits

This prototype checks sequential named actions and one observation per
action. Values cross the worker boundary as TLA text and need an explicit
projection. There is no implicit stuttering, internal-step closure,
linearization, initial observation or general compound-value codec.
`VIEW` and `SYMMETRY` are rejected. Finite production traces do not prove
runtime fairness or unbounded progress. See
[`tla-models.md`](../../packages/oracles/docs/tla-models.md).

No existing consumer oracle was migrated, and no full repository suite
was run. The compatibility exercise below checks an existing model/driver
pair without changing its expectations.

## Existing TanStack DB model: initial readiness

The next approved exercise selected `InitialReadiness.tla` and its
`safe-eager-lazy.cfg`, from
`docs/contributing/oracle-reviews/progressive-source-readiness-tla` in
TanStack DB. The DB checkout was at
`2a58e5947b0b5c5b4c562e3c7a987c6420149103`. Its corresponding production
driver and Model D are in
`packages/db/tests/query/includes-temporal-oracle.test.ts`.
Neither repository's existing consumer expectations were edited.

This exposed two configuration needs: selecting one of several configurations
beside a specification, and preserving its recorded deadlock policy. The
adapter now accepts `configFile` (path or file URL) and an optional
`checkDeadlock` override. The chosen configuration replaces the default
configuration in full; an unreadable selection rejects. An omitted override
preserves `CHECK_DEADLOCK`. For this DB configuration, `false` reproduces
the recorded TLC command's `-deadlock` option. It changes no other checks.

Five new preparation histories failed on the unchanged adapter in
`/tmp/oracles-readiness-prototype/config-red/summary.md`. After the change,
run `cc2bf5e78f07` passed 54 tests across the three affected oracle files;
all 134 generated mutants were rejected, with zero gaps or production
crashes (`/tmp/oracles-readiness-prototype/config-gaps-1/summary.md`).

The unmodified eager/lazy specification prepares successfully with tla-ts:
**135 states, 163 transitions, zero queued states**. A read-only integration
probe compared its projected readiness against both Model D and the real
production driver. This initial probe has been superseded by the
[complete Model D experiment](2026-12-23-native-tla-model-d.md), which supplies
all expected observations through TLA. That record contains the current
reproduction commands; the partial probe's scripts have been replaced.

The probe writes its Vitest configuration, test and JSON report into a fresh
temporary directory, whose path it prints. Its template imports the existing
driver, projection and histories. A Vite transform exposes those functions
before the file registers tests; it does not rewrite their implementations.
The probe aliases DB's workspace `db-ivm` to source to avoid stale build
artifacts. It uses Node, one worker, and a 30-second failure backstop.
This is the integration check for wiring, not a replacement for the
adapter's owned oracle properties or the DB oracle campaign.

The refinement map starts with `Start` and `MarkReadyEager`, matching the
driver's already-ready root. A first row delivery establishes the current
lazy baseline; settlement without a prior delivery establishes an empty
baseline before `Settle(n)`. Rekey and truncate map to the corresponding
formal action and a new acquisition identity. Later row updates and the
on-demand child's own Collection readiness do not change readiness state.
Those row updates still passed through Model D's existing full comparison.

The initial probe compared the final TLA projection after expanding each production
prefix. It did not feed Model D's trace into `model.check`: initialization
and empty settlement can expand into several formal actions, while the
adapter expects a checkpoint after every formal action. The complete experiment
now aligns those boundaries through TLA actions and supplies all values from
the specification. The initial probe established readiness refinement only.

For live queries, the probe checks every unique prefix of the existing
disturbance histories for join and include shapes. It compares both
`isReady` and preload completion with TLA. For Effects, it checks prefixes
ending in the changed row's delivery: emission of that row witnesses that
initial suppression has ended. At each cut, it also runs Model D's original
full observation assertion, including its twin comparison. Pending loads
are settled after observation so normal teardown does not abandon preloads.

Result: **549 of 549 prefixes compared, zero mismatches, zero setup
errors**, in about five seconds. The reproducible script was run
successfully after saving it in this repository. SHA-256 of its DB inputs:

| Input                              | SHA-256                                                            |
| ---------------------------------- | ------------------------------------------------------------------ |
| `InitialReadiness.tla`             | `2be9bcc59a88afd3e1113053844ff213465d16a4e577812ded9ad00cf1b3ed86` |
| `safe-eager-lazy.cfg`              | `fa5e57f20447230458867d2d4eebb291c6ed3a987cd75531074a1043490beade` |
| `includes-temporal-oracle.test.ts` | `7ae03fe2ab07e105ec9b0be64780baa003a998ae4770efd81714bc93c603e0ad` |

This establishes compatibility for the eager/lazy readiness observations in
those histories. Model D also predicts exact row IDs, acquisition counts,
read results and emitted events; `InitialReadiness.tla` does not describe
all of them. Replacing the whole model would lose those checks. A migration
can give TLA the readiness expectation while retaining independent models
for the remaining observations. Ordered windows, resume, failures, cleanup
and other configurations remain outside this comparison.

Final adapter run after configuration selection, `d14832aee6ed`
(`/tmp/oracles-tla-readiness-final/summary.md`), selected all five production
files listed above together. All **78 tests** in the five owning oracle
files pass; all **205 generated mutants** are rejected on a reproducible
route, with **zero gaps, zero production crashes**, and no uncovered-source
warnings. ESLint and package typechecking pass, including every new oracle
file. Formatting and `git diff --check` also pass.
The native `.tla.ts` integration and three selected packaging checks pass
after a fresh build; strict publint passes on that build.
