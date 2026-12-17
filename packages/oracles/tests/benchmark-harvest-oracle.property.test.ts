/**
 * Literate Oracle for `src/benchmark-harvest.ts` (L-B1..L-B4).
 *
 * ```ts
 * harvestBenchmarks(scripts, files, options) // → { workloads, metrics, modes, scannedFiles }
 * reconcileBenchmarkCoverage(discoveredIds, claim) // → { ok, swept, deferred, silentlyDropped, invalidDeferred }
 * ```
 *
 * Authority:
 *  - Maintainer-approved Design Grammar laws L-B1..L-B4 (`loss-audit` closure).
 *  - Existing benchmarks encode what repository maintainers already care about;
 *    harvesting them deterministically at Round 0 ($0.00) and enforcing a
 *    fail-closed coverage ledger prevents silent omission of workloads,
 *    metrics, or runtime modes.
 *
 * Limits:
 *  - Pure in-memory text/JSON/script harvesting; filesystem traversal and
 *    executing existing benchmarks belong to the thin CLI shell.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property'
import {
  harvestBenchmarks,
  reconcileBenchmarkCoverage,
} from '../src/benchmark-harvest'
import type { Observation } from '../src/oracle-property'
import type {
  BenchmarkBacking,
  BenchmarkMetricFamily,
  BenchmarkRuntimeMode,
  BenchmarkSourceFile,
} from '../src/benchmark-harvest'

const BACKING_RANK: Record<BenchmarkBacking, number> = {
  code: 0,
  'npm-script': 1,
  'result-json': 2,
  'doc-table': 3,
}

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  const obs = trace.find((entry) => entry.checkpoint === `result`)
  return obs?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

interface HarvestSpec {
  readonly withScript: boolean
  readonly withCode: boolean
  readonly withResultJson: boolean
  readonly withDocTable: boolean
  readonly withExcluded: boolean
  readonly withDuplicateAcrossBackings: boolean
  readonly withAllMetrics: boolean
  readonly withAllModes: boolean
  readonly maxWorkloads: number
  readonly reverseOrder: boolean
  readonly withDecoys: boolean
  readonly excludeSpelling: ExcludeSpelling
}

/**
 * How the caller spells the excluded directory. A path names whole segments,
 * so `oracles`, `oracles/`, and `./oracles/` all exclude `oracles/…` and none
 * of them excludes the sibling `oracles-public/…`.
 */
type ExcludeSpelling = `plain` | `dot-slash` | `no-slash`

const EXCLUDE_SPELLINGS: Record<ExcludeSpelling, string> = {
  plain: `oracles/`,
  'dot-slash': `./oracles/`,
  'no-slash': `oracles`,
}

function buildSyntheticCase(spec: HarvestSpec) {
  const scripts: Record<string, string> = {
    build: `tsc`,
    lint: `eslint .`,
  }
  const files: Array<BenchmarkSourceFile> = []
  const expectedBackingById: Record<string, BenchmarkBacking> = {}
  const expectedMetrics = new Set<BenchmarkMetricFamily>()
  const expectedModes = new Set<BenchmarkRuntimeMode>()

  const record = (id: string, backing: BenchmarkBacking) => {
    const prev = expectedBackingById[id]
    if (!prev || BACKING_RANK[backing] < BACKING_RANK[prev]) {
      expectedBackingById[id] = backing
    }
  }

  if (spec.withScript) {
    scripts[`bench:browser`] = `node scripts/browser-bench.mjs`
    scripts[`size:check`] = `node scripts/size-check.mjs`
    record(`script:bench:browser`, `npm-script`)
    record(`script:size:check`, `npm-script`)
    expectedMetrics.add(`bundle-size`)
  }

  if (spec.withCode) {
    const lines = [
      `export function __benchHydrate() { return 1 }`,
      `window.__benchSelect = () => 1`,
      `bench('sparse-setters', () => {})`,
      `test('reducer-suspense-retries', () => {})`,
      `const scenarios = [{ id: 'controlled-selects' }, { name: 'null-siblings' }]`,
    ]
    if (spec.withAllMetrics) {
      lines.push(
        `// performance.now() p95 allocBytes usedJSHeapSize extraDomNodes gzip buildTimeMs first-meaningful-paint Profiler.start`,
      )
      for (const m of [
        `wall-ms`,
        `tail-percentile`,
        `alloc-bytes`,
        `retained-heap`,
        `dom-nodes`,
        `bundle-size`,
        `build-time`,
        `fmp`,
        `cpu-profile`,
      ] as const) {
        expectedMetrics.add(m)
      }
    }
    if (spec.withAllModes) {
      lines.push(
        `// NODE_ENV=development react-devtools-inline jsx: 'automatic' renderToString renderToReadableStream hydrateRoot --headless=false freshBrowser page.click() cpuRate`,
      )
      // react-devtools, jsx: 'automatic', renderToString,
      // renderToReadableStream and hydrateRoot are React APIs, not modes.
      for (const m of [
        `node-env-dev`,
        `headful`,
        `cold-browser`,
        `trusted-input`,
        `cpu-throttle`,
      ] as const) {
        expectedModes.add(m)
      }
    }
    files.push({
      path: `scripts/perf-research.mjs`,
      kind: `code`,
      text: lines.join(`\n`),
    })
    files.push({
      path: `scripts/bench/benchmarks/hacker-news/benchmark.js`,
      kind: `code`,
      text: `window.render = () => {}`,
    })
    for (const id of [
      `__benchHydrate`,
      `__benchSelect`,
      `sparse-setters`,
      `reducer-suspense-retries`,
      `controlled-selects`,
      `null-siblings`,
      `hacker-news`,
    ]) {
      record(id, `code`)
    }
  }

  if (spec.withResultJson) {
    const payload = {
      meta: `ignored-non-object`,
      throughput: {
        'mixed-depth-setters': { medianMs: 1.2 },
        'deep-tree-props': { medianMs: 2.3 },
      },
      interactions: {
        'click-2400': { p95: 1.6 },
      },
      workloads: [`array-ignored`],
    }
    files.push({
      path: `benchmarks/results/parity.json`,
      kind: `result-json`,
      text: JSON.stringify(payload),
    })
    for (const id of [`mixed-depth-setters`, `deep-tree-props`, `click-2400`]) {
      record(id, `result-json`)
    }
    expectedMetrics.add(`wall-ms`)
    expectedMetrics.add(`tail-percentile`)
  }

  if (spec.withDocTable) {
    files.push({
      path: `docs/performance.md`,
      kind: `doc`,
      text: [
        `| Workload | React | Redact | Delta |`,
        `| --- | ---: | ---: | ---: |`,
        `| Context through memo | 1.2 ms | 0.85 ms | -29.1% |`,
        `| Passive effects | 2.1 ms | 2.67 ms | +27.0% |`,
      ].join(`\n`),
    })
    record(`Context through memo`, `doc-table`)
    record(`Passive effects`, `doc-table`)
    expectedMetrics.add(`wall-ms`)
  }

  if (spec.withDuplicateAcrossBackings) {
    files.push({
      path: `z-docs/dup.md`,
      kind: `doc`,
      text: [
        `| Workload | Delta |`,
        `| --- | --- |`,
        `| sparse-setters | -71.9% |`,
      ].join(`\n`),
    })
    record(`sparse-setters`, `doc-table`)
    files.push({
      path: `scripts/dup-code.mjs`,
      kind: `code`,
      text: `bench('sparse-setters', () => {})`,
    })
    files.push({
      path: `scripts/z-dup-code.mjs`,
      kind: `code`,
      text: `bench('sparse-setters', () => {})`,
    })
    record(`sparse-setters`, `code`)
  }

  if (spec.withExcluded) {
    files.push({
      path: `oracles/secret-bench.mjs`,
      kind: `code`,
      text: `bench('leaked-oracle-bench', () => {}) // first-meaningful-paint`,
    })
  }

  // Negative controls (L-B1 "without hallucination"): script names that only
  // contain `size`/`perf` inside another word, a `_`-prefixed helper
  // directory under `benchmarks/`, interpolated template literals, and names
  // inside build-tool config files are not benchmarks. A camelCase script
  // (`sizeCheck`) and a sibling directory of the excluded one stay harvested.
  if (spec.withDecoys) {
    scripts[`resize:images`] = `node scripts/resize.mjs`
    scripts[`perfect-scrollbar:build`] = `rollup -c`
    scripts[`sizeCheck`] = `node scripts/size.mjs`
    record(`script:sizeCheck`, `npm-script`)
    files.push({
      path: `scripts/bench/benchmarks/_shared/util.js`,
      kind: `code`,
      text: `export const noop = () => {}`,
    })
    files.push({
      path: `oracles-public/keep-bench.mjs`,
      kind: `code`,
      text: `bench('kept-sibling-bench', () => {})`,
    })
    record(`kept-sibling-bench`, `code`)
    // A template literal with an interpolation is computed at run time, so its
    // text names no workload; the same literal without `\${` does.
    files.push({
      path: `scripts/perf-templates.mjs`,
      kind: `code`,
      text: [
        'for (const i of [1, 2]) bench(`item-${i}`, () => {})',
        'const cfg = { name: `${prefix}: run`, id: `case-${n}` }',
        'bench(`plain-backtick`, () => {})',
      ].join(`\n`),
    })
    record(`plain-backtick`, `code`)
    // Build-tool configuration names plugins and entries, not workloads.
    files.push({
      path: `perf-testing/rolldown.config.js`,
      kind: `code`,
      text: `export default { input: { id: 'entry' }, plugins: [{ name: "separate-instance" }] }`,
    })
    // Recall-first: a code file directly inside a perf directory is one
    // workload, named by its file stem (`__performance_tests__/add-data.mjs`).
    files.push({
      path: `__performance_tests__/add-data.mjs`,
      kind: `code`,
      text: `console.log(measure(() => produce(state, addData)))`,
    })
    record(`add-data`, `code`)
    files.push({
      path: `perf-testing/immutability-benchmarks.mjs`,
      kind: `code`,
      text: `run()`,
    })
    record(`immutability-benchmarks`, `code`)
  }

  const orderedFiles = spec.reverseOrder ? [...files].reverse() : files
  const sortedIds = Object.keys(expectedBackingById).sort((a, b) => {
    const d =
      BACKING_RANK[expectedBackingById[a]!] -
      BACKING_RANK[expectedBackingById[b]!]
    return d !== 0 ? d : a.localeCompare(b)
  })
  const expectedWorkloads = sortedIds.slice(0, spec.maxWorkloads)

  return {
    scripts,
    files: orderedFiles,
    excludePaths: [EXCLUDE_SPELLINGS[spec.excludeSpelling]],
    maxWorkloads: spec.maxWorkloads,
    expectedWorkloads,
    expectedBackingById,
    expectedMetrics: [...expectedMetrics].sort(),
    expectedModes: [...expectedModes].sort(),
  }
}

const harvestSpecArb = fc.record({
  withScript: fc.boolean(),
  withCode: fc.boolean(),
  withResultJson: fc.boolean(),
  withDocTable: fc.boolean(),
  withExcluded: fc.boolean(),
  withDuplicateAcrossBackings: fc.boolean(),
  withAllMetrics: fc.boolean(),
  withAllModes: fc.boolean(),
  maxWorkloads: fc.constantFrom(2, 5, 25),
  reverseOrder: fc.boolean(),
  withDecoys: fc.boolean(),
  excludeSpelling: fc.constantFrom<ExcludeSpelling>(
    `plain`,
    `dot-slash`,
    `no-slash`,
  ),
})

const ALL_ON_SPEC: HarvestSpec = {
  withScript: true,
  withCode: true,
  withResultJson: true,
  withDocTable: true,
  withExcluded: true,
  withDuplicateAcrossBackings: true,
  withAllMetrics: true,
  withAllModes: true,
  maxWorkloads: 25,
  reverseOrder: false,
  withDecoys: true,
  excludeSpelling: `plain`,
}

oracleProperty({
  id: `benchmark-harvest.discovery-and-dimensions`,
  owns: [`src/benchmark-harvest.ts`],
  law: {
    statement: `For every repo benchmark corpus, harvestBenchmarks extracts workloads from npm scripts, code (one per code file directly inside a perf directory, plus literal bench/test/it titles and id/name values), result JSONs, and markdown tables with strongest-backing dedup, excludes excludePaths and build-tool config files, classifies metrics and runtime modes without hallucination, honors maxWorkloads, and stays permutation-invariant.`,
    authority: `Kyle Mathews, 2026-12-16T22:17Z ("extracting out every dimension of benchmarks is hugely important as that's what the maintainers clearly care about already") and 22:18Z approval ("approve") of laws L-B1 (source-backed discovery), L-B2 (dimension classification without hallucination) and L-B3 (order invariance, strongest-backing dedup, maxWorkloads); harvesting is recall-first (detect every candidate, tune on later libraries) and drops obvious tool noise, per Kyle Mathews 2026-12-17`,
    limits: `Static text/JSON extraction only; does not execute benchmarks.`,
  },
  histories: {
    arbitrary: harvestSpecArb,
    runs: 50,
    fixedSeeds: [20261216],
    states: [
      `empty-no-signals`,
      `all-backings-and-dimensions`,
      `excluded-filtered`,
      `budget-capped`,
      `dedup-strongest-backing`,
      `decoys-rejected`,
      `exclude-spelling-variant`,
    ],
    constructed: [
      {
        name: `empty-no-signals`,
        enters: [`empty-no-signals`],
        build: (base: HarvestSpec): HarvestSpec => ({
          withScript: false,
          withCode: false,
          withResultJson: false,
          withDocTable: false,
          withExcluded: base.withExcluded,
          withDuplicateAcrossBackings: false,
          withAllMetrics: false,
          withAllModes: false,
          maxWorkloads: base.maxWorkloads,
          reverseOrder: base.reverseOrder,
          withDecoys: false,
          excludeSpelling: base.excludeSpelling,
        }),
      },
      {
        name: `all-backings-and-dimensions`,
        enters: [`all-backings-and-dimensions`],
        build: (base: HarvestSpec): HarvestSpec => ({
          ...ALL_ON_SPEC,
          reverseOrder: base.reverseOrder,
        }),
      },
      {
        name: `excluded-filtered`,
        enters: [`excluded-filtered`],
        build: (base: HarvestSpec): HarvestSpec => ({
          ...base,
          withExcluded: true,
        }),
      },
      {
        name: `budget-capped`,
        enters: [`budget-capped`],
        build: (base: HarvestSpec): HarvestSpec => ({
          ...ALL_ON_SPEC,
          maxWorkloads: 2,
          reverseOrder: base.reverseOrder,
        }),
      },
      {
        name: `dedup-strongest-backing`,
        enters: [`dedup-strongest-backing`],
        build: (base: HarvestSpec): HarvestSpec => ({
          ...base,
          withDuplicateAcrossBackings: true,
          maxWorkloads: 25,
        }),
      },
      {
        name: `decoys-rejected`,
        enters: [`decoys-rejected`],
        build: (base: HarvestSpec): HarvestSpec => ({
          ...base,
          withDecoys: true,
          maxWorkloads: 25,
        }),
      },
      {
        name: `exclude-spelling-variant`,
        enters: [`exclude-spelling-variant`, `excluded-filtered`],
        build: (base: HarvestSpec): HarvestSpec => ({
          ...base,
          withExcluded: true,
          withDecoys: true,
          maxWorkloads: 25,
          excludeSpelling:
            base.excludeSpelling === `plain`
              ? `dot-slash`
              : base.excludeSpelling,
        }),
      },
    ],
  },
  reached: (s) => {
    const st: Array<string> = []
    if (
      !s.withScript &&
      !s.withCode &&
      !s.withResultJson &&
      !s.withDocTable &&
      !s.withDuplicateAcrossBackings
    ) {
      st.push(`empty-no-signals`)
    }
    if (
      s.withScript &&
      s.withCode &&
      s.withResultJson &&
      s.withDocTable &&
      s.withAllMetrics &&
      s.withAllModes
    ) {
      st.push(`all-backings-and-dimensions`)
    }
    if (s.withExcluded) st.push(`excluded-filtered`)
    if (s.maxWorkloads <= 2 && s.withCode && s.withResultJson) {
      st.push(`budget-capped`)
    }
    if (s.withDuplicateAcrossBackings) st.push(`dedup-strongest-backing`)
    if (s.withDecoys && s.maxWorkloads === 25) st.push(`decoys-rejected`)
    if (s.withExcluded && s.withDecoys && s.excludeSpelling !== `plain`) {
      st.push(`exclude-spelling-variant`)
    }
    return st
  },
  model: (spec) => {
    const c = buildSyntheticCase(spec)
    return {
      crashed: false,
      workloads: c.expectedWorkloads,
      backings: c.expectedWorkloads.map((id) => c.expectedBackingById[id]),
      metrics: c.expectedMetrics,
      modes: c.expectedModes,
      excludedClean: true,
      permutationInvariant: true,
      provenancePresent: true,
    }
  },
  driver: (spec, observe) => {
    const c = buildSyntheticCase(spec)
    try {
      const fwd = harvestBenchmarks(c.scripts, c.files, {
        excludePaths: c.excludePaths,
        maxWorkloads: c.maxWorkloads,
      })
      const rev = harvestBenchmarks(c.scripts, [...c.files].reverse(), {
        excludePaths: c.excludePaths,
        maxWorkloads: c.maxWorkloads,
      })
      observe(`result`, {
        crashed: false,
        workloads: fwd.workloads.map((w) => w.id),
        backings: fwd.workloads.map((w) => w.backing),
        metrics: [...fwd.metrics],
        modes: [...fwd.modes],
        excludedClean:
          fwd.workloads.every((w) => !w.sourcePath.startsWith(`oracles/`)) &&
          fwd.scannedFiles.every((p) => !p.startsWith(`oracles/`)),
        permutationInvariant:
          JSON.stringify(fwd.workloads) === JSON.stringify(rev.workloads) &&
          JSON.stringify(fwd.metrics) === JSON.stringify(rev.metrics) &&
          JSON.stringify(fwd.modes) === JSON.stringify(rev.modes) &&
          JSON.stringify(fwd.scannedFiles) === JSON.stringify(rev.scannedFiles),
        provenancePresent:
          fwd.workloads.every(
            (w) =>
              w.location.includes(`:`) &&
              !w.location.endsWith(`:0`) &&
              !w.location.includes(`:-`) &&
              w.sourcePath.length > 0,
          ) &&
          fwd.workloads.every((w) => w.sourcePath !== `scripts/z-dup-code.mjs`),
      })
    } catch {
      observe(`result`, { crashed: true })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `benchmark-harvest`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `drops-code-workloads`,
      history: { constructed: `all-backings-and-dimensions` },
      law: `benchmark-harvest`,
      corrupt: () =>
        replaceResult({
          workloads: [],
          backings: [],
          metrics: [],
          modes: [],
          excludedClean: true,
          permutationInvariant: true,
          provenancePresent: true,
        }),
    },
  ],
})

type EdgeKind =
  | `invalid-json`
  | `default-options`
  | `markdown-separators`
  | `windows-exclude`
  | `json-non-object`
  | `invalid-budget`
  | `empty-exclude`

const edgeKindArb = fc.constantFrom<EdgeKind>(
  `invalid-json`,
  `default-options`,
  `markdown-separators`,
  `windows-exclude`,
  `json-non-object`,
  `invalid-budget`,
  `empty-exclude`,
)

oracleProperty({
  id: `benchmark-harvest.edge-parsing`,
  owns: [`src/benchmark-harvest.ts`],
  law: {
    statement: `For malformed JSON, default options, markdown separator/header/empty rows, Windows path separators in excludePaths, and non-object JSON arrays, harvestBenchmarks stays safe, deterministic, and accurate; a maxWorkloads that is not a non-negative integer (or +Infinity) is a caller error and throws RangeError, while 0 yields no workloads; an excludePaths entry that names no directory (empty, ./, /) throws RangeError.`,
    authority: `Laws L-B1/L-B3 approved by Kyle Mathews 2026-12-16T22:18Z ("approve"); RangeError on invalid maxWorkloads and excludePaths per decision 2026-12-17T14:59Z ("sounds like a specific error type is needed yes")`,
    limits: `Covers bounded edge shapes.`,
  },
  histories: {
    arbitrary: edgeKindArb,
    runs: 25,
    fixedSeeds: [20261216],
    states: [
      `invalid-json`,
      `default-options`,
      `markdown-separators`,
      `windows-exclude`,
      `json-non-object`,
      `invalid-budget`,
      `empty-exclude`,
    ],
    constructed: (
      [
        `invalid-json`,
        `default-options`,
        `markdown-separators`,
        `windows-exclude`,
        `json-non-object`,
        `invalid-budget`,
        `empty-exclude`,
      ] as const
    ).map((k) => ({
      name: k,
      enters: [k],
      build: (): EdgeKind => k,
    })),
  },
  reached: (k) => [k],
  model: () => ({ crashed: false, ok: true }),
  driver: (kind, observe) => {
    try {
      if (kind === `invalid-json`) {
        const r = harvestBenchmarks({}, [
          {
            path: `benchmarks/results/bad.json`,
            kind: `result-json`,
            text: `{bad p95`,
          },
        ])
        observe(`result`, {
          crashed: false,
          ok: r.workloads.length === 0 && r.metrics.length === 0,
        })
        return
      }
      if (kind === `default-options`) {
        const r = harvestBenchmarks({ 'perf:run': `node perf.mjs` }, [
          {
            path: `benchmarks/a/index.js`,
            kind: `code`,
            text: `export const x = 1`,
          },
        ])
        observe(`result`, {
          crashed: false,
          ok:
            r.workloads.map((w) => w.id).join(`,`) === `a,script:perf:run` &&
            r.scannedFiles.join(`,`) === `benchmarks/a/index.js`,
        })
        return
      }
      if (kind === `markdown-separators`) {
        const r = harvestBenchmarks({}, [
          {
            path: `docs/perf.md`,
            kind: `doc`,
            text: [
              `# Title`,
              `| Benchmark | Time |`,
              `| :--- | ---: |`,
              `|   | 0ms |`,
              `| **Row Alpha** | 1.5 ms |`,
              `Plain paragraph`,
            ].join(`\n`),
          },
        ])
        observe(`result`, {
          crashed: false,
          ok:
            r.workloads.length === 1 &&
            r.workloads[0]!.id === `Row Alpha` &&
            r.workloads[0]!.location === `docs/perf.md:5`,
        })
        return
      }
      if (kind === `windows-exclude`) {
        const r = harvestBenchmarks(
          {},
          [
            {
              path: `oracles\\hidden.mjs`,
              kind: `code`,
              text: `bench('hidden', () => {})`,
            },
          ],
          { excludePaths: [`oracles/`] },
        )
        observe(`result`, { crashed: false, ok: r.workloads.length === 0 })
        return
      }
      if (kind === `empty-exclude`) {
        // An exclude that names no directory (``, `./`, `/`) is ambiguous
        // (nothing, or the whole repository) and is a caller error; the error
        // quotes the entry so the caller can find it.
        const rejects = [``, `./`, `/`].every((dir) => {
          try {
            harvestBenchmarks({}, [], { excludePaths: [`oracles/`, dir] })
            return false
          } catch (error) {
            return (
              error instanceof RangeError &&
              error.message.includes(JSON.stringify(dir))
            )
          }
        })
        observe(`result`, { crashed: false, ok: rejects })
        return
      }
      if (kind === `invalid-budget`) {
        const scripts = { 'bench:a': `x`, 'bench:b': `y` }
        const rejects = [-1, 1.5, Number.NaN, Number.NEGATIVE_INFINITY].every(
          (maxWorkloads) => {
            try {
              harvestBenchmarks(scripts, [], { maxWorkloads })
              return false
            } catch (error) {
              return error instanceof RangeError
            }
          },
        )
        const zero = harvestBenchmarks(scripts, [], { maxWorkloads: 0 })
        const unbounded = harvestBenchmarks(scripts, [], {
          maxWorkloads: Number.POSITIVE_INFINITY,
        })
        observe(`result`, {
          crashed: false,
          ok:
            rejects &&
            zero.workloads.length === 0 &&
            unbounded.workloads.length === 2,
        })
        return
      }
      const r = harvestBenchmarks({}, [
        {
          path: `benchmarks/results/arr.json`,
          kind: `result-json`,
          text: `["first-meaningful-paint"]`,
        },
        {
          path: `benchmarks/results/null.json`,
          kind: `result-json`,
          text: `null`,
        },
        {
          path: `benchmarks/results/str.json`,
          kind: `result-json`,
          text: `"p95"`,
        },
        {
          path: `benchmarks/results/null-sec.json`,
          kind: `result-json`,
          text: `{"throughput": null, "interactions": "bad", "note": "p95"}`,
        },
      ])
      observe(`result`, {
        crashed: false,
        ok: r.workloads.length === 0 && r.metrics.length === 0,
      })
    } catch {
      observe(`result`, { crashed: true, ok: false })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `benchmark-harvest-edges`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `edge-broken`,
      history: { constructed: `invalid-json` },
      law: `benchmark-harvest-edges`,
      corrupt: () => replaceResult({ ok: false }),
    },
  ],
})

interface LedgerCase {
  readonly discovered: ReadonlyArray<string>
  readonly sweptMask: number
  readonly deferredMask: number
  readonly blankReason: boolean
}

const ledgerCaseArb: fc.Arbitrary<LedgerCase> = fc.record({
  discovered: fc.uniqueArray(fc.constantFrom(`a`, `b`, `c`, `d`, `e`), {
    minLength: 1,
    maxLength: 5,
  }),
  sweptMask: fc.integer({ min: 0, max: 31 }),
  deferredMask: fc.integer({ min: 0, max: 31 }),
  blankReason: fc.boolean(),
})

oracleProperty({
  id: `benchmark-harvest.coverage-ledger`,
  owns: [`src/benchmark-harvest.ts`],
  law: {
    statement: `For every discovered ID set and coverage claim, reconcileBenchmarkCoverage partitions every ID into swept, deferred (with non-empty reason), invalidDeferred, or silentlyDropped; ok is true iff silentlyDropped and invalidDeferred are both empty.`,
    authority: `Law L-B4 (fail-closed coverage ledger: every discovered item swept, deferred with a non-empty reason, or silently dropped; ok iff nothing silently dropped) approved by Kyle Mathews 2026-12-16T22:18Z ("approve"); unknown coverage IDs are removed, not failed, per Kyle Mathews 2026-12-17T14:59Z ("can we just remove them?")`,
    limits: `Pure ID matching; semantic quality of deferral reasons is reviewed by humans.`,
  },
  histories: {
    arbitrary: ledgerCaseArb,
    runs: 50,
    fixedSeeds: [20261216],
    states: [
      `all-covered`,
      `has-silent-drop`,
      `blank-defer-reason`,
      `swept-wins-over-deferred`,
    ],
    constructed: [
      {
        name: `all-covered`,
        enters: [`all-covered`],
        build: (base: LedgerCase): LedgerCase => ({
          ...base,
          sweptMask: 31,
          deferredMask: 0,
          blankReason: false,
        }),
      },
      {
        name: `has-silent-drop`,
        enters: [`has-silent-drop`],
        build: (base: LedgerCase): LedgerCase => ({
          ...base,
          sweptMask: 0,
          deferredMask: 0,
          blankReason: false,
        }),
      },
      {
        name: `blank-defer-reason`,
        enters: [`blank-defer-reason`],
        build: (base: LedgerCase): LedgerCase => ({
          ...base,
          sweptMask: 0,
          deferredMask: 31,
          blankReason: true,
        }),
      },
      {
        name: `swept-wins-over-deferred`,
        enters: [`swept-wins-over-deferred`],
        build: (base: LedgerCase): LedgerCase => ({
          ...base,
          sweptMask: 31,
          deferredMask: 31,
          blankReason: false,
        }),
      },
    ],
  },
  reached: (c) => {
    const st: Array<string> = []
    let dropped = 0
    let invalid = 0
    let both = 0
    for (let i = 0; i < c.discovered.length; i++) {
      const sw = Boolean((c.sweptMask >> i) & 1)
      const df = Boolean((c.deferredMask >> i) & 1)
      if (sw && df) both++
      if (!sw && df && c.blankReason) invalid++
      if (!sw && !df) dropped++
    }
    if (dropped === 0 && invalid === 0) st.push(`all-covered`)
    if (dropped > 0) st.push(`has-silent-drop`)
    if (invalid > 0) st.push(`blank-defer-reason`)
    if (both > 0) st.push(`swept-wins-over-deferred`)
    return st
  },
  model: (c) => {
    const uniq = [...new Set(c.discovered)].sort((a, b) => a.localeCompare(b))
    const sweptSet = new Set<string>()
    const deferredMap = new Map<string, string>()
    for (let i = 0; i < c.discovered.length; i++) {
      const id = c.discovered[i]!
      if ((c.sweptMask >> i) & 1) sweptSet.add(id)
      if ((c.deferredMask >> i) & 1) {
        deferredMap.set(id, c.blankReason ? `   ` : `out of scope`)
      }
    }
    const swept: Array<string> = []
    const deferred: Array<{ id: string; reason: string }> = []
    const silentlyDropped: Array<string> = []
    const invalidDeferred: Array<string> = []
    for (const id of uniq) {
      if (sweptSet.has(id)) {
        swept.push(id)
      } else if (deferredMap.has(id)) {
        const reason = deferredMap.get(id)!.trim()
        if (reason.length === 0) invalidDeferred.push(id)
        else deferred.push({ id, reason })
      } else {
        silentlyDropped.push(id)
      }
    }
    return {
      crashed: false,
      ok: silentlyDropped.length === 0 && invalidDeferred.length === 0,
      swept,
      deferred,
      silentlyDropped,
      invalidDeferred,
    }
  },
  driver: (c, observe) => {
    const swept: Array<string> = []
    const deferred: Array<{ id: string; reason: string }> = []
    for (let i = 0; i < c.discovered.length; i++) {
      const id = c.discovered[i]!
      if ((c.sweptMask >> i) & 1) swept.push(id)
      if ((c.deferredMask >> i) & 1) {
        deferred.push({ id, reason: c.blankReason ? `   ` : `out of scope` })
      }
    }
    const withDup = [...c.discovered, c.discovered[0]!]
    try {
      observe(`result`, {
        crashed: false,
        ...reconcileBenchmarkCoverage(withDup, { swept, deferred }),
      })
    } catch {
      observe(`result`, { crashed: true })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `coverage-ledger`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `always-ok-ledger`,
      history: { constructed: `has-silent-drop` },
      law: `coverage-ledger`,
      corrupt: () =>
        replaceResult({
          ok: true,
          swept: [],
          deferred: [],
          silentlyDropped: [],
          invalidDeferred: [],
        }),
    },
  ],
})
