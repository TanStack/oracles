import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { it, expect } from '__VITEST__'
import { tlaModel } from '__TLA__'
import {
  acceptedBeforeSettlement,
  acceptedCells,
  getLegacyApplyCalls,
} from '__ORACLE__'
import { assertRows, sorted } from '__HARNESS__'
import { closed, initial } from '__SUPPORT__'
const audit = process.env.RETIREMENT_AUDIT === '1'
const labels = [
  'accepted source remains queued',
  'caller after acceptance',
  'native already committed',
  'closed connection 1',
  'caller after settlement',
  'accepted work precedes caller',
  'accepted work survives closure',
  'confirmation and optimistic drop',
  'closed connection 2',
]
const actions = (cell) => [
  'Read',
  'Read',
  `CloseAndRead(${JSON.stringify(cell.reason)})`,
  'Read',
  'PublishAndSettle',
  'Read',
  'Read',
  'Read',
  'Read',
]
const invariants = [
  'TypeOK',
  'ClosedConnectionsDoNotBecomeReady',
  'ReadAuthority',
  'AdmissionAuthority',
  'NativeAdmissionAccounting',
  'TruthfulSettlement',
  'AcceptedWorkIsAccountedFor',
  'OnlyCommittedWritesPublish',
  'AcceptedWorkPrecedesCaller',
  'FinishPolicyConfirms',
]

// The existing IDB contract equates an absent optional field with undefined.
// Retain every other user field, typed key, row and multiplicity.
function observedRows(actual) {
  return sorted(actual).map((row) =>
    Object.fromEntries(
      Object.entries(row).filter(([, value]) => value !== undefined),
    ),
  )
}

// Decode only the alias's row tuples, scalars and booleans. Actual user rows
// stay whole: unexpected properties, duplicates and typed keys remain visible.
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
        key === 'rows'
          ? sorted(
              value.map(([[tag, id], name]) => {
                if (typeof id !== tag)
                  throw new Error('TLA row key tag/type mismatch')
                return { id, name }
              }),
            )
          : value,
      ]
    }),
  )
}

it('uses TLA for every accepted-publication observation after connection retirement', async () => {
  const work = mkdtempSync(join(tmpdir(), 'tla-retirement-spec-'))
  copyFileSync('__SPEC__', join(work, 'retirement_oracle.tla'))
  copyFileSync('__PROTOTYPE__', join(work, 'AcceptedPublication.tla'))
  const report = {
    dbCommit: '__DB_COMMIT__',
    mode: audit ? 'audit' : 'native',
    property: 'indexeddb.retirement-accepted-publication',
    histories: acceptedCells.length,
    compared: 0,
    checkpoints: 0,
    legacyApplyCalls: 0,
    statistics: {},
    calibrations: [],
    checkpointControls: [],
    compatibilityControls: [],
    controls: [],
    errors: [],
  }
  const digest = createHash('sha256')
  const calibrate = new Set()
  function configuration(kind, fault = 'none', witness = false) {
    return [
      `INIT ${witness ? 'WitnessInit' : 'AcceptedInit'}`,
      `NEXT ${witness ? 'WitnessNext' : 'BoundaryNext'}`,
      'ALIAS Observation',
      'CHECK_DEADLOCK FALSE',
      'CONSTANTS',
      'OpCount = 1',
      'Policy = "finish"',
      `Fault = ${JSON.stringify(fault)}`,
      `Operation = ${JSON.stringify(kind)}`,
      'INVARIANTS',
      ...invariants,
      ...(witness ? ['AcceptedCutUnreachable'] : []),
    ].join('\n')
  }
  const options = (configFile) => ({
    file: join(work, 'AcceptedPublication.tla'),
    configFile,
    limits: { timeoutMs: 5000, maxStates: 100, maxTransitions: 200 },
    actions,
    checkpoint: (_action, at) => labels[at],
    project,
    law: 'accepted work survives retirement',
  })
  try {
    for (const kind of [...new Set(acceptedCells.map((cell) => cell.kind))]) {
      const configFile = join(work, `${kind}.cfg`)
      writeFileSync(configFile, configuration(kind))
      const model = await tlaModel(options(configFile))
      report.statistics[kind] = model.statistics
      for (const cell of acceptedCells.filter((cell) => cell.kind === kind)) {
        const trace = []
        const record = (checkpoint, value) =>
          trace.push({ checkpoint, value: structuredClone(value) })
        const rows = (actual, cut) =>
          record(cut, { rows: observedRows(actual) })
        globalThis.__tlaRetirementProbe = {
          rows,
          auditRows(actual, expected, cut) {
            const value = sorted(actual)
            rows(value, cut)
            assertRows(value, expected, cut)
          },
          scalar(cut, caller) {
            record(cut, { caller })
          },
          auditScalar(cut, actual, expected) {
            record(cut, { caller: actual })
            expect(actual).toBe(expected)
          },
          closed(collection, statuses, cut) {
            if (audit) closed(collection, statuses)
            const firstCrash = statuses.indexOf('crashed')
            record(cut, {
              status: collection.status,
              retirementObservable: firstCrash >= 0,
              retiredStatusSuffix: statuses
                .slice(firstCrash)
                .every((status) => status === 'crashed'),
            })
          },
        }
        try {
          await acceptedBeforeSettlement(cell)
        } finally {
          delete globalThis.__tlaRetirementProbe
        }
        const expected = model.predict(cell)
        const verdict = model.check(cell, trace, expected)
        expect(verdict, JSON.stringify({ cell, verdict })).toEqual({
          kind: 'pass',
        })
        digest.update(JSON.stringify({ cell, trace }) + '\n')
        report.compared++
        report.checkpoints += trace.length
        if (
          !report.compatibilityControls.some((control) => control.kind === kind)
        ) {
          const same = trace.map((entry) =>
            'rows' in entry.value
              ? {
                  ...entry,
                  value: {
                    rows: observedRows(
                      entry.value.rows.map((row) => ({
                        ...row,
                        optional: undefined,
                      })),
                    ),
                  },
                }
              : entry,
          )
          const accepted = model.check(cell, same, expected)
          expect(accepted).toEqual({ kind: 'pass' })
          report.compatibilityControls.push({
            kind,
            control: 'undefined optional property equals absence',
            verdict: accepted,
          })
        }
        // Every row-semantic control targets the operation-dependent rows at
        // caller settlement, not just the common initial seed.
        const rowAt = 5
        const cases = [
          [
            'lost operation effect',
            rowAt,
            (v) => ({ ...v, rows: sorted(initial) }),
          ],
          [
            'wrong row value',
            rowAt,
            (v) => ({
              ...v,
              rows: v.rows.map((r, i) =>
                i === 0 ? { ...r, name: 'wrong' } : r,
              ),
            }),
          ],
          [
            'wrong key type',
            rowAt,
            (v) => ({
              ...v,
              rows: v.rows.map((r) =>
                typeof r.id === 'number' ? { ...r, id: String(r.id) } : r,
              ),
            }),
          ],
          [
            'extra user field',
            rowAt,
            (v) => ({
              ...v,
              rows: v.rows.map((r, i) =>
                i === 0 ? { ...r, unexpected: true } : r,
              ),
            }),
          ],
          ['missing row', rowAt, (v) => ({ ...v, rows: v.rows.slice(1) })],
          [
            'duplicate row',
            rowAt,
            (v) => ({ ...v, rows: [...v.rows, v.rows[0]] }),
          ],
          [
            'premature caller success',
            1,
            (v) => ({ ...v, caller: 'fulfilled' }),
          ],
          ['lost caller success', 4, (v) => ({ ...v, caller: 'rejected' })],
          ['recovered closed status', 3, (v) => ({ ...v, status: 'ready' })],
          [
            'missing retirement event',
            3,
            (v) => ({ ...v, retirementObservable: false }),
          ],
          [
            'later status recovery',
            8,
            (v) => ({ ...v, retiredStatusSuffix: false }),
          ],
        ]
        if (
          !report.checkpointControls.some(
            (control) => control.cell.kind === kind,
          )
        ) {
          for (let at = 0; at < trace.length; at++) {
            const value = trace[at].value
            const wrongValue =
              'rows' in value
                ? {
                    ...value,
                    rows: [...value.rows, { id: 999, name: 'unexpected' }],
                  }
                : 'caller' in value
                  ? {
                      ...value,
                      caller:
                        value.caller === 'pending' ? 'fulfilled' : 'pending',
                    }
                  : { ...value, status: 'ready' }
            const wrong = trace.map((entry, index) =>
              index === at ? { ...entry, value: wrongValue } : entry,
            )
            const rejected = model.check(cell, wrong, expected)
            expect(rejected.kind, kind + ': ' + trace[at].checkpoint).toBe(
              'violation',
            )
            report.checkpointControls.push({
              cell,
              checkpoint: trace[at].checkpoint,
              verdict: rejected,
            })
          }
        }
        for (const [name, at, corrupt] of cases) {
          const key = kind + ': ' + name
          if (calibrate.has(key)) continue
          const wrong = trace.map((entry, index) =>
            index === at ? { ...entry, value: corrupt(entry.value) } : entry,
          )
          const rejected = model.check(cell, wrong, expected)
          expect(rejected.kind, key).toBe('violation')
          calibrate.add(key)
          report.calibrations.push({
            name,
            cell,
            checkpoint: trace[at].checkpoint,
            verdict: rejected,
          })
        }
      }
      const witnessFile = join(work, `${kind}-witness.cfg`)
      writeFileSync(witnessFile, configuration(kind, 'none', true))
      let witness
      try {
        await tlaModel(options(witnessFile))
      } catch (error) {
        witness = String(error)
      }
      expect(witness, kind + ' accepted-cut reachability').toContain(
        'AcceptedCutUnreachable',
      )
      report.controls.push({
        kind,
        control: 'accepted starting cut is reachable through original actions',
        rejected: witness,
      })
    }
    for (const [fault, invariant] of [
      ['dropAccepted', 'AcceptedWorkIsAccountedFor'],
      ['rejectCommitted', 'TruthfulSettlement'],
      ['explicitClose', 'ClosedConnectionsDoNotBecomeReady'],
    ]) {
      const configFile = join(work, `${fault}.cfg`)
      writeFileSync(configFile, configuration('insert', fault))
      let rejected
      try {
        await tlaModel(options(configFile))
      } catch (error) {
        rejected = String(error)
      }
      expect(rejected, fault).toContain(invariant)
      report.controls.push({ fault, invariant, rejected })
    }
    const aliasSpec = join(work, 'AliasError.tla')
    const aliasConfig = join(work, 'AliasError.cfg')
    writeFileSync(
      aliasSpec,
      `---- MODULE AliasError ----\nVARIABLE value\nInit == value = 0\nNext == value' = value\nBroken == [answer |-> ("anchor" = 1)]\n====\n`,
    )
    writeFileSync(
      aliasConfig,
      'INIT Init\nNEXT Next\nALIAS Broken\nCHECK_DEADLOCK FALSE\n',
    )
    let broken
    try {
      broken = await tlaModel({
        file: aliasSpec,
        configFile: aliasConfig,
        limits: { timeoutMs: 5000, maxStates: 1, maxTransitions: 1 },
        actions: () => ['Next'],
        checkpoint: () => 'alias',
        project: (state) => state,
        law: 'alias diagnostic probe',
      })
    } catch (error) {
      report.aliasDiagnostic = {
        outcome: 'rejected during preparation',
        error: String(error),
      }
    }
    if (broken) {
      const rendered = broken.predict(null).steps[0].transitions[0].value
      report.aliasDiagnostic = {
        outcome: 'prepared with diagnostic data',
        fields: Object.keys(rendered),
        diagnostic: rendered._ALIASEvalError,
      }
      expect(rendered._ALIASEvalError).toContain('equality')
    }
    report.legacyApplyCalls = getLegacyApplyCalls()
    expect(report.compared).toBe(acceptedCells.length)
    expect(report.checkpoints).toBe(acceptedCells.length * labels.length)
    expect(report.calibrations.length).toBe(33)
    expect(report.checkpointControls.length).toBe(27)
    expect(report.compatibilityControls.length).toBe(3)
    if (!audit) expect(report.legacyApplyCalls).toBe(0)
  } catch (error) {
    report.errors.push({ error: String(error), stack: error.stack })
    throw error
  } finally {
    report.traceDigest = digest.digest('hex')
    report.work = work
    writeFileSync('__REPORT__', JSON.stringify(report, null, 2))
  }
}, 30000)
