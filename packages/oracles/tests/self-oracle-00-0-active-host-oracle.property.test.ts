/**
 * A failed old worker cannot retire the active replacement. This oracle owns
 * the active-host transition, checked after a failure selects a worker.
 *
 * ```ts
 * retainActiveHost(current, current.worker) // → no active host
 * retainActiveHost(current, olderWorker) // → current worker and owning scope retained
 * retainActiveHost(undefined, olderWorker) // → no active host
 * ```
 * For every active host and failed worker, the active host is removed only
 * when its own worker failed; otherwise its identity and owning scope survive.
 * Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent real
 * Vitest preserves source isolation and once-per-session compilation. The
 * real closing-host oracle supplies the receiving witness: a released old
 * teardown fails while a new host is already compiling its source.
 *
 * A host groups the worker and its opaque owning-scope key. The model uses
 * authored presence/identity relationships, while the driver rebuilds them
 * from distinct opaque objects, including objects with identical data. It
 * compares worker identity and scope, allowing a fresh container object. This
 * is an identity transition, not a simulated worker or Vitest host. Declared
 * states cover absent, current-failed and old-failed hosts. A lost replacement
 * calibrates the check. Limits: opaque worker identity and string scopes; Node
 * scheduling, cleanup and original error diagnostics have receiving owners.
 */
import fc from 'fast-check'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import { retainActiveHost } from './oracle-property-self-oracle-host-state.mjs'

type History = { present: boolean; failedCurrent: boolean; scope: string }
oracleProperty({
  id: `self-oracle.active-host`,
  law: {
    statement: `For every active host and failed worker, only failure of that host's own worker removes it; an unrelated failure preserves its worker identity and owning scope.`,
    authority: `Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent real Vitest preserves source isolation and once-per-session compilation; the real closing-host receiving witness checks the resulting source/cache behavior.`,
    limits: `Opaque worker identities and string scope keys; no Node scheduling, cleanup or error-format claim. A fresh host container is allowed when its worker and scope are retained.`,
  },
  histories: {
    arbitrary: fc.record({
      present: fc.boolean(),
      failedCurrent: fc.boolean(),
      scope: fc.string(),
    }),
    runs: 100,
    fixedSeeds: [20261223],
    states: [`absent`, `current failed`, `old failed`],
    constructed: [
      {
        name: `absent`,
        enters: [`absent`],
        build: (base): History => ({ ...base, present: false }),
      },
      {
        name: `current failed`,
        enters: [`current failed`],
        build: (base): History => ({
          ...base,
          present: true,
          failedCurrent: true,
        }),
      },
      {
        name: `old failed`,
        enters: [`old failed`],
        build: (base): History => ({
          ...base,
          present: true,
          failedCurrent: false,
        }),
      },
    ],
  },
  model: (history) =>
    history.present && !history.failedCurrent
      ? { worker: `current`, scope: history.scope }
      : undefined,
  reached: (history) => [
    !history.present
      ? `absent`
      : history.failedCurrent
        ? `current failed`
        : `old failed`,
  ],
  driver: (history, observe) => {
    // The handles deliberately have identical fields: public object data is
    // not the worker's identity. The model never compares these references.
    const current = {}
    const old = {}
    const labels = new Map([
      [current, `current`],
      [old, `old`],
    ])
    const host = history.present
      ? { worker: current, scope: history.scope }
      : undefined
    try {
      const result = retainActiveHost(
        host,
        history.failedCurrent ? current : old,
      )
      observe(
        `active`,
        result === undefined
          ? undefined
          : {
              worker: labels.get(result.worker) ?? `unknown`,
              scope: result.scope,
            },
      )
    } catch (error) {
      observe(`error`, String(error))
    }
  },
  check: (_history, trace, expected) =>
    trace.length === 1 &&
    trace[0]?.checkpoint === `active` &&
    JSON.stringify(trace[0].value) === JSON.stringify(expected)
      ? pass
      : violation(
          `active`,
          `failure changed the wrong active host or owning scope`,
          `active host isolation`,
          { actual: trace, expected },
        ),
  calibrations: [
    {
      name: `reject losing the replacement after an old failure`,
      history: { constructed: `old failed` },
      law: `active host isolation`,
      corrupt: (trace) =>
        trace.map((entry) => ({ ...entry, value: undefined })),
    },
  ],
  owns: [`tests/oracle-property-self-oracle-host-state.mjs`],
})
