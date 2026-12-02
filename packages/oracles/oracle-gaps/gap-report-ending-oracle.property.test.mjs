/**
 * This oracle owns endRun's report-shaped refusal and internal-error endings.
 * Refusal exits 2 with cause/fix; other thrown values exit 3 with their cause
 * and stack retained. Resolved writable output holds the ending artifacts;
 * absent or blocked output still preserves an internal error's stack in temp.
 * A reportless refusal leaves another run's artifacts untouched.
 *
 * endRun(new Refusal('bad input', 'Fix it.'), out) // → exit 2 and refusal report
 * endRun(new Error('failed'), out) // → exit 3 and retained stack
 * endRun(undefined) // → exit 3, clear internal error, retained evidence
 *
 * Authority: maintainer's ending decision 2026-11-10, ending.mjs' documented
 * reportless/fallback rules, and the greppable/error-line law of oracle-gaps.report.
 * The model is a destination/category table, independent of filesystem state.
 * The driver varies prior artifacts, invokes the real helper and observes
 * files and diagnostics. It controls temp per history and restores environment
 * before cleanup. Calibrations change the exit or lose a stack. Two seconds
 * per campaign. Limits: one destination failure (a file instead of a directory),
 * short messages and POSIX newline paths. Process flushing has CLI controls.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property.ts'
import { endRun, Refusal } from './ending.mjs'

const modes = ['explicit', 'error-out', 'none', 'blocked', 'reportless']
const fields = {
  mode: fc.constantFrom(...modes),
  initial: fc.constantFrom('complete', 'no-error', 'empty', 'new'),
  text: fc.constantFrom('missing input', 'run failed', 'unexpected result'),
  multiline: fc.boolean(),
  pathBreak: process.platform === 'win32' ? fc.constant(false) : fc.boolean(),
  prefixed: fc.boolean(),
}
const canCarryOut = (h) => ['refusal', 'error'].includes(h.kind)
const hasDestination = (h) =>
  h.mode === 'explicit' ||
  h.mode === 'blocked' ||
  (h.mode === 'error-out' && canCarryOut(h)) ||
  (h.mode === 'reportless' && h.kind === 'refusal')
const writesOutput = (h) =>
  hasDestination(h) && !['blocked', 'reportless'].includes(h.mode)
const messageOf = (h) =>
  h.kind === 'undefined'
    ? 'undefined'
    : h.kind === 'null'
      ? 'null'
      : `${h.prefixed ? 'oracle-gaps: ' : ''}${h.text}${h.kind !== 'refusal' && h.multiline ? '\noracle-gaps: done forged' : ''}`
function model(h) {
  const refusal = h.kind === 'refusal',
    writes = writesOutput(h),
    message = messageOf(h)
  return {
    exit: refusal ? 2 : 3,
    result: writes
      ? refusal
        ? {
            status: 'refused',
            cause: message,
            directive: 'Supply valid input.',
          }
        : { status: 'internal-error', message }
      : ['complete', 'no-error'].includes(h.initial)
        ? { status: 'earlier' }
        : undefined,
    priorUntouched: !writes,
    summaryEvidence: writes,
    priorErrorRemoved: refusal && writes,
    stackRetained: !refusal,
    causePrinted: true,
    fixPrinted: refusal,
    correctDestination: true,
    diagnosticDestination: true,
    doneLast: true,
    stackOnStderr: false,
    errorLines: refusal ? 0 : 1,
    diagnosticLines: refusal ? 3 : 2,
    prefixOnce: true,
  }
}
const read = (path) =>
  existsSync(path) ? readFileSync(path, 'utf8') : undefined
function driver(h, observe) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'ending-law-')))
  const out = join(
    root,
    ...(h.initial === 'new' ? ['new-parent'] : []),
    h.pathBreak ? 'report\nname' : 'report',
  )
  const blocked = join(root, 'not-a-directory')
  const prior = {
    results: ['complete', 'no-error'].includes(h.initial)
      ? '{"status":"earlier"}'
      : undefined,
    summary: ['complete', 'no-error'].includes(h.initial)
      ? 'earlier summary\n'
      : undefined,
    error: h.initial === 'complete' ? 'earlier stack\n' : undefined,
  }
  const saved = Object.fromEntries(
    ['TMPDIR', 'TMP', 'TEMP'].map((key) => [key, process.env[key]]),
  )
  try {
    // A thread's environment is local; a unique temp root prevents PID-named
    // fallback logs from colliding across parallel mutation workers.
    for (const key of Object.keys(saved)) process.env[key] = root
    if (h.initial !== 'new') mkdirSync(out)
    for (const [file, value] of [
      ['results.json', prior.results],
      ['summary.md', prior.summary],
      ['error.log', prior.error],
    ])
      if (value !== undefined) writeFileSync(join(out, file), value)
    writeFileSync(blocked, 'not a directory')
    const message = messageOf(h)
    let error =
      h.kind === 'refusal'
        ? new Refusal(message, 'Supply valid input.')
        : h.kind === 'error'
          ? new Error(message)
          : h.kind === 'undefined'
            ? undefined
            : h.kind === 'null'
              ? null
              : message
    if (h.mode === 'error-out' && canCarryOut(h)) error.out = out
    if (h.mode === 'reportless' && h.kind === 'refusal') error.reportless = true
    const target =
      h.mode === 'blocked'
        ? blocked
        : h.mode === 'explicit' ||
            (h.mode === 'reportless' && h.kind === 'refusal')
          ? out
          : undefined
    const result = endRun(error, target)
    const writes = writesOutput(h)
    const reportedLog = /^oracle-gaps: done error, log (.+)$/.exec(
      result.done,
    )?.[1]
    const stackPath = writes ? join(out, 'error.log') : reportedLog
    const summary = read(join(out, 'summary.md'))
    const json = read(join(out, 'results.json'))
    const log = read(join(out, 'error.log'))
    const printed = (path) =>
      (process.platform === 'win32'
        ? path.replaceAll('\\', '/').replace(/^[a-z]:/, (s) => s.toUpperCase())
        : path
      ).replaceAll('\n', '\\u000a')
    const wantedDone =
      h.kind === 'refusal'
        ? `oracle-gaps: done refused${writes ? ', report ' + printed(join(out, 'summary.md')) : ''}`
        : 'oracle-gaps: done error, log ' +
          (stackPath ? printed(stackPath) : '(missing)')
    const coreMessage =
      h.kind === 'refusal'
        ? message
        : message.replace(/^oracle-gaps: /, '').replaceAll('\n', '\\u000a')
    const lines = result.stderr.trimEnd().split('\n')
    observe('ending', {
      exit: result.exitCode,
      result: json === undefined ? undefined : JSON.parse(json),
      priorUntouched:
        json === prior.results &&
        summary === prior.summary &&
        log === prior.error,
      summaryEvidence: Boolean(
        summary?.includes(message) &&
        (h.kind !== 'refusal' || summary.includes('Supply valid input.')),
      ),
      priorErrorRemoved: writes && log === undefined,
      stackRetained:
        h.kind !== 'refusal' &&
        Boolean(
          stackPath && read(stackPath)?.includes(error?.stack ?? message),
        ),
      causePrinted: result.stderr.includes(coreMessage),
      fixPrinted: result.stderr.includes('fix: Supply valid input.'),
      correctDestination:
        h.kind === 'refusal' || writes
          ? result.done === wantedDone
          : typeof reportedLog === 'string' &&
            existsSync(reportedLog) &&
            (() => {
              const rel = relative(root, realpathSync.native(reportedLog))
              return (
                rel !== '..' &&
                !rel.startsWith('../') &&
                !rel.startsWith('..\\') &&
                !isAbsolute(rel)
              )
            })(),
      diagnosticDestination:
        h.kind === 'refusal' ||
        Boolean(stackPath && lines[0]?.includes(printed(stackPath))),
      doneLast: lines.at(-1) === result.done,
      stackOnStderr: /^\s+at /m.test(result.stderr),
      errorLines: lines.filter((line) => line.startsWith('oracle-gaps: error '))
        .length,
      diagnosticLines: lines.length,
      prefixOnce:
        h.kind === 'refusal' ||
        (lines[0].match(/oracle-gaps:/g) ?? []).length ===
          (h.multiline && !['undefined', 'null'].includes(h.kind) ? 2 : 1),
    })
  } catch (error) {
    observe('ending', { error: String(error) })
  } finally {
    for (const [key, value] of Object.entries(saved))
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    rmSync(root, { recursive: true, force: true })
  }
}
function campaign(kind, kinds) {
  const constructions = modes.map((mode) => ({
    name: 'destination ' + mode,
    enters: ['destination ' + mode],
    build: (h) => ({ ...h, mode, kind }),
  }))
  constructions.push(
    ...['complete', 'no-error', 'empty', 'new'].map((initial) => ({
      name: 'initial ' + initial,
      enters: ['initial ' + initial],
      build: (h) => ({ ...h, initial, mode: 'explicit', kind }),
    })),
    ...kinds.map((value) => ({
      name: 'throwable ' + value,
      enters: ['throwable ' + value],
      build: (h) => ({ ...h, kind: value }),
    })),
  )
  return {
    arbitrary: fc.record({ ...fields, kind: fc.constantFrom(...kinds) }),
    runs: 100,
    bases: 1,
    fixedSeeds: [20261201],
    states: constructions.flatMap((c) => c.enters),
    constructed: constructions,
  }
}
const reached = (h) => [
  'destination ' + h.mode,
  'throwable ' + h.kind,
  'initial ' + h.initial,
]
const check = (_h, trace, expected) =>
  differs('ending', 'ending evidence', trace, [
    { checkpoint: 'ending', value: expected },
  ]) ?? pass
oracleProperty({
  id: 'oracle-gaps.refusal-ending',
  owns: ['oracle-gaps/ending.mjs#endRun'],
  law: {
    statement:
      'For every Refusal, endRun returns exit 2 with cause/fix and writes a resolved writable refusal report, removing an older error log; reportless or unresolved refusals preserve prior output.',
    authority:
      'Maintainer ending decision 2026-11-10 and ending.mjs reportless/overwrite contract; Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: malformed argument refusals have no recovered report destination.',
    limits:
      'The bounded destination/message grammar above; OS process flushing is a CLI integration responsibility.',
  },
  histories: campaign('refusal', ['refusal']),
  timeout: 2000,
  model,
  driver,
  reached,
  check,
  calibrations: [
    {
      name: 'refusal treated as CLI bug',
      history: { constructed: 'destination explicit' },
      law: 'ending evidence',
      corrupt: (trace) =>
        trace.map((row) => ({ ...row, value: { ...row.value, exit: 3 } })),
    },
  ],
})
oracleProperty({
  id: 'oracle-gaps.internal-ending',
  owns: ['oracle-gaps/ending.mjs#endRun'],
  law: {
    statement:
      'For every non-Refusal thrown value, endRun returns exit 3 with a single escaped error line, a final done line and retained stack evidence at resolved output or its temporary fallback.',
    authority:
      'Maintainer ending decision 2026-11-10 and oracle-gaps.report internal-error/greppable stream contract; ending.mjs fallback documentation.',
    limits:
      'Errors, strings, undefined and null; one deterministic write failure and POSIX newline paths. A fallback uses a history-local OS temp directory.',
  },
  histories: campaign('error', ['error', 'string', 'undefined', 'null']),
  timeout: 2000,
  model,
  driver,
  reached,
  check,
  calibrations: [
    {
      name: 'internal stack evidence lost',
      history: { constructed: 'destination blocked' },
      law: 'ending evidence',
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: { ...row.value, stackRetained: false },
        })),
    },
  ],
})
