/**
 * This oracle owns the coverage request sent to the analysis worker and
 * the inventory it returns. The receiving witness uses a real warm worker.
 *
 * ```js
 * analysisThread().analyze(coverageRequest) // → body sites and public choices
 * analysisThread().analyze(ordinaryRequest) // → no history inventory
 * analysisRequest(request, id) // → the same source and compiler selection
 * ```
 *
 * For every explicit coverage request, the worker returns the requested
 * source's body and compiler-dependent finite choices. With coverage off it
 * returns neither. All returned analysis fields and ownership coordinates
 * cross the worker boundary unchanged. This is the History coverage reference's first-pass
 * evidence promise. Transport preserves all request fields and defaults.
 *
 * The model reads the requested public name and optional-property policy.
 * The driver gives the worker a dependency-free package and a separate
 * compiler config. A lost config changes the optional field's domain. A
 * second request to the same worker must resolve its own package and flags.
 * Worker termination and out-of-memory recovery have separate contracts.
 */
import { afterAll } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { differs, oracleProperty, pass } from '../src/index.js'
import {
  analysisInventory,
  analysisOptions,
  analysisRequest,
  analysisResult,
  analysisThread,
} from './analysis-thread.mjs'
import { coverageFields } from './coverage-report.mjs'
import { realPathOf } from './paths.mjs'

let worker
afterAll(async () => {
  await worker?.close()
})
const cases = [false, true].flatMap((explainCoverage) =>
  [false, true].flatMap((exact) =>
    ['read', 'open'].map((name) => ({ explainCoverage, exact, name })),
  ),
)

// The request is data. The model's object is the caller's input plus the
// documented defaults; it does not resolve a package or run the compiler.
const requests = [false, true].flatMap((given) =>
  [false, true].map((explain) => ({ given, explain })),
)
oracleProperty({
  id: 'oracle-gaps.coverage-analysis-request',
  owns: ['oracle-gaps/analysis-thread.mjs#analysisRequest'],
  law: {
    statement:
      'For every analysis request, worker delivery preserves source, compiler, coverage and request identity, with coverage disabled and no asked sources when absent.',
    authority:
      'The analysisThread analyze API contract in analysis-thread.mjs; docs/reference/gap-check-and-replay.md, History coverage.',
    limits:
      'Requests with explicit values or omitted optional fields; compilation is judged by the real-worker property.',
  },
  histories: { enumerated: requests },
  model: ({ given, explain }) => ({
    id: 7,
    pkg: 'pkg',
    sources: ['file.ts'],
    testFiles: ['read.test.ts'],
    asked: given ? ['extra.ts'] : [],
    explainCoverage: given ? explain : false,
    tsconfig: given ? 'special.json' : undefined,
  }),
  driver: ({ given, explain }, observe) =>
    observe(
      'request',
      analysisRequest(
        {
          pkg: 'pkg',
          sources: ['file.ts'],
          testFiles: ['read.test.ts'],
          ...(given
            ? {
                asked: ['extra.ts'],
                explainCoverage: explain,
                tsconfig: 'special.json',
              }
            : {}),
        },
        7,
      ),
    ),
  check: (_, trace, expected) =>
    differs('request', 'request identity', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'lose compiler selection',
      law: 'request identity',
      history: { enumerated: 3 },
      corrupt: ([row]) => [
        { ...row, value: { ...row.value, tsconfig: undefined } },
      ],
    },
  ],
})

// Coverage and the daemon hold are independent request selections. Judge
// their actual option construction directly, alongside the real worker below.
oracleProperty({
  id: 'oracle-gaps.coverage-analysis-options',
  owns: ['oracle-gaps/analysis-thread.mjs#analysisOptions'],
  law: {
    statement:
      'For every analysis selection, worker options retain the requested coverage and holdability independently.',
    authority:
      'The analysisThread analyze API contract in analysis-thread.mjs; docs/reference/gap-check-and-replay.md, History coverage.',
    limits:
      'Both Boolean selections; the direct mode and real-worker laws judge their effects.',
  },
  histories: {
    enumerated: [false, true].flatMap((holdable) =>
      [false, true].map((explainCoverage) => ({ holdable, explainCoverage })),
    ),
  },
  model: (selection) => selection,
  driver({ holdable, explainCoverage }, observe) {
    const options = analysisOptions(explainCoverage, holdable)
    observe('options', {
      holdable: options?.holdable === true,
      explainCoverage: options?.explainCoverage === true,
    })
  },
  check: (_, trace, expected) =>
    differs('options', 'analysis selections', trace[0]?.value, expected) ??
    pass,
  calibrations: [
    {
      name: 'coverage always on',
      law: 'analysis selections',
      history: { enumerated: 0 },
      corrupt: ([row]) => [
        { ...row, value: { ...row.value, explainCoverage: true } },
      ],
    },
    {
      name: 'drop holdable selection',
      law: 'analysis selections',
      history: { enumerated: 2 },
      corrupt: ([row]) => [
        { ...row, value: { ...row.value, holdable: false } },
      ],
    },
  ],
})

// The receiving boundary retains analysis data and asks ownership about the
// union of analyzed and explicitly requested sources, in first-seen order.
const deliveries = [false, true].flatMap((inventory) =>
  [0, 1, 2].flatMap((count) =>
    [false, true].map((asked) => ({ inventory, count, asked })),
  ),
)
oracleProperty({
  id: 'oracle-gaps.coverage-analysis-result',
  owns: ['oracle-gaps/analysis-thread.mjs#analysisResult'],
  law: {
    statement:
      'For every analysis result, worker delivery preserves the inventory, sources, instrumentation, coverage sites, mutants and declarations, and snapshots ownership for analyzed and asked sources and all declarations.',
    authority:
      'The analysisThread analyze API contract in analysis-thread.mjs; docs/reference/gap-check-and-replay.md, History coverage.',
    limits:
      'Plain result payloads with zero to two sources, omitted or overlapping asked sources; real transport is judged by coverage-analysis.',
  },
  histories: { enumerated: deliveries },
  model: ({ inventory, count, asked }) => ({
    inventory: inventory ? { entries: [count] } : undefined,
    sources: Array.from({ length: count }, (_, i) => `source-${i}.ts`),
    instrumented: { code: count },
    childInstrumented: { child: count },
    coverageSites: [{ start: count }],
    mutants: [{ number: count }],
    declarations: new Map([['owner', count]]),
    owned: {
      sources: [
        ...Array.from({ length: count }, (_, i) => `source-${i}.ts`),
        ...(asked ? ['extra.ts'] : []),
      ],
      declarations: ['owner'],
    },
  }),
  driver: ({ inventory, count, asked }, observe) => {
    const sources = Array.from({ length: count }, (_, i) => `source-${i}.ts`)
    const analysis = {
      sources,
      instrumented: { code: count },
      childInstrumented: { child: count },
      coverageSites: [{ start: count }],
      mutants: [{ number: count }],
      declarations: new Map([['owner', count]]),
      owned: {
        snapshot: (sources, declarations) => ({ sources, declarations }),
      },
    }
    observe(
      'result',
      analysisResult(
        analysis,
        inventory ? { entries: [count] } : undefined,
        asked ? [...sources, 'extra.ts', 'extra.ts'] : undefined,
      ),
    )
  },
  check: (_, trace, expected) =>
    differs('result', 'result identity', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'drop coverage sites',
      law: 'result identity',
      history: { enumerated: 0 },
      corrupt: ([row]) => [
        { ...row, value: { ...row.value, coverageSites: undefined } },
      ],
    },
    {
      name: 'drop inventory',
      law: 'result identity',
      history: { enumerated: 6 },
      corrupt: ([row]) => [
        { ...row, value: { ...row.value, inventory: undefined } },
      ],
    },
  ],
})

oracleProperty({
  id: 'oracle-gaps.coverage-analysis',
  owns: ['oracle-gaps/analysis-thread.mjs#analysisInventory'],
  law: {
    statement:
      'For every explicit coverage request, analysis returns the selected source bodies and compiler-dependent input choices; ordinary analysis returns no history inventory.',
    authority:
      'docs/reference/gap-check-and-replay.md, History coverage; the coverage-mode law.',
    limits:
      'One real warm worker, dependency-free packages and one optional Boolean own field under both exact optional-property policies.',
  },
  histories: {
    enumerated: cases,
    states: ['coverage off', 'coverage on', 'exact optional'],
  },
  reached: (p) => [
    p.explainCoverage ? 'coverage on' : 'coverage off',
    ...(p.exact ? ['exact optional'] : []),
  ],
  model: ({ explainCoverage, exact, name }) => {
    const expected = explainCoverage
      ? {
          sites: [['file.ts', 0, ['options']]],
          name,
          values: exact
            ? ['false', 'true', 'absent']
            : ['false', 'true', 'undefined', 'absent'],
        }
      : { sites: [], name: null, values: null }
    return { direct: expected, worker: expected }
  },
  async driver(p, observe) {
    const native = mkdtempSync(join(tmpdir(), 'oracle-coverage-analysis-'))
    try {
      const pkg = realPathOf(native)
      writeFileSync(join(pkg, 'package.json'), '{}')
      writeFileSync(
        join(pkg, 'special.json'),
        JSON.stringify({
          compilerOptions: {
            noLib: true,
            strict: true,
            exactOptionalPropertyTypes: p.exact,
          },
        }),
      )
      writeFileSync(
        join(pkg, 'file.ts'),
        `export function ${p.name}(options: {enabled?: boolean}) { return options.enabled }`,
      )
      const owner = join(pkg, 'read.test.ts')
      writeFileSync(owner, "oracleProperty({owns:['file.ts']})")
      worker ??= analysisThread()
      const result = await worker.analyze(
        {
          pkg,
          sources: ['file.ts'],
          testFiles: [owner],
          tsconfig: 'special.json',
          explainCoverage: p.explainCoverage,
        },
        () => {},
      )
      const summarize = (inventory) => {
        const fields = inventory
          ? coverageFields(inventory, result.coverageSites)
          : undefined
        return {
          sites: (result.coverageSites ?? []).map((s) => [
            s.file,
            s.start,
            s.parameters,
          ]),
          name:
            inventory?.entries.flatMap((entry) => entry.operations)[0]?.name ??
            null,
          values: fields?.['file.ts:0']?.[0]?.values ?? null,
        }
      }
      observe('analysis', {
        direct: summarize(
          analysisInventory(pkg, {
            explainCoverage: p.explainCoverage,
            sources: ['file.ts'],
            tsconfig: 'special.json',
          }),
        ),
        worker: summarize(result.inventory),
      })
    } catch (error) {
      observe('analysis', { error: error.name, message: error.message })
    } finally {
      rmSync(native, { recursive: true, force: true })
    }
  },
  check: (_, trace, expected) =>
    differs('analysis', 'worker inventory', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'sites leak with coverage disabled',
      law: 'worker inventory',
      history: { enumerated: 0 },
      corrupt: ([row]) => [
        {
          ...row,
          value: {
            ...row.value,
            worker: {
              ...row.value.worker,
              sites: [['file.ts', 0, ['options']]],
            },
          },
        },
      ],
    },
    {
      name: 'drop worker inventory',
      law: 'worker inventory',
      history: { enumerated: 4 },
      corrupt: () => [{ checkpoint: 'analysis', value: null }],
    },
  ],
})
