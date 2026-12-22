/**
 * A report-writing refusal replaces an earlier run's artifacts. Earlier
 * coverage cannot remain beside the new refusal as if it described that run.
 *
 * ```js
 * endRun(refusal, out) // → refusal artifacts, no previous coverage
 * endRun(reportlessRefusal, out) // → leaves the active run's files alone
 * ```
 *
 * For every refusal with a writable output directory, writing its results
 * invalidates earlier coverage there. A reportless refusal owns none of the
 * active run's files. The documented ending contract in ending.mjs and the
 * History coverage reference supply these rules.
 *
 * The finite model reads only whether coverage existed and whether this
 * ending owns a directory. The driver uses real files and endRun, preserving
 * an unrelated file as a boundary neighbor. Calibrations retain stale evidence
 * or delete another run's evidence. Limits are successful local filesystem
 * writes; permission failures retain the existing best-effort ending behavior.
 */
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { differs, oracleProperty, pass } from '../src/index.js'
import { endRun, Refusal } from './ending.mjs'
const cases = [false, true].flatMap((stale) =>
  [false, true].flatMap((out) =>
    [false, true].map((reportless) => ({ stale, out, reportless })),
  ),
)
oracleProperty({
  id: 'oracle-gaps.coverage-artifacts',
  owns: ['oracle-gaps/ending.mjs#write'],
  law: {
    statement:
      'For every refusal that writes its report, the directory contains no earlier coverage artifact; a reportless or directory-free refusal preserves the previous files.',
    authority:
      'ending.mjs documented replacement and reportless-refusal contract; docs/reference/gap-check-and-replay.md, History coverage.',
    limits:
      'Present/absent coverage, known/unknown output and reportless refusals on a writable local filesystem.',
  },
  histories: { enumerated: cases },
  model: ({ stale, out, reportless }) => ({
    coverage: stale && (!out || reportless),
    status: out && !reportless ? 'refused' : null,
    unrelated: 'keep',
    exit: 2,
  }),
  driver({ stale, out, reportless }, observe) {
    const dir = mkdtempSync(join(tmpdir(), 'oracle-coverage-artifact-'))
    try {
      if (stale) writeFileSync(join(dir, 'coverage.json'), 'earlier evidence')
      writeFileSync(join(dir, 'unrelated.txt'), 'keep')
      const error = new Refusal('bad selection', 'choose a valid source')
      error.reportless = reportless
      const result = endRun(error, out ? dir : undefined)
      const results = join(dir, 'results.json')
      observe('artifacts', {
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
      history: { enumerated: 6 },
      corrupt: ([row]) => [{ ...row, value: { ...row.value, coverage: true } }],
    },
    {
      name: 'erase another run coverage',
      law: 'current run',
      history: { enumerated: 7 },
      corrupt: ([row]) => [
        { ...row, value: { ...row.value, coverage: false } },
      ],
    },
  ],
})
