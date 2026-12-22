/**
 * A report-writing refusal replaces an earlier run's artifacts. Earlier
 * coverage cannot remain beside the new refusal as if it described that run.
 *
 * ```js
 * endRun(refusal, out) // → refusal artifacts, no previous coverage
 * endRun(reportlessRefusal, out) // → leaves the active run's files alone
 * check({explainCoverage: true}) // → coverage beside its completed results
 * ```
 *
 * For every refusal with a writable output directory, writing its results
 * invalidates earlier coverage there. A reportless refusal owns none of the
 * active run's files. Unclaimed endings must acquire the existing directory
 * claim first. Coverage candidates remain in memory until the matching results
 * and summary are complete. Primitive internal errors retain the ending
 * contract's diagnostic and log. The documented ending contract in ending.mjs and the
 * History coverage reference supply these rules.
 *
 * The finite model reads only whether coverage existed and whether this
 * ending owns a directory. The driver uses real files and endRun, preserving
 * an unrelated file as a boundary neighbor. Calibrations retain stale evidence
 * or delete another run's evidence. Limits are successful local filesystem
 * writes; permission failures retain the existing best-effort ending behavior.
 */
import fs, {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { differs, oracleProperty, pass, violation } from '../src/index.js'
import { claimForEnding, endRun, Refusal } from './ending.mjs'
import { reportArtifacts } from './report-artifacts.mjs'
const cases = [false, true].flatMap((stale) =>
  [false, true].flatMap((out) =>
    [false, true].flatMap((reportless) =>
      [false, true].flatMap((held) =>
        [false, true].map((viaError) => ({
          stale,
          out,
          reportless,
          held,
          viaError,
        })),
      ),
    ),
  ),
)
oracleProperty({
  id: 'oracle-gaps.coverage-artifacts',
  owns: ['oracle-gaps/ending.mjs#write', 'oracle-gaps/ending.mjs#endRun'],
  law: {
    statement:
      'For every refusal that writes its report, the directory contains no earlier coverage artifact; a reportless or directory-free refusal preserves the previous files.',
    authority:
      'ending.mjs documented replacement and reportless-refusal contract; docs/reference/gap-check-and-replay.md, History coverage.',
    limits:
      'Present/absent coverage, explicit or argument-error output, available/unavailable claims and reportless refusals on a writable local filesystem.',
  },
  histories: { enumerated: cases },
  model: ({ stale, out, reportless, held }) => ({
    coverage: stale && (!out || reportless || held),
    status: out && !reportless && !held ? 'refused' : null,
    claims: out && !reportless ? 1 : 0,
    unrelated: 'keep',
    exit: 2,
  }),
  driver({ stale, out, reportless, held, viaError }, observe) {
    const dir = mkdtempSync(join(tmpdir(), 'oracle-coverage-artifact-'))
    try {
      if (stale) writeFileSync(join(dir, 'coverage.json'), 'earlier evidence')
      writeFileSync(join(dir, 'unrelated.txt'), 'keep')
      const error = new Refusal('bad selection', 'choose a valid source')
      error.reportless = reportless
      error.out = out && viaError ? dir : undefined
      let claims = 0
      const result = endRun(error, out && !viaError ? dir : undefined, () => {
        claims++
        if (held) {
          const busy = new Refusal('claimed directory', 'use a free directory')
          busy.reportless = true
          throw busy
        }
      })
      const results = join(dir, 'results.json')
      observe('artifacts', {
        claims,
        coverage: existsSync(join(dir, 'coverage.json')),
        status: existsSync(results)
          ? JSON.parse(readFileSync(results, 'utf8')).status
          : null,
        unrelated: readFileSync(join(dir, 'unrelated.txt'), 'utf8'),
        exit: result.exitCode,
      })
    } catch (error) {
      observe('artifacts', { error: error.name, message: error.message })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_, trace, expected) =>
    differs('artifacts', 'current run', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'retain stale coverage',
      law: 'current run',
      history: { enumerated: 24 },
      corrupt: ([row]) => [{ ...row, value: { ...row.value, coverage: true } }],
    },
    {
      name: 'erase another run coverage',
      law: 'current run',
      history: { enumerated: 28 },
      corrupt: ([row]) => [
        { ...row, value: { ...row.value, coverage: false } },
      ],
    },
  ],
})

// A candidate is first-pass evidence, not a completed report. Every observed
// write must leave either no coverage or coverage beside its own completed
// results and summary. Their relative write order is otherwise free.
const publication = [false, true].flatMap((previous) =>
  [false, true].flatMap((explain) =>
    [false, true].flatMap((complete) =>
      ['a', 'b'].map((token) => ({ previous, explain, complete, token })),
    ),
  ),
)
function publicationModel({ previous, explain, complete, token }) {
  const old = {
    results: previous ? 'old result' : null,
    summary: previous ? 'old summary' : null,
    coverage: null,
  }
  const current = {
    results: `result ${token}`,
    summary: `summary ${token}`,
    coverage: explain ? { token } : null,
  }
  const partial = [old.results, current.results].flatMap((results) =>
    [old.summary, current.summary].map((summary) => ({
      results,
      summary,
      coverage: null,
    })),
  )
  return {
    begin: old,
    candidate: old,
    write: [...partial, current],
    finish: complete ? current : old,
  }
}
oracleProperty({
  id: 'oracle-gaps.coverage-publication',
  owns: ['oracle-gaps/report-artifacts.mjs#reportArtifacts'],
  law: {
    statement:
      'For every coverage report, published evidence belongs to the same completed invocation as its results and summary; an interrupted candidate supplies no published coverage.',
    authority:
      'docs/reference/gap-check-and-replay.md, History coverage: coverage.json accompanies the usual gap report; ending.mjs replacement and output-directory ownership contract.',
    limits:
      'Fresh or reused writable directories, coverage on or off, first-pass candidates and completion or interruption before publication. Native CLI receiving probes judge wiring and cancellation.',
  },
  histories: {
    enumerated: publication,
    states: [
      'completed',
      'interrupted',
      'coverage on',
      'coverage off',
      'reused',
      'fresh',
    ],
  },
  model: publicationModel,
  driver(plan, observe) {
    const dir = mkdtempSync(join(tmpdir(), 'oracle-coverage-publication-'))
    const write = fs.writeFileSync,
      points = []
    const paths = new Set(
      ['results.json', 'summary.md', 'coverage.json'].map((name) =>
        join(dir, name),
      ),
    )
    const read = (name) =>
      existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : null
    const snapshot = () => ({
      results: read('results.json'),
      summary: read('summary.md'),
      coverage:
        read('coverage.json') === null
          ? null
          : JSON.parse(read('coverage.json')),
    })
    try {
      if (plan.previous) {
        writeFileSync(join(dir, 'results.json'), 'old result')
        writeFileSync(join(dir, 'summary.md'), 'old summary')
        writeFileSync(join(dir, 'coverage.json'), '{"token":"old"}')
      }
      const artifacts = reportArtifacts(dir)
      points.push({ checkpoint: 'begin', value: snapshot() })
      fs.writeFileSync = function (path, ...args) {
        const result = Reflect.apply(write, this, [path, ...args])
        if (paths.has(path))
          points.push({ checkpoint: 'write', value: snapshot() })
        return result
      }
      syncBuiltinESMExports()
      if (plan.explain) artifacts.coverage({ token: plan.token })
      points.push({ checkpoint: 'candidate', value: snapshot() })
      if (plan.complete)
        artifacts.complete(`result ${plan.token}`, `summary ${plan.token}`)
      points.push({ checkpoint: 'finish', value: snapshot() })
    } catch (error) {
      points.push({
        checkpoint: 'error',
        value: { error: error.name, message: error.message },
      })
    } finally {
      fs.writeFileSync = write
      syncBuiltinESMExports()
      rmSync(dir, { recursive: true, force: true })
    }
    for (const point of points) observe(point.checkpoint, point.value)
  },
  reached: (p) => [
    p.complete ? 'completed' : 'interrupted',
    p.explain ? 'coverage on' : 'coverage off',
    p.previous ? 'reused' : 'fresh',
  ],
  check(_, trace, expected) {
    for (const row of trace) {
      const choices =
        row.checkpoint === 'write' ? expected.write : [expected[row.checkpoint]]
      if (
        !choices.some(
          (choice) =>
            choice !== undefined &&
            !differs(row.checkpoint, 'same invocation', row.value, choice),
        )
      )
        return violation(
          row.checkpoint,
          'Artifacts do not belong to the same completed invocation',
          'same invocation',
          { actual: row.value, expected: choices },
        )
    }
    return (
      differs(
        'finish',
        'same invocation',
        trace.at(-1)?.value,
        expected.finish,
      ) ?? pass
    )
  },
  calibrations: [
    {
      name: 'publish a candidate before completion',
      law: 'same invocation',
      history: { enumerated: 4 },
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === 'candidate'
            ? { ...row, value: { ...row.value, coverage: { token: 'a' } } }
            : row,
        ),
    },
  ],
})

// An unhandled rejection can carry no Error instance at all. The existing
// ending contract still owes an internal-error diagnostic and the original
// thrown value in its log, with or without a known output directory.
const endingValues = ['missing', 'null', 'text'].flatMap((kind) =>
  [false, true].map((out) => ({ kind, out })),
)
const errorValue = (kind) =>
  kind === 'missing' ? undefined : kind === 'null' ? null : 'plain failure'
oracleProperty({
  id: 'oracle-gaps.coverage-ending-values',
  owns: ['oracle-gaps/ending.mjs#endRun'],
  law: {
    statement:
      'For every non-refusal ending, the CLI exits 3, reports an internal error and keeps the original thrown value in its error log, using its known output directory or the temporary fallback.',
    authority:
      'ending.mjs documented internal-error contract (maintainer decision, 2026-11-10); the existing report-shaped ending law in gap-report-static-oracle.property.test.mjs.',
    limits:
      'Undefined, null and string thrown values, a writable known output or temporary fallback, and a successful controlled claim. CLI probes supply the receiving ownership path.',
  },
  histories: {
    enumerated: endingValues,
    states: ['known output', 'temporary output'],
  },
  model: ({ kind, out }) => ({
    exit: 3,
    log: String(errorValue(kind)) + '\n',
    coverage: !out,
    status: out ? 'internal-error' : null,
    diagnostic: true,
  }),
  driver({ kind, out }, observe) {
    const dir = mkdtempSync(join(tmpdir(), 'oracle-ending-value-'))
    const fallback = join(tmpdir(), `oracle-gaps-error-${process.pid}.log`)
    const earlier = existsSync(fallback) ? readFileSync(fallback) : undefined
    try {
      writeFileSync(join(dir, 'coverage.json'), 'old evidence')
      const result = endRun(errorValue(kind), out ? dir : undefined, () => {})
      observe('ending', {
        exit: result.exitCode,
        log: readFileSync(out ? join(dir, 'error.log') : fallback, 'utf8'),
        coverage: existsSync(join(dir, 'coverage.json')),
        status: existsSync(join(dir, 'results.json'))
          ? JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8')).status
          : null,
        diagnostic: result.stderr.includes('a bug in oracle-gaps'),
      })
    } catch (error) {
      observe('ending', { error: error.name, message: error.message })
    } finally {
      rmSync(dir, { recursive: true, force: true })
      if (earlier === undefined) rmSync(fallback, { force: true })
      else writeFileSync(fallback, earlier)
    }
  },
  reached: (p) => [p.out ? 'known output' : 'temporary output'],
  check: (_, trace, expected) =>
    differs('ending', 'internal-error artifacts', trace[0]?.value, expected) ??
    pass,
  calibrations: [
    {
      name: 'undefined rejection is an author refusal',
      law: 'internal-error artifacts',
      history: { enumerated: 0 },
      corrupt: ([row]) => [{ ...row, value: { ...row.value, exit: 2 } }],
    },
  ],
})

// Presence of either a local claim or a supervising parent's claim already
// supplies ownership. Empty identifiers still count as supplied values;
// truthiness is not the ownership protocol.
oracleProperty({
  id: 'oracle-gaps.ending-claim-selection',
  owns: ['oracle-gaps/ending.mjs#claimForEnding'],
  law: {
    statement:
      'For every ending writer, an output claim is acquired only when neither the process nor its supervisor already owns it; the selected claim callback is preserved.',
    authority:
      'index.mjs existing output claim and supervised-child protocol; ending.mjs reportless and replacement contract.',
    limits:
      'Both ownership axes with supplied string or empty-string identities. The real CLI refusal and cancellation probes judge delivery.',
  },
  histories: {
    enumerated: [false, true].flatMap((owned) =>
      [false, true].flatMap((supervised) =>
        [false, true].map((empty) => ({ owned, supervised, empty })),
      ),
    ),
  },
  model: ({ owned, supervised }) => (owned || supervised ? 'none' : 'claim'),
  driver({ owned, supervised, empty }, observe) {
    const claim = () => {}
    const selected = claimForEnding(
      owned ? (empty ? '' : 'out/run.pid') : undefined,
      supervised ? (empty ? '' : '71') : undefined,
      claim,
    )
    observe(
      'claim',
      selected === undefined
        ? 'none'
        : selected === claim
          ? 'claim'
          : 'wrong callback',
    )
  },
  check: (_, trace, expected) =>
    differs('claim', 'claim ownership', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'claim an already owned output',
      law: 'claim ownership',
      history: { enumerated: 2 },
      corrupt: () => [{ checkpoint: 'claim', value: 'claim' }],
    },
  ],
})
