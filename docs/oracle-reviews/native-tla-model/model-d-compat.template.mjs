import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { it, expect } from '__VITEST__'
import { tlaModel } from '__TLA__'
import {
  createLaggingSourceDriver,
  laggingSourceProjection,
  cells,
  requiredStates,
} from '__MODEL_D__'

const original = '__MODEL_DIRECTORY__'
const prototype = '__PROTOTYPE_DIRECTORY__'
const reportFile = '__REPORT__'
const mode = process.env.MODEL_D_AUDIT === '1' ? 'audit' : 'native'

// Configuration contains the original grammar's prefix tree, with no outputs.
// Native model expectations come entirely from ModelD.tla and InitialReadiness.
function edgesFor(histories) {
  const nodes = [new Map()]
  for (const cell of histories) {
    const labels = [
      [cell.consumer, cell.initialReply ?? 'normal'],
      ...cell.steps.map((step) => [step]),
    ]
    let at = 0
    for (const label of labels) {
      const key = JSON.stringify(label)
      if (!nodes[at].has(key)) {
        nodes[at].set(key, nodes.length)
        nodes.push(new Map())
      }
      at = nodes[at].get(key)
    }
  }
  return `<<${nodes
    .map(
      (edges) =>
        `{${[...edges]
          .map(
            ([label, to]) =>
              `[label |-> <<${JSON.parse(label).map(JSON.stringify).join(', ')}>>, to |-> ${to + 1}]`,
          )
          .join(', ')}}`,
    )
    .join(',\n')}>>`
}

// This decoder only changes representation: booleans, integer sequences and
// the two explicit null/undefined sentinels. It contains no readiness/row rules.
function decode(value) {
  if (value === '"$undefined"') return undefined
  if (value === '"$null"') return null
  return JSON.parse(
    value
      .replaceAll('<<', '[')
      .replaceAll('>>', ']')
      .replaceAll('TRUE', 'true')
      .replaceAll('FALSE', 'false'),
  )
}
function actionsOf(cell) {
  return [
    `Setup(${JSON.stringify(cell.consumer)},${JSON.stringify(cell.initialReply ?? 'normal')})`,
    ...cell.steps.map((step) => `Step(${JSON.stringify(step)})`),
  ]
}
function flatten(value) {
  return { ...value.observation, twinDisagreement: value.twinDisagreement }
}

it('uses TLA alone for every Model D observation and unchanged history', async () => {
  const work = mkdtempSync(join(tmpdir(), 'tla-model-d-'))
  const report = {
    mode,
    histories: cells.length,
    compared: 0,
    checkpoints: 0,
    oldPredictions: 0,
    reachCounts: Object.fromEntries(requiredStates.map((state) => [state, 0])),
    controls: [],
    statistics: {},
    calibrations: [],
    mismatches: [],
    setupErrors: [],
  }
  writeFileSync(join(work, 'inputs.json'), JSON.stringify(cells, null, 2))
  const calibrated = new Set()
  const digest = createHash('sha256')
  try {
    for (const shape of [...new Set(cells.map((cell) => cell.shape))]) {
      const histories = cells.filter((cell) => cell.shape === shape)
      const shapeWork = join(work, shape)
      mkdirSync(shapeWork)
      copyFileSync(
        new URL('InitialReadiness.tla', original),
        join(shapeWork, 'InitialReadiness.tla'),
      )
      copyFileSync(join(prototype, 'ModelD.tla'), join(shapeWork, 'ModelD.tla'))
      const lazy = shape === 'join' || shape === 'include'
      const eager = shape === 'eager-root' || shape === 'eager-default' || lazy
      const config = [
        'INIT ModelDInit',
        'NEXT ModelDNext',
        'ALIAS Observation',
        'CHECK_DEADLOCK FALSE',
        'INVARIANTS TypeOK ReadyMeansCovered ReadyWhenCovered RowsAtReady ConsumersAgree NoSpuriousFailure DeferredAcquisition',
        'CONSTANTS',
        `Shape = ${JSON.stringify(shape)}`,
        `RootMode = "${eager ? 'eager' : 'onDemand'}"`,
        `HasLazy = ${lazy ? 'TRUE' : 'FALSE'}`,
        `Ordered = ${shape === 'ordered' ? 'TRUE' : 'FALSE'}`,
        'Resume = FALSE',
        'MaxAcq = 5',
        'MaxDisturb = 3',
        ...[
          'OldRule',
          'IgnoreEager',
          'EffectNoTakeover',
          'EffectAbortLatch',
          'AbortIsFailure',
          'SettleWithoutRows',
          'RetryNoRenew',
          'Recompute',
          'WindowEarly',
        ].map((name) => `${name} = FALSE`),
      ].join('\n')
      writeFileSync(
        join(shapeWork, 'InputGrammar.tla'),
        `---- MODULE InputGrammar ----\nEdges == ${edgesFor(histories)}\n====\n`,
      )
      const configFile = join(shapeWork, `${shape}.cfg`)
      writeFileSync(configFile, config)
      const model = await tlaModel({
        file: join(shapeWork, 'ModelD.tla'),
        configFile,
        limits: { timeoutMs: 5000, maxStates: 5000, maxTransitions: 5000 },
        actions: actionsOf,
        checkpoint: (_action, at) => `step ${at}`,
        project: (state) =>
          Object.fromEntries(
            Object.entries(state).map(([key, value]) => [key, decode(value)]),
          ),
        law: 'Model D follows TLA',
      })
      report.statistics[shape] = model.statistics
      for (const cell of histories) {
        const trace = []
        const oldTrace = []
        const reached = new Set()
        const driver = createLaggingSourceDriver(
          cell.consumer,
          cell.shape,
          cell.steps.includes('settle-replay'),
          cell.initialReply,
          (state) => reached.add(state),
        )
        const projection = laggingSourceProjection(cell.consumer, cell.shape)
        if (mode === 'native')
          projection.recompute = () => {
            throw new Error('Native trace consulted the old TypeScript model')
          }
        let context
        let primary
        try {
          context = await driver.setup()
          await driver.start(context)
          const capture = () => {
            const checkpoint = `step ${trace.length}`
            trace.push({
              checkpoint,
              value: flatten(projection.observe(context)),
            })
            if (mode === 'audit') {
              oldTrace.push({
                checkpoint,
                value: flatten(projection.recompute(context)),
              })
              report.oldPredictions++
            }
          }
          capture()
          for (const step of cell.steps) {
            await driver.apply(step, context, () => {
              throw new Error('Unexpected extra checkpoint')
            })
            capture()
          }
          const expected = model.predict(cell)
          const verdict = model.check(cell, trace, expected)
          if (verdict.kind !== 'pass') {
            report.mismatches.push({ cell, verdict, trace, expected })
            throw new Error(
              `Native mismatch: ${JSON.stringify({ cell, verdict })}`,
            )
          }
          if (mode === 'audit') {
            const oldVerdict = model.check(cell, oldTrace, expected)
            if (oldVerdict.kind !== 'pass') {
              report.mismatches.push({ cell, verdict: oldVerdict, oldTrace })
              throw new Error(
                `Old model mismatch: ${JSON.stringify({ cell, verdict: oldVerdict })}`,
              )
            }
          }
          digest.update(JSON.stringify({ cell, trace }) + '\n')
          for (const state of reached) report.reachCounts[state]++
          report.compared++
          report.checkpoints += trace.length
          for (let at = 0; at < trace.length; at++)
            for (const [field, value] of Object.entries(trace[at].value)) {
              if (calibrated.has(field)) continue
              if (field === 'otherEvents' && value === 0) continue
              if (Array.isArray(value) && value.length === 0) continue
              if (value === undefined || value === null) {
                if (field !== 'twinDisagreement') continue
              }
              const wrong = Array.isArray(value)
                ? [...value, 999]
                : typeof value === 'boolean'
                  ? !value
                  : typeof value === 'number'
                    ? value + 1
                    : {}
              const corrupted = trace.map((entry, index) =>
                index === at
                  ? { ...entry, value: { ...entry.value, [field]: wrong } }
                  : entry,
              )
              const rejected = model.check(cell, corrupted, expected)
              expect(rejected.kind, `calibration ${field}`).toBe('violation')
              calibrated.add(field)
              report.calibrations.push({
                field,
                cell,
                checkpoint: trace[at].checkpoint,
                verdict: rejected,
              })
            }
        } catch (error) {
          primary = error
          throw error
        } finally {
          if (context) {
            try {
              await driver.apply('settle', context, () => undefined)
              await driver.cleanup(context)
            } catch (cleanup) {
              if (primary)
                throw new AggregateError(
                  [primary, cleanup],
                  'Probe and cleanup failed',
                  { cause: primary },
                )
              throw cleanup
            }
          }
        }
      }
    }
    for (const state of requiredStates)
      expect(report.reachCounts[state], state).toBeGreaterThan(0)
    expect([...calibrated].sort()).toEqual(
      [
        'ready',
        'preloadSettled',
        'postIds',
        'acquisitions',
        'twinDisagreement',
        'enteredPostIds',
        'otherEvents',
        'resolvedIds',
      ].sort(),
    )
    for (const [shape, flag, invariant] of [
      ['direct', 'OldRule', 'ReadyWhenCovered'],
      ['eager-root', 'IgnoreEager', 'ReadyMeansCovered'],
    ]) {
      const shapeWork = join(work, shape)
      const config = readFileSync(
        join(shapeWork, `${shape}.cfg`),
        'utf8',
      ).replace(`${flag} = FALSE`, `${flag} = TRUE`)
      const configFile = join(shapeWork, 'wrong-rule.cfg')
      writeFileSync(configFile, config)
      let rejected
      try {
        await tlaModel({
          file: join(shapeWork, 'ModelD.tla'),
          configFile,
          limits: { timeoutMs: 5000, maxStates: 5000, maxTransitions: 5000 },
          actions: actionsOf,
          checkpoint: (_action, at) => `step ${at}`,
          project: (state) => state,
          law: 'wrong readiness rule',
        })
      } catch (error) {
        rejected = String(error)
      }
      expect(rejected, flag).toContain(invariant)
      report.controls.push({ shape, flag, invariant, rejected })
    }
    expect(report.compared).toBe(cells.length)
    if (mode === 'native') expect(report.oldPredictions).toBe(0)
  } catch (error) {
    report.setupErrors.push({ error: String(error), stack: error.stack })
    throw error
  } finally {
    report.traceDigest = digest.digest('hex')
    report.work = work
    writeFileSync(reportFile, JSON.stringify(report, null, 2))
  }
}, 30000)
