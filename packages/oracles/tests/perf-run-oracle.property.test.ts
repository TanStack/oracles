/**
 * End-to-End Literate Oracle for `scripts/perf-run.mjs`.
 *
 * ```ts
 * execFileSync(process.execPath, ['scripts/perf-run.mjs', specPath, '--out', outDir])
 * // → runs real --jitless Pass 0 + --expose-gc Node Phase 1 + Phase 2 & writes perf-report.json
 * ```
 *
 * Authority:
 *  - Maintainer requirement (2026-12-16): `scripts/perf-run.mjs` must never
 *    crash under `--jitless` (no WebAssembly `.ts` stripping in the `--jitless`
 *    worker), must accurately classify planted O(N) vs O(N^2) workloads in
 *    Pass 0, bisect exact stack ceilings, verify A/A null gate & WeakRef
 *    retention, and auto-slice source snippets around Pass 0 hotspots.
 *
 * Limits:
 *  - Exercises the Node + `--jitless` + `--expose-gc` subprocess pipeline on
 *    generated synthetic targets (Headless Chromium requires Playwright in a
 *    target repo).
 */
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import fc from 'fast-check'
import ts from 'typescript-for-tanstack-oracles'
import { differs, oracleProperty, pass } from '../src/oracle-property'
import {
  findDivergences,
  findLowActivity,
  findProbeCalibrationWarnings,
  findSlopeViolations,
  findSuspectUnflushedAsync,
  findWarmupCollapses,
} from '../src/perf-run-findings'
import { diffPairedArms } from '../src/perf-run-pass0'
import { buildAtlasPhase2 } from '../src/perf-run-phase2'
import { buildPerfDigest } from '../src/perf-run-digest'
import { startAnalysis } from '../src/analysis-bridge'
import type { RawArm, RawLadder, RawRelation } from '../src/perf-raw'
import type { Observation } from '../src/oracle-property'

/** Equal as the runner writes them: JSON drops undefined fields. */
const sameJson = (a: unknown, b: unknown): boolean =>
  JSON.stringify(JSON.parse(JSON.stringify(a ?? null))) ===
  JSON.stringify(b ?? null)

/**
 * A source-mapped target: TypeScript source transpiled with a source map, the
 * way a package ships `dist/` beside `src/`. Every function starts at column
 * 0 of the emitted file, and the hot callee `cell` follows an unrelated
 * function, so a location that lands one mapping segment early names the
 * wrong function or no source at all. Pass 0 promises the original
 * `src:line:col` (skills/oracles-performance/SKILL.md, Pass 0).
 */
const MAPPED_SOURCE = [
  `export function unrelated(x: number): number {`,
  `  return x + 1`,
  `}`,
  `function cell(i: number, j: number): number {`,
  `  return (i ^ j) & 1`,
  `}`,
  `export function mappedQuad(n: number): number {`,
  `  let s = 0`,
  `  for (let i = 0; i < n; i++) {`,
  `    for (let j = 0; j < n; j++) s += cell(i, j)`,
  `  }`,
  `  return s`,
  `}`,
].join(`\n`)

/**
 * The unmapped target. `drain` spends its time in a native builtin
 * (Array.prototype.shift) that V8 charges to it as self time; Pass D's hot
 * line for it is the line that calls shift (A-1b).
 */
const TARGET_SOURCE = [
  `export function linearWork(n) {`,
  `  let s = 0`,
  `  for (let i = 0; i < n; i++) s += i`,
  `  return s`,
  `}`,
  `export function subLinearWork(n) {`,
  `  const k = Math.max(2, Math.round(Math.sqrt(n)))`,
  `  let s = 0`,
  `  for (let i = 0; i < k; i++) s += i`,
  `  return s`,
  `}`,
  `export function quadWork(n) {`,
  `  let s = 0`,
  `  for (let i = 0; i < n; i++) {`,
  `    for (let j = 0; j < n; j++) s += (i ^ j)`,
  `  }`,
  `  return s`,
  `}`,
  `export function recurse(d) {`,
  `  if (d <= 0) return 0`,
  `  return 1 + recurse(d - 1)`,
  `}`,
  // Public API the harness never calls (deferred by the main spec) and a
  // value export it can only reference.
  `export function unusedApi() { return 1 }`,
  // Called only at spec import, like a global plugin switch (enableMapSet).
  `export function enableThing() { return true }`,
  // Its bytes are allocated in a named helper: allocation attribution names it.
  `export function makeRows(n) { const rows = []; for (let i = 0; i < n; i++) rows.push({ i, s: 'r' + i }); return rows }`,
  `export function allocHeavy(n) { return makeRows(n).length }`,
  `export const MARKER = Symbol('marker')`,
  `export function drain(n) {`,
  `  const a = []`,
  `  for (let i = 0; i < n; i++) a.push(i)`,
  `  let s = 0`,
  `  while (a.length > 0) s += a.shift()`,
  `  return s`,
  `}`,
].join(`\n`)

/** 1-based line of TARGET_SOURCE on which `text` first appears. */
const targetLine = (text: string): number =>
  TARGET_SOURCE.split(`\n`).findIndex((l) => l.includes(text)) + 1

/** 1-based source line on which `text` starts in MAPPED_SOURCE. */
function mappedLine(text: string): number {
  return MAPPED_SOURCE.split(`\n`).findIndex((l) => l.startsWith(text)) + 1
}

function writeMappedTarget(dir: string): void {
  writeFileSync(join(dir, `target-src.ts`), MAPPED_SOURCE)
  const out = ts.transpileModule(MAPPED_SOURCE, {
    fileName: `target-src.ts`,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      sourceMap: true,
      inlineSources: true,
    },
  })
  mkdirSync(join(dir, `dist`), { recursive: true })
  writeFileSync(
    join(dir, `dist`, `target.mjs`),
    out.outputText.replace(
      /\/\/# sourceMappingURL=.*$/m,
      `//# sourceMappingURL=target.mjs.map`,
    ),
  )
  writeFileSync(join(dir, `dist`, `target.mjs.map`), out.sourceMapText!)
}
const RUNNER = resolve(process.cwd(), `scripts/perf-run.mjs`)

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  const obs = trace.find((entry) => entry.checkpoint === `result`)
  return obs?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

interface SyntheticPerfCase {
  readonly kind: `quadratic-and-linear` | `linear-only`
  readonly baseSize: number
}

const perfCaseArb: fc.Arbitrary<SyntheticPerfCase> = fc.record({
  kind: fc.constantFrom(`quadratic-and-linear`, `linear-only`),
  baseSize: fc.constantFrom(10, 14),
})

oracleProperty({
  id: `perf-run.end-to-end-jitless-and-node`,
  owns: [`scripts/perf-run.mjs`],
  law: {
    statement: `For every synthetic JS target containing planted O(N) or O(N^2) loops and a recursive depth check, running scripts/perf-run.mjs (which validates every run first, running the smallest point of every spec section and the coverage ledger, listing every failing section and exiting non-zero before Pass 0 on any) succeeds cleanly under real --jitless and --expose-gc subprocesses, detects O(N^2) in topSuperLinear (b >= 1.8) iff planted, resolves Pass 0 locations in a source-mapped target to the original source line and column, bisects a finite stack ceiling (and, under the normal JIT, reports the low and high ceilings of repeated bisections), records an error-path escape when a depth check's errorPathRun throws an error its expectError rejects or none at all (and not when the expected error passes through), passes WeakRef retention (control, released and afterUnmount slots; a box without them fails naming them), auto-slices a matching source snippet, profiles each Pass D workload for its whole 40 ms budget (a cold workload: until its budget or 32 chunks of at most 64 fresh contexts) with no harness frame among its top functions, holds at most 64 fresh contexts at once in any process, reports PRIM crash boxes over crash cells only and slow boxes over every slow non-crash cell, times every Node sample for at least 50 µs, records every Node workload raw in phase1-node.json (one warm-up per workload, ended when two consecutive block medians agree within 15% after at least 50 ms or 10,000 calls; each point's arm, its elapsed ms and every call it made, which equals the target's own count, with no warm-up at later sizes) with nothing reduced there, samples each point for at most the spec's sampleBudgetMs but never fewer than 7 rounds (11 at most) for a workload without relations, and at most 30 for a related one, recording the round floor it aimed for (ceil(log2(80 R)) for R relations, the rounds the exact paired test needs to reach Holm significance), reporting a relation whose points stopped below the floor as underpowered, relates every workload id@variant to the id before its last @ and every declared relation (rejecting twinRun and relations with unknown sides at validation), samples related workloads in the same rounds, and reports each ladder and each relation (paired comparison per shared size, Holm p, finding, holds) as the samples module applied to those raw records, computes every derived report section (findings, paired-arm diffs, divergences, warmup collapses, low activity, Phase 2, the digest) as its module applied to the report's own inputs, and runs the measurement checks itself: a cross-instrument divergence report for every Node ladder (its wall slope as input), an allocation slope and a sample head and tail at every ladder point, a cold ladder for a workload with freshCtxPerRun whose timed runs each get their own context, and a low-activity entry for a workload that never runs the target (and none for one that does), all carried into the digest.`,
    authority: `Kyle Mathews, 2026-12-14T23:10Z ("Let's store the raw data so we can do full tests"), 2026-12-18 ("Why are you still doing twins? You do a warmup per size?? Look at how the skill did it"; the prototype's hygiene: gist 8a92ff4b SKILL.md:233-240) and design grammar v2 FP10/O3 (raw per-sample arrays; matched A/B pairs with Mann-Whitney U and bootstrap ratio CIs); Kyle Mathews, 2026-12-16T23:53Z ("Oracle first?") and 2026-12-17T03:47Z ("Yup fix oracle first. Remember only goal is a clean fast excellent run in redact"); runner owns everything an agent would otherwise wire ("agents aren't supposed to have to connect anything", 2026-12-17T14:51Z; "make this as decision-free as possible for agents", 00:31Z); harness hygiene per oracles-performance SKILL.md (each timed Node sample above 50–200 µs; --jitless V8 Precise Coverage Pass 0) and ATLAS.md §2–3 (PRIM boxes, crash cells)`,
    limits: `Node + --jitless + --expose-gc path; Chromium bundling is exercised by browser targets.`,
  },
  histories: {
    arbitrary: perfCaseArb,
    runs: 3,
    fixedSeeds: [20261216],
    states: [`quadratic-and-linear`, `linear-only`],
    constructed: [
      {
        name: `quadratic-and-linear`,
        enters: [`quadratic-and-linear`],
        build: (): SyntheticPerfCase => ({
          kind: `quadratic-and-linear`,
          baseSize: 10,
        }),
      },
      {
        name: `linear-only`,
        enters: [`linear-only`],
        build: (): SyntheticPerfCase => ({
          kind: `linear-only`,
          baseSize: 10,
        }),
      },
    ],
  },
  reached: (c) => [c.kind],
  model: (c) => ({
    crashed: false,
    validateOk: true,
    linearDetected: true,
    quadraticDetected: c.kind === `quadratic-and-linear`,
    stackCeilingFinite: true,
    // Under the normal JIT, failure is not monotone in depth and the ceiling
    // moves between runs (A-7a): the runner bisects repeatedly and reports
    // the range, in the report and the digest.
    jitStackRange: { recRange: true, alwaysFailZero: true, inDigest: true },
    // A depth check whose failed probe breaks the target (React's client
    // renderer) is bisected again with every probe in a fresh process, so
    // its ceiling is the largest depth that succeeds on its own (Redact r2 T2).
    isolatedCeiling: { jitless: 300, jit: [300, 300], isolated: [`wedging`] },
    retentionFreed: true,
    snippetSliced: true,
    ledgerDetectedSilentDrop: true,
    // A run whose coverage ledger is not ok stops at its start validation,
    // naming the dropped modes; a complete run exits 0 (R3-4, validated
    // first per the decision of 2026-12-17).
    mainLedgerOk: true,
    incompleteRunFailed: true,
    // --validate runs the smallest point of every spec section and lists
    // every failure by section before it exits non-zero (A-3a); the
    // metamorphic laws need measured artifacts, so it reports them skipped.
    validateCoversSections: true,
    validateSkipsMetamorphic: true,
    // A depth check that throws at depth 1 is a ceiling of 0, a finding, so
    // validate warns instead of failing (alwaysFail).
    validateWarnsDepthZero: true,
    // Every run validates first (decision 2026-12-17, "always validate at the
    // start of a run"): a spec that fails validation stops before Pass 0.
    validatesFirst: {
      exitedNonZero: true,
      wroteValidation: true,
      ranPass0: false,
    },
    // Public-API coverage is measured at validation, not declared (decision
    // 2026-12-17): the main spec runs or defers every API and passes, a call
    // made when the spec is imported included (Immer r3 T-1); the clean spec
    // runs only linearWork, so the rest are silently dropped.
    apiCoverage: {
      mainOk: true,
      incompleteDrops: [`api:MARKER`, `api:unusedApi`],
      incompleteKeepsLinear: true,
    },
    validateListsEveryFailure: {
      exitedNonZero: true,
      failures: [
        `activeSearch`,
        `depthChecks:deep`,
        `nodeWorkloads:twinned`,
        `relations:ok~nope`,
        `retentionChecks:legacy`,
      ],
    },
    rawSamples: {
      everyArmRaw: true,
      nothingReduced: true,
      warmedOnce: true,
      callsAccounted: true,
      budgetFloor: true,
      relationsRecorded: true,
      relationsInterleaved: true,
      floorRecorded: true,
      budgetBeatsFloor: true,
      summariesWired: true,
      relationFound: true,
    },
    hasGcAndLagTelemetry: true,
    hasWarmupAndClusters: true,
    hasCompactDigest: true,
    onlyPhase2Resumed: true,
    guidedFuzzFoundInteraction: true,
    flaggedUnflushedNoop: true,
    flaggedZeroMutationCounter: true,
    flaggedExpectedMaxSlopeViolation: true,
    verifyRejectsUnactivated: true,
    evaluatedMetamorphicLaws: true,
    caughtErrorPathEscape: true,
    // A depth check's expectError names the error its errorPathRun throws on
    // purpose (decision A-8): that error passing through is not an escape; a
    // replacement (rec's stack overflow) is, and so is the expected error
    // never arriving (the library swallowed it).
    errorPathJudged: {
      expectedPassedThrough: true,
      replacementRecorded: true,
      swallowRecorded: true,
    },
    nodeOnlyAtlasPhase2Built: true,
    passDCpuAttributed: true,
    sub075SlopeViolationCaught: true,
    missingScanRejected: true,
    optBeforePositionalParsed: true,
    depth1FailReportsZero: true,
    noStalePassDCarryover: true,
    linearLogLinearDisjoint: true,
    // Pass 0 locations in a source-mapped target name the original source:
    // every super-linear block of mappedQuad lies in cell or mappedQuad, and
    // cell's own function range starts at its declaration, column 1.
    // Every Pass 0 location, mapped or not, is `path:line:col` with 1-based
    // line and column, the convention of `src/...:line:col`.
    locationsOneBased: true,
    mappedLocations: {
      allInSource: true,
      cellFunctionLoc: `target-src.ts:${mappedLine(`function cell`)}:1`,
    },
    // PRIM boxes (skills/oracles-performance/ATLAS.md §2): the crash box
    // holds crash cells only, and the slow box sees every non-crash cell at
    // least 1.75× slower than its twin, however extreme. In the spec's
    // hypercube the subject crashes on one `bulk` cell (unindexed, batched)
    // and runs 400× slower on the other unindexed `bulk` cell.
    primBoxes: { crashBad: 1, slowTotalBad: 1 },
    // Harness hygiene (SKILL.md): every timed Node sample is at least 50 µs.
    samplesAtLeast50us: true,
    // Pass D resolves profile frames through the same source maps as Pass 0,
    // so the source-mapped workload's hot frames name target-src.ts.
    passDMapped: true,
    // Pass D attributes the target's CPU time: it profiles each flagged
    // workload for its whole 40 ms budget, and every frame outside the
    // target's scripts and native code (the runner, Node's internals, the
    // spec's own closures) takes no place among its top functions.
    passDTargetOnly: { fullBudget: true, noHarnessFrames: true },
    // A function's hottest line locates time inside it, including a builtin
    // V8 charges to its caller (A-1b): drain's is the line calling shift.
    passDHotLine: `target.mjs:${targetLine(`a.shift()`)}:1`,
    // A variant arm named baseline@variant is diffed against its baseline:
    // running linearWork twice adds its loop body once more per element.
    pairedArmDiffed: true,
    // Form C: each derived report section is its pure module (judged by its
    // own tier-1 oracle) applied to the report's own inputs, and the digest
    // file is buildPerfDigest of the report. This law judges the wiring only.
    derivedSectionsWired: {
      suspectUnflushedAsync: true,
      probeCalibrationWarnings: true,
      slopeViolations: true,
      pairedArmDiffs: true,
      divergences: true,
      warmupCollapses: true,
      lowActivity: true,
      atlasPhase2: true,
      digest: true,
    },
    // The runner runs the measurement checks (decision A-4, 2026-12-17):
    // agents do not wire them. `coldOnce` throws if a context is reused.
    // Retention slots are named for their role (decision A-9, 2026-12-17);
    // a box without them fails, naming the check and the slots.
    retentionSlotsNamed: true,
    // One throwing section is recorded; the other sections are kept and the
    // incomplete run writes its report, then exits non-zero (Redact r2 T3).
    // A ladder whose verify() fails at any point is such a section (T6).
    sectionIsolated: {
      exitedNonZero: true,
      ladderKept: true,
      errors: [
        [`nodeWorkloads`, `Error: verify() returned false at n=20`],
        [`pass0Workloads`, `RangeError: pass0 boom`],
        [`runCounters`, `TypeError: counter boom`],
      ],
    },
    // The measure functions a spec's hypercube receives run what they time.
    specMeasuresMeasure: true,
    // Pass 0 records each workload's raw heap profile (under --jitless, so
    // nothing is inlined); analysis names the function that allocated the
    // bytes (makeRows, not allocHeavy or the spec's run).
    allocAttribution: { recorded: true, topAllocator: `makeRows` },
    // Fresh contexts are built in bounded chunks (at most 64 alive at once,
    // in any process), so a large fixture cannot exhaust the heap. Pass D
    // profiles a cold workload chunk by chunk, until its budget or 32 chunks.
    freshContextsBounded: true,
    // Every pass (Pass 0, Node, Pass D, validate) runs the production build
    // (SKILL.md Phase 0: one production bundle across passes).
    productionEverywhere: true,
    measurementChecks: {
      divergencePerLadder: true,
      allocSlopeRecorded: true,
      warmupRecorded: true,
      coldLadder: true,
      lowActivityNoop: true,
      digestCarries: true,
    },
  }),
  driver: async (c, observe) => {
    const dir = mkdtempSync(join(tmpdir(), `perf-run-oracle-`))
    try {
      const targetPath = join(dir, `target.mjs`)
      writeMappedTarget(dir)
      writeFileSync(targetPath, TARGET_SOURCE)
      const s1 = c.baseSize
      const sizes = [s1, s1 * 2, s1 * 4]
      const specPath = join(dir, `spec.mjs`)
      writeFileSync(
        specPath,
        [
          `import { linearWork, subLinearWork, quadWork, recurse, drain, allocHeavy, enableThing, MARKER } from './target.mjs'`,
          `enableThing()`,
          `void MARKER`,
          `import { writeFileSync } from 'node:fs'`,
          // Fresh contexts alive at once, per process (pass 0, node, Pass D).
          `const live = { now: 0, max: 0 }`,
          // The NODE_ENV each process's runs saw (Pass 0, Node, Pass D, validate).
          `const envs = new Set()`,
          `process.on('exit', () => writeFileSync(${JSON.stringify(dir)} + '/live-' + process.pid + '.json', JSON.stringify({ max: live.max, envs: [...envs] })))`,
          // Every call the Node worker makes to the counted workload, per size.
          `const counted = {}`,
          `process.on('exit', () => { if (process.argv.includes('--node-worker')) writeFileSync(${JSON.stringify(dir)} + '/counted.json', JSON.stringify(counted)) })`,
          `const spin = (ms) => { const t = performance.now(); while (performance.now() - t < ms); return ms }`,
          `import { mappedQuad } from './dist/target.mjs'`,
          `export default {`,
          `  name: 'synthetic-target',`,
          `  sampleBudgetMs: 50,`,
          `  relations: [{ id: 'paired-batched', kind: 'batched-vs-separate', a: 'paired', b: 'paired@x4', expect: 'a-faster' }],`,
          `  srcRoot: ${JSON.stringify(dir)},`,
          `  urlFilterSubstr: 'target.mjs',`,
          `  nodeWorkloads: [`,
          `    { id: 'linear', sizes: ${JSON.stringify(sizes)}, expectedMaxSlope: 0.25, verify: (_ctx, n) => n > 0, run: (_ctx, n) => linearWork(n) },`,
          `    { id: 'sublin', sizes: [16, 64, 256, 1024], expectedMaxSlope: 0.2, run: (_ctx, n) => subLinearWork(n) },`,
          // A relation inside the target: paired@x4 does four times the work.
          `    { id: 'paired', sizes: [1000, 2000, 4000], run: (_ctx, n) => linearWork(n) },`,
          `    { id: 'paired@x4', sizes: [1000, 2000, 4000], run: (_ctx, n) => linearWork(4 * n) },`,
          // A variant of a variant relates to the id before its last @.
          `    { id: 'paired@x4@again', sizes: [1000, 2000, 4000], run: (_ctx, n) => linearWork(4 * n) },`,
          `    { id: 'counted', sizes: [100, 200, 400], run: (_ctx, n) => { counted[n] = (counted[n] ?? 0) + 1; return linearWork(n) } },`,
          // 20 ms a run against a 50 ms point budget: sampled at the floor.
          `    { id: 'slowpoint', sizes: [4, 8], run: () => spin(20) },`,
          // A related pair too slow to reach the round floor within the budget.
          `    { id: 'slowpair', sizes: [4, 8], run: () => spin(20) },`,
          `    { id: 'slowpair@more', sizes: [4, 8], run: () => spin(25) },`,
          `    { id: 'unflushedNoop', sizes: [100, 200], run: () => 1 },`,
          `    { id: 'linear@double', sizes: ${JSON.stringify(sizes)}, run: (_ctx, n) => linearWork(n) + linearWork(n) },`,
          `    { id: 'mappedQuad', sizes: ${JSON.stringify(sizes)}, run: (_ctx, n) => mappedQuad(n) },`,
          `    { id: 'allocHeavy', sizes: [1000, 2000, 4000], run: (_ctx, n) => allocHeavy(n) },`,
          // Declared flat, so a slope violation sends it to Pass D.
          `    { id: 'drain', sizes: [100, 200, 400], expectedMaxSlope: 0.25, run: (_ctx, n) => { envs.add(process.env.NODE_ENV ?? 'unset'); return drain(n) } },`,
          `    { id: 'coldOnce', freshCtxPerRun: true, expectedMaxSlope: 0.25, sizes: ${JSON.stringify(sizes)}, setup: () => { live.now++; live.max = Math.max(live.max, live.now); return { used: false } }, cleanup: () => { live.now-- }, run: (ctx, n) => { if (ctx.used) throw new Error('context reused'); ctx.used = true; return linearWork(n) } },`,
          c.kind === `quadratic-and-linear`
            ? `    { id: 'quad', sizes: ${JSON.stringify(sizes)}, run: (_ctx, n) => quadWork(n) },`
            : ``,
          `  ],`,
          `  depthChecks: [{`,
          `    id: 'rec',`,
          `    maxTry: 20000,`,
          `    run: (d) => recurse(d),`,
          `    errorPathRun: (d) => { recurse(d + 50); throw new Error('user boom') },`,
          `    expectError: (e) => e.message === 'user boom',`,
          `  }, {`,
          `    id: 'passesUserError',`,
          `    maxTry: 200,`,
          `    run: (d) => recurse(d),`,
          `    errorPathRun: (d) => { recurse(Math.min(d, 10)); throw new Error('user boom') },`,
          `    expectError: (e) => e.message === 'user boom',`,
          `  }, {`,
          `    id: 'wedging',`,
          `    maxTry: 400,`,
          // Like React's client renderer: after one overflow every later run fails.
          `    run: (d) => { if (globalThis.__wedged) throw new Error('wedged'); if (d > 300) { globalThis.__wedged = true; throw new RangeError('overflow') } return d },`,
          `  }, {`,
          `    id: 'swallows',`,
          `    maxTry: 200,`,
          `    run: (d) => recurse(d),`,
          `    errorPathRun: (d) => { try { recurse(d); throw new Error('user boom') } catch {} },`,
          `    expectError: (e) => e.message === 'user boom',`,
          `  }, {`,
          `    id: 'alwaysFail',`,
          `    maxTry: 10,`,
          `    run: () => { throw new RangeError('boom at d=1') },`,
          `  }],`,
          `  retentionChecks: [{`,
          `    id: 'box',`,
          `    build() {`,
          `      let a = { buf: new Uint8Array(1024) }, b = { buf: new Uint8Array(1024) }, d = { buf: new Uint8Array(1024) }`,
          `      const control = new WeakRef(a), released = new WeakRef(b), afterUnmount = new WeakRef(d)`,
          `      a = null; b = null`,
          `      return { control, released, afterUnmount, unmount() { d = null } }`,
          `    },`,
          `  }],`,
          `  runCounters: () => ({ observedMutations: 0 }),`,
          `  metamorphicLaws: () => [`,
          `    { id: 'self-order-pass', kind: 'order', lhs: 1, rhs: 2 },`,
          `    { id: 'self-sym-viol', kind: 'symmetry', left: 1, right: 10, tolerance: 1.5 },`,
          `  ],`,
          `  coverageClaim: { swept: ['hydration', 'streaming'], deferred: [{ id: 'api:unusedApi', reason: 'kept for compatibility; no workload calls it' }] },`,
          `  runHypercube: async ({ timeNodeOp, measureAllocBytes }) => {`,
          `    let calls = 0`,
          `    const wall = await timeNodeOp(() => { calls++; return linearWork(8) })`,
          `    const timedCalls = calls`,
          `    const allocB = await measureAllocBytes(() => { calls++; return new Array(256).fill(calls) }, 2)`,
          `    return {`,
          `      measured: { timedCalls, allocCalls: calls - timedCalls, medianMs: wall.medianMs, allocB },`,
          `    subjectKey: 'incremental',`,
          `    twinKey: 'recompute',`,
          `    hypercubeFlags: [{ indexed: false, batched: false }, { indexed: true, batched: false }, { indexed: true, batched: true }, { indexed: false, batched: true }],`,
          `    ops: ['insert', 'delete', 'bulk'],`,
          `    hypercubeCells: ['incremental', 'recompute'].flatMap((runtime) =>`,
          `      ['insert', 'delete', 'bulk'].flatMap((op) =>`,
          `        [{ indexed: false, batched: false }, { indexed: true, batched: false }, { indexed: true, batched: true }, { indexed: false, batched: true }].map((flags) => ({`,
          `          runtime, op, flags,`,
          `          status: op === 'bulk' && runtime === 'incremental' && !flags.indexed && flags.batched ? 'crash' : 'ok',`,
          `          medianMs: op === 'bulk' ? (runtime === 'incremental' && !flags.indexed ? 400 : 1) : runtime === 'incremental' ? (flags.indexed ? 1 : 4) : 3,`,
          `        })),`,
          `      ),`,
          `    ),`,
          `  } },`,
          `  activeSearch: {`,
          `    featureNames: ['a', 'b', 'c'],`,
          `    candidatePool: [0,1].flatMap((a) => [0,1].flatMap((b) => [0,1].map((c) => ({ a, b, c })))),`,
          `    initialCount: 3,`,
          `    totalBudget: 8,`,
          `    measure: (f) => 10 + 2 * f.a + f.b + 20 * f.a * f.b,`,
          `  },`,
          `}`,
        ].join(`\n`),
      )
      const scanPath = join(dir, `scan.json`)
      writeFileSync(
        scanPath,
        JSON.stringify({
          coverageChecklist: {
            modes: [`hydration`, `streaming`],
          },
          // What the scan records about the public surface (describeApiSurface).
          packageDir: dir,
          apiSurface: [
            { name: `MARKER`, kind: `value`, runNames: [] },
            { name: `allocHeavy`, kind: `function`, runNames: [`allocHeavy`] },
            { name: `drain`, kind: `function`, runNames: [`drain`] },
            {
              name: `enableThing`,
              kind: `function`,
              runNames: [`enableThing`],
            },
            { name: `linearWork`, kind: `function`, runNames: [`linearWork`] },
            ...(c.kind === `quadratic-and-linear`
              ? [{ name: `quadWork`, kind: `function`, runNames: [`quadWork`] }]
              : []),
            { name: `recurse`, kind: `function`, runNames: [`recurse`] },
            {
              name: `subLinearWork`,
              kind: `function`,
              runNames: [`subLinearWork`],
            },
            { name: `unusedApi`, kind: `function`, runNames: [`unusedApi`] },
          ],
        }),
      )
      const outDir = join(dir, `out`)
      // 1. --validate fast 1-point smoke check (with --out BEFORE positional specPath to test R3-18!)
      execFileSync(
        process.execPath,
        [
          RUNNER,
          `--out`,
          join(dir, `val-out`),
          `--validate`,
          specPath,
          `--scan`,
          scanPath,
        ],
        { stdio: `pipe` },
      )
      const valSummary = JSON.parse(
        readFileSync(join(dir, `val-out`, `validate.json`), `utf8`),
      )
      const valChecks = (valSummary.checks ?? []) as Array<{
        section: string
        id?: string
        ok: boolean
        skipped?: string
        warning?: string
      }>
      // 1a. --validate on a spec with three broken sections lists all three.
      const brokenSpecPath = join(dir, `broken-spec.mjs`)
      writeFileSync(
        brokenSpecPath,
        [
          `export default {`,
          `  name: 'broken',`,
          `  depthChecks: [{ id: 'deep', run: 'not a function' }],`,
          `  nodeWorkloads: [{ id: 'twinned', sizes: [10], run: () => 1, twinRun: () => 1 }, { id: 'ok', sizes: [10], run: () => 1 }],`,
          `  relations: [{ a: 'ok', b: 'nope' }],`,
          `  retentionChecks: [{ id: 'legacy', build: () => ({ w1: new WeakRef({}), unmount() {} }) }],`,
          `  activeSearch: { featureNames: ['a'], candidatePool: [{ a: 0 }], measure: () => { throw new Error('measure broke') } },`,
          `}`,
        ].join(`\n`),
      )
      let brokenExitedNonZero = false
      try {
        execFileSync(
          process.execPath,
          [
            RUNNER,
            brokenSpecPath,
            `--validate`,
            `--out`,
            join(dir, `broken-out`),
          ],
          { stdio: `pipe` },
        )
      } catch {
        brokenExitedNonZero = true
      }
      const brokenChecks = (
        JSON.parse(
          readFileSync(join(dir, `broken-out`, `validate.json`), `utf8`),
        ).checks as Array<{ section: string; id?: string; ok: boolean }>
      )
        .filter((check) => !check.ok)
        .map((check) =>
          check.id === undefined
            ? check.section
            : `${check.section}:${check.id}`,
        )
        .sort()
      const brokenValidate = {
        exitedNonZero: brokenExitedNonZero,
        failures: brokenChecks,
      }
      // 1a'. A full run validates first: the broken spec stops before Pass 0.
      let brokenFullRunFailed = false
      try {
        execFileSync(
          process.execPath,
          [RUNNER, brokenSpecPath, `--out`, join(dir, `broken-full-out`)],
          { stdio: `pipe` },
        )
      } catch {
        brokenFullRunFailed = true
      }
      const validatesFirst = {
        exitedNonZero: brokenFullRunFailed,
        wroteValidation: existsSync(
          join(dir, `broken-full-out`, `validate.json`),
        ),
        ranPass0: existsSync(join(dir, `broken-full-out`, `pass0.json`)),
      }
      // 1c. Missing --scan path MUST fail closed (R3-4)
      let missingScanRejected = false
      try {
        execFileSync(
          process.execPath,
          [
            RUNNER,
            specPath,
            `--only`,
            `phase2`,
            `--scan`,
            join(dir, `does-not-exist.json`),
            `--out`,
            join(dir, `val-out`),
          ],
          { stdio: `pipe` },
        )
      } catch {
        missingScanRejected = true
      }
      // 1b. --validate MUST reject a workload whose verify() activation check returns false
      const badSpecPath = join(dir, `bad-spec.mjs`)
      writeFileSync(
        badSpecPath,
        `export default { name: 'bad', nodeWorkloads: [{ id: 'dead', sizes: [10], run: () => 0, verify: () => false }] }\n`,
      )
      let verifyRejected = false
      try {
        execFileSync(
          process.execPath,
          [RUNNER, badSpecPath, `--validate`, `--out`, join(dir, `bad-out`)],
          { stdio: `pipe` },
        )
      } catch {
        verifyRejected = true
      }
      // 1d. A retention box without the named slots fails, naming them.
      const oldBoxSpecPath = join(dir, `old-box-spec.mjs`)
      writeFileSync(
        oldBoxSpecPath,
        `export default { name: 'old-box', retentionChecks: [{ id: 'legacy', build: () => ({ w1: new WeakRef({}), unmount() {} }) }] }\n`,
      )
      let retentionSlotsNamed = false
      try {
        execFileSync(
          process.execPath,
          [RUNNER, oldBoxSpecPath, `--out`, join(dir, `old-box-out`)],
          { stdio: `pipe` },
        )
      } catch (error) {
        const stderr = String((error as { stderr?: unknown }).stderr ?? ``)
        retentionSlotsNamed = [
          `legacy`,
          `control`,
          `released`,
          `afterUnmount`,
        ].every((word) => stderr.includes(word))
      }
      // 1e. A throwing section is recorded; the rest of the stage is kept, and
      // the incomplete run writes its report, then exits non-zero.
      const sectionSpecPath = join(dir, `section-spec.mjs`)
      writeFileSync(
        sectionSpecPath,
        [
          `import { linearWork } from './target.mjs'`,
          `export default {`,
          `  name: 'sections',`,
          // brokenArm stops doing its work above n=10 (like a dev arm that
          // silently times an error path): verify fails at a ladder point.
          `  nodeWorkloads: [{ id: 'kept', sizes: [10, 20, 40], run: (_c, n) => linearWork(n) }, { id: 'brokenArm', sizes: [10, 20, 40], run: (_c, n) => (n > 10 ? 0 : linearWork(n)), verify: (_c, n) => n <= 10 }],`,
          `  pass0Workloads: [{ id: 'boom', sizes: [10, 20, 40], run: (_c, n) => { if (n > 10) throw new RangeError('pass0 boom'); return n } }],`,
          // Both pass validation's smallest point and throw only in the stage:
          // section isolation covers what validation cannot see.
          `  runCounters: () => { if (process.argv.includes('--node-worker')) throw new TypeError('counter boom'); return {} },`,
          `}`,
        ].join(`\n`),
      )
      let sectionRunFailed = false
      try {
        execFileSync(
          process.execPath,
          [RUNNER, sectionSpecPath, `--out`, join(dir, `section-out`)],
          { stdio: `pipe` },
        )
      } catch {
        sectionRunFailed = true
      }
      const sectionReport = (() => {
        try {
          return JSON.parse(
            readFileSync(join(dir, `section-out`, `perf-report.json`), `utf8`),
          )
        } catch {
          return null
        }
      })()
      // 2. Full run
      execFileSync(
        process.execPath,
        [RUNNER, specPath, `--scan`, scanPath, `--out`, outDir],
        {
          stdio: `pipe`,
        },
      )
      // 3. --only phase2 resume from existing artifacts
      execFileSync(
        process.execPath,
        [
          RUNNER,
          specPath,
          `--only`,
          `phase2`,
          `--scan`,
          scanPath,
          `--out`,
          outDir,
        ],
        { stdio: `pipe` },
      )
      const rep = JSON.parse(
        readFileSync(join(outDir, `perf-report.json`), `utf8`),
      )
      // The main run's raw Node stage, read before later runs reuse outDir.
      const rawNodeText = readFileSync(join(outDir, `phase1-node.json`), `utf8`)
      // The samples analysis (Python, judged by its own oracle) applied to
      // the raw file: the report must carry exactly this.
      const analysis = startAnalysis(resolve(process.cwd(), `analysis`))
      const rawStage = JSON.parse(rawNodeText) as {
        nodeLadders: Record<string, RawLadder>
        relations: Array<RawRelation>
        roundsFloor: number
      }
      const expectedStage = await analysis
        .call(
          `summarizeNodeStage`,
          rawStage.nodeLadders,
          rawStage.relations,
          rawStage.roundsFloor,
        )
        .finally(() => analysis.close())
      const lin = rep.pass0.pass0Results.find(
        (r: { id: string }) => r.id === `linear`,
      )
      const quad = rep.pass0.pass0Results.find(
        (r: { id: string }) => r.id === `quad`,
      )
      const digestRaw = readFileSync(join(outDir, `perf-digest.json`), `utf8`)
      // Read before the clean-spec rerun below replaces the run's artifacts.
      const heapRecorded = existsSync(join(outDir, `heap`, `allocHeavy.json`))
      const digest = JSON.parse(digestRaw)
      // 4. Re-running a clean spec (0 flagged workloads) into the SAME outDir MUST clear stale Pass D (R3-2)!
      const cleanSpecPath = join(dir, `clean-spec.mjs`)
      writeFileSync(
        cleanSpecPath,
        [
          `import { linearWork } from './target.mjs'`,
          `export default {`,
          `  name: 'clean-target',`,
          `  srcRoot: ${JSON.stringify(dir)},`,
          `  urlFilterSubstr: 'target.mjs',`,
          `  nodeWorkloads: [{ id: 'lin', sizes: [10, 20, 40], run: (_ctx, n) => linearWork(n) }],`,
          `}`,
        ].join(`\n`),
      )
      execFileSync(process.execPath, [RUNNER, cleanSpecPath, `--out`, outDir], {
        stdio: `pipe`,
      })
      const cleanDigest = JSON.parse(
        readFileSync(join(outDir, `perf-digest.json`), `utf8`),
      )
      // It claims none of the scan's modes: the run is incomplete, so its
      // start validation fails and names the dropped modes (R3-4).
      let incompleteRunFailed = false
      try {
        execFileSync(
          process.execPath,
          [
            RUNNER,
            cleanSpecPath,
            `--scan`,
            scanPath,
            `--out`,
            join(dir, `incomplete-out`),
          ],
          { stdio: `pipe` },
        )
      } catch {
        incompleteRunFailed = true
      }
      const incompleteLedger = (
        JSON.parse(
          readFileSync(join(dir, `incomplete-out`, `validate.json`), `utf8`),
        ).checks as Array<{ section: string; ok: boolean; error?: string }>
      ).find((check) => check.section === `coverageLedger`)
      const mappedPass0 = rep.pass0.pass0Results.find(
        (r: { id: string }) => r.id === `mappedQuad`,
      )
      const sourceSpan = [
        mappedLine(`function cell`),
        MAPPED_SOURCE.split(`\n`).length,
      ]
      const superLinear: Array<{ loc: string; b: number }> = (
        mappedPass0?.topSuperLinear ?? []
      ).filter((f: { b: number }) => f.b >= 1.8)
      const inSource = (loc: string): boolean => {
        const m = /^target-src\.ts:(\d+):(\d+)$/.exec(loc)
        return (
          m !== null &&
          Number(m[1]) >= sourceSpan[0]! &&
          Number(m[1]) <= sourceSpan[1]!
        )
      }
      const cellLoc = `target-src.ts:${mappedLine(`function cell`)}:1`
      const prim = rep.atlasPhase2?.prim
      const ladderPoints: Array<{
        sampleMs?: number
        twin?: { sampleMs?: number } | null
      }> = Object.values(
        rep.node1.nodeLadders as Record<
          string,
          {
            points: Array<{
              sampleMs?: number
              twin?: { sampleMs?: number } | null
            }>
          }
        >,
      ).flatMap((l) => l.points)
      type MeasuredLadder = {
        bWall: number
        bAlloc?: unknown
        cold?: unknown
        points: Array<{ warmup?: { headMs?: unknown; tailMs?: unknown } }>
      }
      const ladders = rep.node1.nodeLadders as Record<string, MeasuredLadder>
      const divergences = (rep.divergences ?? []) as Array<{
        id: string
        input: { bWall: number; isCold: boolean }
      }>
      const lowActivityIds = ((rep.lowActivity ?? []) as Array<{ id: string }>)
        .map((l) => l.id)
        .sort()
      const measurementChecks = {
        divergencePerLadder:
          divergences
            .map((d) => d.id)
            .sort()
            .join(`,`) === Object.keys(ladders).sort().join(`,`) &&
          divergences.every((d) => d.input.bWall === ladders[d.id]?.bWall),
        allocSlopeRecorded: Object.values(ladders).every(
          (l) => typeof l.bAlloc === `number`,
        ),
        warmupRecorded: Object.values(ladders).every((l) =>
          l.points.every(
            (p) =>
              typeof p.warmup?.headMs === `number` &&
              typeof p.warmup.tailMs === `number`,
          ),
        ),
        coldLadder:
          ladders.coldOnce?.cold === true &&
          ladders.linear?.cold === false &&
          divergences.find((d) => d.id === `coldOnce`)?.input.isCold === true,
        lowActivityNoop:
          lowActivityIds.includes(`unflushedNoop`) &&
          !lowActivityIds.includes(`linear`),
        digestCarries:
          Array.isArray(digest.warmupCollapses) &&
          Array.isArray(digest.divergences) &&
          (digest.lowActivity as Array<{ id: string }> | undefined)?.some(
            (l) => l.id === `unflushedNoop`,
          ) === true,
      }
      const jitRange = (rep.node1.jitStackCeilings ?? {}) as Record<
        string,
        { low: number; high: number } | undefined
      >
      const liveFiles = readdirSync(dir)
        .filter((f) => f.startsWith(`live-`))
        .map(
          (f) =>
            JSON.parse(readFileSync(join(dir, f), `utf8`)) as {
              max: number
              envs: Array<string>
            },
        )
      const escapes = (digest.errorPathEscapes ?? []) as Array<{
        id: string
        errorName?: string
        swallowed?: boolean
      }>
      const passD = (rep.passDCpuAttribution ?? []) as Array<{
        id?: string
        cold?: boolean
        chunks?: number
        profiledMs?: number
        topFunctions: Array<{
          fnName?: string
          loc: string
          hotLines?: Array<{ loc: string }>
        }>
      }>
      const linearLogLinearDisjoint = rep.pass0.pass0Results.every(
        (r: {
          topLinear: Array<{ b: number }>
          topLogLinear: Array<{ b: number }>
        }) =>
          r.topLinear.every((f) => f.b < 1.12) &&
          r.topLogLinear.every((f) => f.b >= 1.12 && f.b < 1.35),
      )
      observe(`result`, {
        crashed: false,
        validateOk: valSummary.ok === true,
        linearDetected: Boolean(lin && lin.topLinear.length > 0),
        quadraticDetected: Boolean(
          quad && quad.topSuperLinear.some((f: { b: number }) => f.b >= 1.8),
        ),
        isolatedCeiling: {
          jitless: rep.pass0.stackCeilings.wedging ?? null,
          jit: [jitRange.wedging?.low ?? null, jitRange.wedging?.high ?? null],
          isolated: rep.pass0.isolatedDepthChecks ?? [],
        },
        jitStackRange: {
          recRange:
            typeof jitRange.rec?.low === `number` &&
            jitRange.rec.low > 50 &&
            jitRange.rec.low <= jitRange.rec.high &&
            jitRange.rec.high <= 20000,
          alwaysFailZero:
            jitRange.alwaysFail?.low === 0 && jitRange.alwaysFail.high === 0,
          inDigest:
            JSON.stringify(digest.jitStackCeilings) ===
            JSON.stringify(jitRange),
        },
        stackCeilingFinite:
          typeof rep.pass0.stackCeilings.rec === `number` &&
          rep.pass0.stackCeilings.rec > 50 &&
          rep.pass0.stackCeilings.rec < 20000,
        retentionFreed: Boolean(
          rep.node1.retention.box?.controlFreed &&
          rep.node1.retention.box?.releasedFreed &&
          rep.node1.retention.box?.freedAfterUnmount,
        ),
        snippetSliced: Boolean(
          rep.autoSnippets.linear?.code?.includes(`linearWork`),
        ),
        ledgerDetectedSilentDrop:
          incompleteLedger?.ok === false &&
          (incompleteLedger.error ?? ``).includes(`hydration`),
        mainLedgerOk: rep.coverageLedger?.ok === true,
        incompleteRunFailed,
        validateCoversSections: [
          `nodeWorkloads`,
          `depthChecks`,
          `retentionChecks`,
          `runCounters`,
          `runHypercube`,
          `activeSearch`,
          `coverageLedger`,
        ].every((section) =>
          valChecks.some((check) => check.section === section && check.ok),
        ),
        validateSkipsMetamorphic: valChecks.some(
          (check) =>
            check.section === `metamorphicLaws` && check.skipped !== undefined,
        ),
        validateListsEveryFailure: brokenValidate,
        validatesFirst,
        apiCoverage: (() => {
          const main = valChecks.find(
            (check) => check.section === `apiCoverage`,
          )
          const inc = (
            JSON.parse(
              readFileSync(
                join(dir, `incomplete-out`, `validate.json`),
                `utf8`,
              ),
            ).checks as Array<{ section: string; ok: boolean; error?: string }>
          ).find((check) => check.section === `apiCoverage`)
          const text = inc?.error ?? ``
          return {
            mainOk: main?.ok === true,
            incompleteDrops: [`api:MARKER`, `api:unusedApi`].filter((id) =>
              text.includes(id),
            ),
            incompleteKeepsLinear:
              inc?.ok === false && !text.includes(`api:linearWork`),
          }
        })(),
        validateWarnsDepthZero: valChecks.some(
          (check) =>
            check.id === `alwaysFail` &&
            check.ok &&
            typeof check.warning === `string`,
        ),
        hasGcAndLagTelemetry:
          typeof rep.node1.gcSummary?.minorCount === `number` &&
          typeof rep.node1.gcSummary?.majorCount === `number` &&
          typeof rep.node1.eventLoopLagP99Ms === `number`,
        hasWarmupAndClusters:
          typeof rep.node1.nodeLadders.linear?.warmupRegime === `string` &&
          Array.isArray(lin?.blockClusters) &&
          lin.blockClusters.length >= 1,
        // The digest's size law (A-5): 8 KB + 400 B per workload + 4 KB per
        // anomaly + 512 B per free-form value.
        hasCompactDigest:
          digestRaw.length <=
            8192 +
              400 * rep.pass0.pass0Results.length +
              4096 *
                (digest.superLinearClusters.length +
                  digest.logLinearClusters.length +
                  digest.divergences.length) +
              512 * (Object.keys(rep.node1.counters ?? {}).length + 2) &&
          digest.name === `synthetic-target` &&
          Array.isArray(digest.superLinearClusters),
        onlyPhase2Resumed: rep.stageMode === `phase2`,
        guidedFuzzFoundInteraction:
          digest.activeSearch?.topTerms?.[0]?.term === `a*b` &&
          digest.activeSearch.topTerms[0].weight > 15 &&
          digest.activeSearch.budgetUsed === 8,
        flaggedUnflushedNoop:
          Array.isArray(digest.suspectUnflushedAsync) &&
          digest.suspectUnflushedAsync.some(
            (x: { id: string }) => x.id === `unflushedNoop`,
          ),
        flaggedZeroMutationCounter:
          Array.isArray(digest.probeCalibrationWarnings) &&
          digest.probeCalibrationWarnings.some((w: string) =>
            w.includes(`observedMutations`),
          ),
        flaggedExpectedMaxSlopeViolation:
          Array.isArray(digest.slopeViolations) &&
          digest.slopeViolations.some(
            (v: { id: string; maxAllowed: number }) =>
              v.id === `linear` && v.maxAllowed === 0.25,
          ),
        verifyRejectsUnactivated: verifyRejected,
        evaluatedMetamorphicLaws:
          digest.metamorphicSuite?.passedCount === 1 &&
          digest.metamorphicSuite?.violated
            ?.map((v: { id: string }) => v.id)
            .join(`,`) === `self-sym-viol`,
        caughtErrorPathEscape:
          Array.isArray(digest.errorPathEscapes) &&
          digest.errorPathEscapes.some(
            (e: { id: string; errorName: string }) =>
              e.id === `rec` && e.errorName === `RangeError`,
          ),
        nodeOnlyAtlasPhase2Built:
          rep.atlasPhase2?.subjectKey === `incremental` &&
          rep.atlasPhase2?.twinKey === `recompute` &&
          rep.atlasPhase2?.flagNames?.join(`,`) === `indexed,batched` &&
          rep.atlasPhase2?.hypercubeMatrix?.length === 3 &&
          Boolean(rep.atlasPhase2?.dolanMore?.wall?.curves?.incremental),
        passDCpuAttributed:
          Array.isArray(digest.passDCpuAttribution) &&
          digest.passDCpuAttribution.some(
            (e: { id: string; topFunctions: Array<{ fnName: string }> }) =>
              (e.id === `linear` || e.id === `quad`) &&
              e.topFunctions.length >= 1,
          ),
        sub075SlopeViolationCaught:
          Array.isArray(digest.slopeViolations) &&
          digest.slopeViolations.some(
            (v: { id: string; observedSlope: number }) =>
              v.id === `sublin` &&
              v.observedSlope >= 0.4 &&
              v.observedSlope < 0.75,
          ),
        missingScanRejected,
        optBeforePositionalParsed: valSummary.ok === true,
        depth1FailReportsZero: rep.pass0.stackCeilings.alwaysFail === 0,
        noStalePassDCarryover:
          Array.isArray(cleanDigest.passDCpuAttribution) &&
          cleanDigest.passDCpuAttribution.length === 0,
        linearLogLinearDisjoint,
        locationsOneBased: rep.pass0.pass0Results.every(
          (r: {
            topSuperLinear: Array<{ loc: string }>
            topLinear: Array<{ loc: string }>
          }) =>
            [...r.topSuperLinear, ...r.topLinear].every((f) =>
              /:[1-9]\d*:[1-9]\d*$/.test(f.loc),
            ),
        ),
        mappedLocations: {
          allInSource:
            superLinear.length > 0 && superLinear.every((f) => inSource(f.loc)),
          cellFunctionLoc:
            superLinear.find((f) => f.loc === cellLoc)?.loc ??
            superLinear.map((f) => f.loc).join(`,`),
        },
        primBoxes: {
          crashBad:
            prim?.crashBox?.coverage > 0
              ? Math.round(
                  prim.crashBox.badMatchedCount / prim.crashBox.coverage,
                )
              : 0,
          slowTotalBad:
            prim?.slowBox?.coverage > 0
              ? Math.round(prim.slowBox.badMatchedCount / prim.slowBox.coverage)
              : 0,
        },
        passDMapped: (
          digest.passDCpuAttribution as Array<{
            id: string
            topFunctions: Array<{ loc: string }>
          }>
        ).some(
          (e) =>
            e.id === `mappedQuad` &&
            e.topFunctions.some((f) => f.loc.startsWith(`target-src.ts:`)),
        ),
        pairedArmDiffed: (
          digest.pairedArmDiffs as Array<{
            id: string
            baseId: string
            comparable: boolean
            added: Array<{ perElem: number }>
          }>
        ).some(
          (d) =>
            d.id === `linear@double` &&
            d.baseId === `linear` &&
            d.comparable &&
            d.added.some((a) => a.perElem >= 0.9),
        ),
        samplesAtLeast50us:
          ladderPoints.length > 0 &&
          ladderPoints.every(
            (p) =>
              (p.sampleMs ?? 0) >= 0.05 &&
              (p.twin == null || (p.twin.sampleMs ?? 0) >= 0.05),
          ),
        measurementChecks,
        derivedSectionsWired: {
          suspectUnflushedAsync: sameJson(
            findSuspectUnflushedAsync(
              rep.node1.nodeLadders ?? {},
              rep.browserLadders,
            ),
            rep.suspectUnflushedAsync,
          ),
          probeCalibrationWarnings: sameJson(
            findProbeCalibrationWarnings(
              rep.node1.retention ?? {},
              rep.node1.counters,
            ),
            rep.probeCalibrationWarnings,
          ),
          slopeViolations: sameJson(
            findSlopeViolations(rep.pass0.pass0Results, rep.autoSnippets),
            rep.slopeViolations,
          ),
          pairedArmDiffs: sameJson(
            diffPairedArms(rep.pass0.pass0Results),
            rep.pairedArmDiffs,
          ),
          divergences: sameJson(
            findDivergences(
              rep.pass0.pass0Results,
              rep.node1.nodeLadders ?? {},
            ),
            rep.divergences,
          ),
          warmupCollapses: sameJson(
            findWarmupCollapses(rep.node1.nodeLadders ?? {}),
            rep.warmupCollapses,
          ),
          lowActivity: sameJson(
            findLowActivity(rep.pass0.pass0Results),
            rep.lowActivity,
          ),
          atlasPhase2: sameJson(
            buildAtlasPhase2(
              rep.node1.nodeHypercube,
              rep.node1.allocHypercube?.cells ?? [],
            ),
            rep.atlasPhase2,
          ),
          digest: sameJson(buildPerfDigest(rep), digest),
        },
        retentionSlotsNamed,
        sectionIsolated: {
          exitedNonZero: sectionRunFailed,
          ladderKept: Boolean(sectionReport?.node1?.nodeLadders?.kept),
          errors: (
            (sectionReport?.sectionErrors ?? []) as Array<{
              section: string
              error: string
            }>
          )
            .map((e) => [e.section, e.error])
            .sort(),
        },
        // FP10: the Node stage records each arm raw (batch times, their start
        // times, single-run allocation samples) and reduces nothing; the
        // report's summaries and the subject-twin relation are the samples
        // module applied to those raw arms; the arms of a pair are sampled in
        // alternation (O3), so drift falls on both.
        // FP10 and relations-first: the Node stage records every workload
        // raw (one warm-up per workload, each point's arm, its elapsed time
        // and every call it made) and reduces nothing; related workloads are
        // sampled in the same rounds; the report is the samples module
        // applied to the raw record.
        rawSamples: (() => {
          type RawPointRecord = {
            n: number
            medianMs?: unknown
            arms?: unknown
            arm?: RawArm & { probeCalls?: number; allocCalls?: number }
            elapsedMs?: number
          }
          type RawLadderRecord = {
            warmup?: { ms?: number; calls?: number; converged?: boolean }
            points: Array<RawPointRecord>
          }
          const raw = JSON.parse(rawNodeText) as {
            nodeLadders: Record<string, RawLadderRecord>
            relations?: Array<{
              kind: string
              a: string
              b: string
              expect: unknown
            }>
          }
          const armRecorded = (p: RawPointRecord): boolean => {
            const a = p.arm
            return (
              a !== undefined &&
              Array.isArray(a.batchMs) &&
              a.batchMs.length >= 7 &&
              a.startMs.length === a.batchMs.length &&
              Number.isInteger(a.inner) &&
              a.inner >= 1 &&
              a.allocBytes.length >= 1 &&
              typeof p.elapsedMs === `number` &&
              p.elapsedMs > 0
            )
          }
          const rawLadders = Object.entries(raw.nodeLadders)
          const points = rawLadders.flatMap(([, l]) => l.points)
          const counted = JSON.parse(
            readFileSync(join(dir, `counted.json`), `utf8`),
          ) as Record<string, number>
          const countedLadder = raw.nodeLadders.counted
          const callsOf = (p: RawPointRecord) =>
            p.arm === undefined
              ? Number.NaN
              : p.arm.batchMs.length * p.arm.inner +
                (p.arm.probeCalls ?? Number.NaN) +
                (p.arm.allocCalls ?? Number.NaN)
          const interleaved = (a: string, b: string): boolean =>
            (raw.nodeLadders[a]?.points ?? []).length > 0 &&
            (raw.nodeLadders[a]?.points ?? []).every((p) => {
              const q = raw.nodeLadders[b]?.points.find((x) => x.n === p.n)
              const s = p.arm?.startMs
              const t = q?.arm?.startMs
              return (
                s !== undefined &&
                t !== undefined &&
                s.length === t.length &&
                s.every(
                  (_, i) =>
                    i === s.length - 1 ||
                    Math.max(s[i]!, t[i]!) < Math.min(s[i + 1]!, t[i + 1]!),
                )
              )
            })
          const has = (kind: string, a: string, b: string) =>
            (raw.relations ?? []).some(
              (r) => r.kind === kind && r.a === a && r.b === b,
            )
          const rels = (rep.node1.relations ?? []) as Array<{
            a: string
            b: string
            finding: string | null
            holds: boolean | null
          }>
          return {
            everyArmRaw: points.every(armRecorded),
            nothingReduced: points.every(
              (p) => p.medianMs === undefined && p.arms === undefined,
            ),
            // Kyle's prototype: warm up once per workload, until block
            // medians agree, after at least 50 ms or 10k calls.
            warmedOnce: rawLadders.every(
              ([, l]) =>
                typeof l.warmup?.ms === `number` &&
                typeof l.warmup.calls === `number` &&
                (l.warmup.converged !== true ||
                  l.warmup.ms >= 50 ||
                  l.warmup.calls >= 10000),
            ),
            // The runner's accounting is the target's own count: warm-up
            // calls only at the first size, none per size.
            callsAccounted:
              countedLadder !== undefined &&
              countedLadder.points.every(
                (p, i) =>
                  counted[String(p.n)] ===
                  callsOf(p) +
                    (i === 0 ? (countedLadder.warmup?.calls ?? Number.NaN) : 0),
              ),
            budgetFloor:
              (raw.nodeLadders.slowpoint?.points ?? []).every(
                (p) => p.arm?.batchMs.length === 7,
              ) && (raw.nodeLadders.slowpoint?.points.length ?? 0) > 0,
            relationsRecorded:
              has(`variant`, `paired@x4`, `paired`) &&
              has(`variant`, `linear@double`, `linear`) &&
              has(`variant`, `paired@x4@again`, `paired@x4`) &&
              has(`batched-vs-separate`, `paired`, `paired@x4`),
            relationsInterleaved: interleaved(`paired`, `paired@x4`),
            // The runner records the round floor it aimed for: the exact
            // signed-rank test's smallest p with r pairs is 2 / 2^r, and
            // Holm over one claim per relation (R of them) needs it well
            // below 0.05 / R, so ceil(log2(80 R)) rounds (Kyle's prototype:
            // >= 25-30 pairs). Every point still stops at its budget once it
            // has 7 rounds.
            floorRecorded: (() => {
              const r = (raw.relations ?? []).length
              const related = new Set(
                (raw.relations ?? []).flatMap((x) => [x.a, x.b]),
              )
              return (
                r > 0 &&
                (raw as { roundsFloor?: number }).roundsFloor ===
                  Math.max(7, Math.ceil(Math.log2(80 * r))) &&
                [...related].every((id) =>
                  (raw.nodeLadders[id]?.points ?? []).every(
                    (p) => (p.arm?.batchMs.length ?? 0) >= 7,
                  ),
                )
              )
            })(),
            // A relation whose points stop at the budget below the floor is
            // underpowered, not no-difference.
            budgetBeatsFloor:
              (raw.nodeLadders[`slowpair`]?.points ?? []).every(
                (p) => p.arm?.batchMs.length === 7,
              ) &&
              (
                (rep.node1.relations ?? []) as Array<{
                  a: string
                  b: string
                  finding: string
                }>
              ).find((r) => r.a === `slowpair@more` && r.b === `slowpair`)
                ?.finding === `underpowered`,
            summariesWired: sameJson(
              {
                ladders: rep.node1.nodeLadders,
                relations: rep.node1.relations,
              },
              expectedStage,
            ),
            relationFound:
              rels.find((r) => r.a === `paired@x4` && r.b === `paired`)
                ?.finding === `a-slower` &&
              rels.find((r) => r.a === `paired` && r.b === `paired@x4`)
                ?.holds === true,
          }
        })(),
        allocAttribution: {
          recorded: heapRecorded,
          topAllocator:
            rep.allocAttribution?.allocHeavy?.topAllocators?.[0]?.fnName ??
            null,
        },
        specMeasuresMeasure: (() => {
          const m = rep.node1.nodeHypercube?.measured
          return (
            m?.timedCalls > 0 &&
            m.medianMs > 0 &&
            m.allocCalls === 2 &&
            m.allocB > 0
          )
        })(),
        productionEverywhere:
          liveFiles.some((f) => f.envs.length > 0) &&
          liveFiles.every((f) =>
            f.envs.every((e: string) => e === `production`),
          ),
        freshContextsBounded: (() => {
          const peaks = liveFiles.map((f) => f.max)
          return (
            peaks.some((p) => p > 0) &&
            peaks.every((p) => p <= 64) &&
            passD.some((e) => e.id === `coldOnce` && e.cold === true)
          )
        })(),
        errorPathJudged: {
          expectedPassedThrough: escapes.every(
            (e) => e.id !== `passesUserError`,
          ),
          replacementRecorded: escapes.some(
            (e) => e.id === `rec` && e.errorName === `RangeError`,
          ),
          swallowRecorded: escapes.some(
            (e) => e.id === `swallows` && e.swallowed === true,
          ),
        },
        passDHotLine:
          passD
            .find((e) => e.id === `drain`)
            ?.topFunctions.find((f) => f.fnName === `drain`)
            ?.hotLines?.[0]?.loc.replace(/^.*\//, ``) ?? null,
        passDTargetOnly: {
          fullBudget:
            passD.length > 0 &&
            passD.every(
              (e) =>
                (e.profiledMs ?? 0) >= 40 ||
                (e.cold === true && e.chunks === 32),
            ),
          noHarnessFrames: passD.every((e) =>
            e.topFunctions.every(
              (f) =>
                !f.loc.includes(`perf-run.mjs`) &&
                !f.loc.startsWith(`node:`) &&
                // The spec's closures are harness too (Immer r2 I4).
                !f.loc.includes(`spec.mjs`),
            ),
          ),
        },
      })
    } catch (error) {
      // The failing step's message and the runner's stderr, for the diff.
      const stderr = String((error as { stderr?: unknown }).stderr ?? ``)
      observe(`result`, {
        crashed: true,
        error: `${String(error).slice(0, 300)} ${stderr.slice(-600)}`,
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `perf-run-e2e`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `miswired-section-rejected`,
      history: { constructed: `linear-only` },
      law: `perf-run-e2e`,
      corrupt: (trace) => {
        const cur = readResult<{
          derivedSectionsWired: Record<string, boolean>
        }>(trace)
        return replaceResult({
          ...cur,
          derivedSectionsWired: {
            ...cur.derivedSectionsWired,
            divergences: false,
          },
        })
      },
    },
    {
      name: `jitless-crash-rejected`,
      history: { constructed: `quadratic-and-linear` },
      law: `perf-run-e2e`,
      corrupt: () => replaceResult({ crashed: true }),
    },
  ],
})
