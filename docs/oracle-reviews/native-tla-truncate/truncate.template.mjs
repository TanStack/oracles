import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { it, expect } from '__VITEST__'
import { tlaModel } from '__TLA__'
import {
  cells,
  reentrantPairs,
  failedRunCell,
  runReplacementCell,
  runReentrantPair,
  expectReplacementStatus,
  expectReentrantStatuses,
  getLegacyCalls,
} from '__ORACLE__'

const audit = process.env.TRUNCATE_AUDIT === '1'
const intent = (value) =>
  value === undefined ? 'default' : value ? 'ready' : 'preserve'
const checkpoints = {
  Replace: 'replacement status',
  ReadReplacementRows: 'replacement rows',
  ObserveHeldRow: 'held optimistic row',
  ReleaseHandler: 'settled status',
  LaterReplacement: 'later replacement status',
  ReadEmptyReplacement: 'later replacement rows',
  Reentrant: 'reentrant entry',
  ReadReentrantStatuses: 'reentrant batch status',
  ReadReentrantKeys: 'reentrant batch rows',
}
function actions(cell) {
  if (cell.family === 'reentrant')
    return [
      `Reentrant(${JSON.stringify(intent(cell.first))},${JSON.stringify(intent(cell.last))})`,
      'ReadReentrantStatuses',
      'ReadReentrantKeys',
    ]
  return [
    `Replace(${JSON.stringify(cell.status)},${JSON.stringify(intent(cell.first))},${JSON.stringify(intent(cell.last))})`,
    'ReadReplacementRows',
    ...(cell.held ? ['ObserveHeldRow'] : []),
    'ReleaseHandler',
    'LaterReplacement',
    'ReadEmptyReplacement',
  ]
}
function project(state) {
  return Object.fromEntries(
    Object.entries(state).map(([key, raw]) => {
      const value = JSON.parse(
        raw
          .replaceAll('<<', '[')
          .replaceAll('>>', ']')
          .replaceAll('TRUE', 'true')
          .replaceAll('FALSE', 'false'),
      )
      return [
        key,
        key === 'rows' ? value.map(([id, value]) => ({ id, value })) : value,
      ]
    }),
  )
}
// Equivalent to the old check: committed equals the model, and every
// publication equals committed. It preserves arbitrary publication counts.
function statusObservation(cut, committed, observed, reached) {
  return {
    committed,
    publicationsAgree: observed.every((value) => value === committed),
    ...(cut === 'replacement status'
      ? { initialError: reached.includes('initial-error') }
      : {}),
  }
}
const invariants = [
  'TypeOK',
  'AcceptedSignalFollowsAcceptance',
  'AppliedReceiptsFollowVisibility',
  'TruncateVisibleOnAcceptance',
  'RecoveryCanFinishAfterTruncate',
  'DemandSuccessHasAppliedEvidence',
  'QueuedPreDrainedByTruncate',
  'VisibleBaseFollowsLatest',
]

it('uses TLA for every truncate-readiness history, publication cut and retained calibration', async () => {
  const work = mkdtempSync(join(tmpdir(), 'tla-truncate-spec-'))
  copyFileSync('__SPEC__', join(work, 'ReceiptSettlement.tla'))
  copyFileSync('__PROTOTYPE__', join(work, 'TruncateObservations.tla'))
  const scenarios = [
    ...cells.map((cell) => ({ ...cell, family: 'replacement' })),
    ...reentrantPairs.map((cell) => ({
      ...cell,
      status: 'loading',
      held: false,
      family: 'reentrant',
    })),
  ]
  const report = {
    dbCommit: '__DB_COMMIT__',
    mode: audit ? 'audit' : 'native',
    histories: scenarios.length,
    compared: 0,
    checkpoints: 0,
    byFamily: {},
    statistics: {},
    reach: { actual: 0, predicted: 0 },
    legacyCalls: {},
    calibrations: [],
    checkpointControls: [],
    compatibilityControls: [],
    originalControls: [],
    formalControls: [],
    errors: [],
  }
  const digest = createHash('sha256'),
    models = new Map()
  let publicationEvidence
  function configuration(family, held, changed = {}, witness = false) {
    const values = {
      HoldTruncate: false,
      WaitForVisibility: false,
      EarlyDemandSuccess: false,
      DelayAcceptanceSignal: false,
      FaultEarlyAcceptanceSignal: false,
      FaultRetainPreOnTruncate: false,
      FaultSkipFreshApply: false,
      InitiallyPersisting: held,
      DemandCaller: 'external',
      Family: family,
      ...changed,
    }
    return [
      `INIT ${witness ? 'WitnessInit' : 'BoundaryInit'}`,
      `NEXT ${witness ? 'WitnessNext' : 'BoundaryNext'}`,
      'ALIAS Observation',
      'CHECK_DEADLOCK FALSE',
      'CONSTANTS',
      ...Object.entries(values).map(
        ([key, value]) =>
          `${key} = ${typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : JSON.stringify(value)}`,
      ),
      'INVARIANTS',
      ...invariants,
      ...(witness ? ['PreparedCutUnreachable'] : []),
    ].join('\n')
  }
  const options = (configFile) => ({
    file: join(work, 'TruncateObservations.tla'),
    configFile,
    limits: { timeoutMs: 5000, maxStates: 100, maxTransitions: 200 },
    actions,
    checkpoint: (action) => {
      const value = checkpoints[action.split('(')[0]]
      if (!value) throw new Error('Unmapped TLA action ' + action)
      return value
    },
    project,
    law: 'truncate conforms to TLA',
  })
  async function collect(cell, wrong) {
    const trace = [],
      reached = new Set(),
      publications = []
    const record = (checkpoint, value) =>
      trace.push({ checkpoint, value: structuredClone(value) })
    const status = (cut, committed, observed) => {
      publications.push({ checkpoint: cut, committed, observed: [...observed] })
      record(cut, statusObservation(cut, committed, observed, [...reached]))
    }
    const reentrant = (committed, statuses) =>
      record('reentrant batch status', { committed, statuses: [...statuses] })
    globalThis.__tlaTruncateProbe = {
      status,
      reentrant,
      field: record,
      auditStatus(cut, committed, observed, expected) {
        status(cut, committed, observed)
        expectReplacementStatus(cut, committed, observed, expected)
      },
      auditReentrant(committed, statuses, last) {
        reentrant(committed, statuses)
        expectReentrantStatuses(committed, statuses, last)
      },
      auditField(cut, value, check) {
        record(cut, value)
        check()
      },
    }
    let failure
    try {
      if (cell.family === 'replacement')
        await runReplacementCell(
          cell,
          (cut, value) => {
            if (cut !== 'reach')
              throw new Error('Unmapped original observation ' + cut)
            reached.add(value)
          },
          wrong,
        )
      else await runReentrantPair(cell)
    } catch (error) {
      failure = {
        error: String(error),
        checkpoint: error.checkpoint,
        stack: error.stack,
      }
    } finally {
      delete globalThis.__tlaTruncateProbe
    }
    return { trace, reached: [...reached], publications, failure }
  }
  try {
    for (const [family, held] of [
      ['replacement', false],
      ['replacement', true],
      ['reentrant', false],
    ]) {
      const key = family + '-' + held,
        configFile = join(work, key + '.cfg')
      writeFileSync(configFile, configuration(family, held))
      const model = await tlaModel(options(configFile))
      models.set(key, model)
      report.statistics[key] = model.statistics
      for (const cell of scenarios.filter(
        (cell) => cell.family === family && cell.held === held,
      )) {
        const result = await collect(cell),
          expected = model.predict(cell)
        const verdict = model.check(cell, result.trace, expected)
        expect(verdict, JSON.stringify({ cell, verdict, result })).toEqual({
          kind: 'pass',
        })
        expect(result.failure, JSON.stringify(cell)).toBeUndefined()
        const predicted =
          family === 'replacement' &&
          expected.steps[0].transitions.every((step) => step.value.initialError)
        report.reach.predicted += Number(predicted)
        report.reach.actual += Number(result.reached.includes('initial-error'))
        expect(result.reached.includes('initial-error')).toBe(predicted)
        digest.update(JSON.stringify({ cell, trace: result.trace }) + '\n')
        report.compared++
        report.checkpoints += result.trace.length
        report.byFamily[family] = (report.byFamily[family] ?? 0) + 1
        if (!publicationEvidence && cell.status === 'error' && cell.held) {
          publicationEvidence = { cell, publications: result.publications }
        }
        if (
          family === 'replacement' &&
          !report.compatibilityControls.some((control) => control.group === key)
        ) {
          const first = result.trace[0]
          for (const count of [0, 1, 3]) {
            const observed = Array.from(
              { length: count },
              () => first.value.committed,
            )
            const trace = result.trace.map((entry, index) =>
              index === 0
                ? {
                    ...entry,
                    value: statusObservation(
                      entry.checkpoint,
                      entry.value.committed,
                      observed,
                      result.reached,
                    ),
                  }
                : entry,
            )
            const accepted = model.check(cell, trace, expected)
            expect(accepted).toEqual({ kind: 'pass' })
            report.compatibilityControls.push({
              group: key,
              cell,
              control: 'publication count is unconstrained',
              count,
              verdict: accepted,
            })
          }
        }
        // Each original observation is corrupted once per model branch, so an
        // omitted comparison at any publication/row/status cut is detectable.
        for (let at = 0; at < result.trace.length; at++) {
          const label = key + ': ' + result.trace[at].checkpoint
          if (
            report.checkpointControls.some((control) => control.name === label)
          )
            continue
          const entry = result.trace[at],
            field = Object.keys(entry.value)[0],
            value = entry.value[field]
          const wrong = Array.isArray(value)
            ? [...value, 'wrong']
            : typeof value === 'boolean'
              ? !value
              : typeof value === 'number'
                ? value + 1
                : 'wrong'
          const trace = result.trace.map((entry, index) =>
            index === at
              ? { ...entry, value: { ...entry.value, [field]: wrong } }
              : entry,
          )
          const rejected = model.check(cell, trace, expected)
          expect(rejected.kind, label).toBe('violation')
          report.checkpointControls.push({
            name: label,
            cell,
            checkpoint: entry.checkpoint,
            verdict: rejected,
          })
        }
        // Field-specific corruptions include the relational status checks and
        // exact reentrant status sequence; no publication count is invented.
        for (let at = 0; at < result.trace.length; at++)
          for (const [field, value] of Object.entries(result.trace[at].value)) {
            const name = key + ': ' + field
            if (report.calibrations.some((control) => control.name === name))
              continue
            const wrong = Array.isArray(value)
              ? [...value, 'wrong']
              : typeof value === 'boolean'
                ? !value
                : typeof value === 'number'
                  ? value + 1
                  : 'wrong'
            const trace = result.trace.map((entry, index) =>
              index === at
                ? { ...entry, value: { ...entry.value, [field]: wrong } }
                : entry,
            )
            const rejected = model.check(cell, trace, expected)
            expect(rejected.kind, name).toBe('violation')
            report.calibrations.push({
              name,
              cell,
              checkpoint: result.trace[at].checkpoint,
              verdict: rejected,
            })
          }
      }
      const witnessFile = join(work, key + '-witness.cfg')
      writeFileSync(witnessFile, configuration(family, held, {}, true))
      let rejected
      try {
        await tlaModel(options(witnessFile))
      } catch (error) {
        rejected = String(error)
      }
      expect(rejected).toContain('PreparedCutUnreachable')
      report.formalControls.push({
        family,
        held,
        control: 'original StartRecovery reaches bracket',
        rejected,
      })
    }
    report.legacyCalls = getLegacyCalls()
    const failed = { ...cells[failedRunCell], family: 'replacement' },
      model = models.get('replacement-false'),
      expected = model.predict(failed)
    for (const [name, wrong, checkpoint] of [
      ['run never fails', { fail: () => {} }, 'replacement status'],
      [
        'later replacement publishes ready',
        { laterPublications: (statuses) => [...statuses, 'ready'] },
        'later replacement status',
      ],
      [
        'replacement keeps initial rows',
        { replacementRows: () => [{ id: 1, value: 'initial' }] },
        'replacement rows',
      ],
    ]) {
      const result = await collect(failed, wrong),
        verdict = model.check(failed, result.trace, expected)
      expect(verdict.kind, name).toBe('violation')
      expect(verdict.checkpoint, name).toBe(checkpoint)
      report.originalControls.push({
        name,
        cell: failed,
        checkpoint,
        verdict,
        failure: result.failure,
      })
    }
    for (const [flag, invariant] of [
      ['HoldTruncate', 'TruncateVisibleOnAcceptance'],
      ['DelayAcceptanceSignal', 'AcceptedSignalFollowsAcceptance'],
    ]) {
      const configFile = join(work, flag + '.cfg')
      writeFileSync(
        configFile,
        configuration('replacement', true, { [flag]: true }),
      )
      let rejected
      try {
        await tlaModel(options(configFile))
      } catch (error) {
        rejected = String(error)
      }
      expect(rejected, flag).toContain(invariant)
      report.formalControls.push({ flag, invariant, rejected })
    }
    report.allLegacyCalls = getLegacyCalls()
    report.publicationEvidence = publicationEvidence
    expect(report.compared).toBe(scenarios.length)
    expect(report.compatibilityControls.length).toBe(6)
    expect(report.reach.actual).toBe(report.reach.predicted)
    expect(report.reach.actual).toBeGreaterThan(0)
    if (!audit)
      expect(
        Object.values(report.allLegacyCalls).every((value) => value === 0),
      ).toBe(true)
  } catch (error) {
    report.errors.push({ error: String(error), stack: error.stack })
    throw error
  } finally {
    report.traceDigest = digest.digest('hex')
    report.work = work
    writeFileSync('__REPORT__', JSON.stringify(report, null, 2))
  }
}, 30000)
