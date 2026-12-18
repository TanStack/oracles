#!/usr/bin/env node
/**
 * Reusable zero-boilerplate Phase 0 + Phase 1 (Node & Headless Chromium prod+dev)
 * + Phase 2 (`src/perf-analyzer.ts`) + auto-snippet-slicer runner ($0.00).
 *
 * Cheap agents only author one small declarative `spec.mjs` (~100-180 lines);
 * `perf-run.mjs` executes every measurement with strict observer isolation,
 * auto-calibrated browser timing (>= 4ms/sample), --jitless V8 block-slope
 * scanning with source-map resolution, GC-inclusive HeapProfiler allocs,
 * WeakRef retention, Phase 2 statistical/Atlas analysis, and exact source slicing.
 *
 * Usage:
 *   node scripts/perf-run.mjs <spec.mjs> --out <outDir>
 */
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { Session } from 'node:inspector/promises'
import v8 from 'node:v8'
import { monitorEventLoopDelay, PerformanceObserver } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'
// Note: `.ts` modules are dynamically imported ONLY in normal-JIT workers/orchestrator
// because Node's built-in TS stripper uses WebAssembly (disabled under `--jitless`).

const args = process.argv.slice(2)
const mode = args.includes(`--pass0-worker`)
  ? `pass0`
  : args.includes(`--node-worker`)
    ? `node`
    : args.includes(`--depth-probe`)
      ? `depth-probe`
      : `orchestrator`
const VALUE_FLAGS = new Set([`--out`, `--only`, `--scan`])
const flag = (k, def) => {
  const idx = args.indexOf(k)
  return idx >= 0 ? args[idx + 1] : def
}
let positionalSpec = ``
for (let i = 0; i < args.length; i++) {
  const a = args[i]
  if (VALUE_FLAGS.has(a)) {
    i++
    continue
  }
  if (!a.startsWith(`--`)) {
    positionalSpec = a
    break
  }
}
const specPath = resolve(positionalSpec)
const outDir = resolve(flag(`--out`, `./perf-out`))
mkdirSync(outDir, { recursive: true })

const SELF = fileURLToPath(import.meta.url)

function pct(arr, q) {
  const s = [...arr].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(s.length * q))]
}

/**
 * The relations between the spec's own Node workloads (a against b): every
 * `id@variant` against the id before its last `@`, and every relation the spec declares.
 * A twin is not special: another implementation is a workload `x@impl`.
 */
function relationsOf(spec) {
  const ids = new Set((spec.nodeWorkloads ?? []).map((w) => w.id))
  const implicit = (spec.nodeWorkloads ?? []).flatMap((w) => {
    // A variant of a variant (x@a@b) relates to x@a.
    const base = w.id.slice(0, w.id.lastIndexOf(`@`))
    return w.id.includes(`@`) && ids.has(base)
      ? [
          {
            id: `${w.id}~${base}`,
            kind: `variant`,
            a: w.id,
            b: base,
            expect: null,
          },
        ]
      : []
  })
  const declared = (spec.relations ?? []).map((r) => ({
    id: r.id ?? `${r.a}~${r.b}`,
    kind: r.kind ?? `declared`,
    a: r.a,
    b: r.b,
    expect: r.expect ?? null,
  }))
  return [...implicit, ...declared]
}

/** A declared relation must name two workloads that share a size. */
function checkRelation(spec, rel) {
  const byId = new Map((spec.nodeWorkloads ?? []).map((w) => [w.id, w]))
  for (const side of [rel.a, rel.b]) {
    if (!byId.has(side))
      throw new Error(`relation ${rel.id}: no workload ${side}`)
  }
  if (!byId.get(rel.a).sizes.some((n) => byId.get(rel.b).sizes.includes(n))) {
    throw new Error(`relation ${rel.id}: ${rel.a} and ${rel.b} share no size`)
  }
  const expects = [`a-slower`, `a-faster`, `no-difference`, null]
  if (!expects.includes(rel.expect)) {
    throw new Error(
      `relation ${rel.id}: expect must be one of ${expects.join(`, `)}`,
    )
  }
}

function sliceSourceSnippet(srcRoot, loc, radiusBefore = 3, radiusAfter = 8) {
  if (!srcRoot || !loc) return null
  const m = /^(.*?):(\d+)(?::\d+)?$/.exec(loc)
  if (!m) return null
  const rel = m[1]
    .replace(/^.*?packages\/[^/]+\/src\//, ``)
    .replace(/^src\//, ``)
  const line = Number(m[2])
  const full = existsSync(m[1])
    ? m[1]
    : existsSync(join(srcRoot, rel))
      ? join(srcRoot, rel)
      : null
  if (!full) return null
  const lines = readFileSync(full, `utf8`).split(/\r?\n/)
  const start = Math.max(1, line - radiusBefore)
  const end = Math.min(lines.length, line + radiusAfter)
  return {
    file: rel,
    startLine: start,
    highlightLines: [line],
    code: lines.slice(start - 1, end).join(`\n`),
  }
}

// ============================================================================
// WORKER 1: Pass 0 (--jitless pure-JS V8 Precise Coverage + exact stack bisection)
// ============================================================================
// One depth probe in a fresh process: exit 0 when the run succeeds.
if (mode === `depth-probe`) {
  const spec = (await import(pathToFileURL(specPath).href)).default
  const at = args.indexOf(`--depth-probe`)
  const dc = (spec.depthChecks ?? []).find((c) => c.id === args[at + 1])
  const escapes = []
  process.on(`uncaughtException`, (err) => escapes.push(err))
  process.exit(dc && probeDepth(dc, Number(args[at + 2]), escapes) ? 0 : 1)
}

if (mode === `pass0`) {
  const spec = (await import(pathToFileURL(specPath).href)).default
  const session = new Session()
  session.connect()
  await session.post(`Profiler.enable`)

  const filterSubstr = spec.urlFilterSubstr ?? ``
  const workloads = [
    ...(spec.pass0Workloads ?? []),
    ...(spec.nodeWorkloads ?? []),
  ]
  const rawWorkloads = []
  // A throwing workload or depth check is recorded and the pass goes on.
  const sectionErrors = []
  const recordError = (section, id, err) =>
    sectionErrors.push({
      section,
      id,
      error: `${err?.name ?? `Error`}: ${String(err?.message ?? err).slice(0, 200)}`,
    })

  await session.post(`Profiler.startPreciseCoverage`, {
    callCount: true,
    detailed: true,
  })
  // The raw heap profile of one run at each workload's largest size, for
  // allocation attribution. Recorded here because --jitless inlines nothing:
  // under the JIT the sampler charges an inlined allocator's bytes to its
  // outermost caller. (Byte totals come from the Node pass.)
  const heapDir = join(outDir, `heap`)
  rmSync(heapDir, { recursive: true, force: true })
  mkdirSync(heapDir, { recursive: true })
  await session.post(`HeapProfiler.enable`)
  for (const wl of workloads) {
    const sizes = wl.pass0Sizes ?? wl.sizes.slice(0, 4)
    const rawSnapshots = []
    try {
      for (const n of sizes) {
        const ctx = wl.setup ? await wl.setup(n) : n
        await session.post(`Profiler.takePreciseCoverage`) // reset counters before timed step
        await wl.run(ctx, n)
        const { result } = await session.post(`Profiler.takePreciseCoverage`)
        if (wl.cleanup) await wl.cleanup(ctx)
        const filtered = result.filter(
          (s) => s.url && (!filterSubstr || s.url.includes(filterSubstr)),
        )
        rawSnapshots.push(filtered)
      }
      const largest = sizes.at(-1)
      const heapCtx = wl.setup ? await wl.setup(largest) : largest
      await session.post(`HeapProfiler.startSampling`, {
        samplingInterval: 1024,
        includeObjectsCollectedByMajorGC: true,
        includeObjectsCollectedByMinorGC: true,
      })
      await wl.run(heapCtx, largest)
      const { profile: heap } = await session.post(`HeapProfiler.stopSampling`)
      if (wl.cleanup) await wl.cleanup(heapCtx)
      writeFileSync(
        join(heapDir, `${encodeURIComponent(wl.id)}.json`),
        JSON.stringify(heap),
      )
    } catch (err) {
      recordError(
        (spec.pass0Workloads ?? []).includes(wl)
          ? `pass0Workloads`
          : `nodeWorkloads`,
        wl.id,
        err,
      )
      continue
    }
    rawWorkloads.push({
      id: wl.id,
      desc: wl.desc ?? wl.id,
      sizes,
      expectedMaxSlope: wl.expectedMaxSlope ?? null,
      pairsWith: wl.pairsWith ?? null,
      rawSnapshots,
    })
  }
  await session.post(`Profiler.stopPreciseCoverage`)

  // Exact --jitless stack-depth bisection (also traps uncaughtException escapes + optional postCheck!)
  const stackCeilings = {}
  const uncaughtEscapes = []
  const errorPathEscapes = []
  const onUncaught = (err) => {
    uncaughtEscapes.push({
      name: err?.name ?? `Error`,
      message: String(err?.message ?? err).slice(0, 140),
    })
  }
  process.on(`uncaughtException`, onUncaught)
  const isolatedDepthChecks = []
  for (const dc of spec.depthChecks ?? []) {
    const { ceiling: lo, isolated } = depthCeiling(dc, uncaughtEscapes, [
      `--jitless`,
    ])
    stackCeilings[dc.id] = lo
    if (isolated) isolatedDepthChecks.push(dc.id)
    if (typeof dc.errorPathRun === `function`) {
      const testDepth = Math.max(1, lo - (dc.nearCeilingOffset ?? 5))
      const beforeEsc = uncaughtEscapes.length
      // `expectError(err)` names the error errorPathRun throws on purpose: it
      // passing through is correct; another error replaced it, and none at
      // all means the target swallowed it. Without expectError, every throw
      // is recorded.
      const expects = typeof dc.expectError === `function`
      let threw = false
      try {
        dc.errorPathRun(testDepth)
      } catch (err) {
        threw = true
        if (!expects || !dc.expectError(err)) {
          errorPathEscapes.push({
            id: dc.id,
            depth: testDepth,
            errorName: err?.name ?? `Error`,
            message: String(err?.message ?? err).slice(0, 140),
          })
        }
      }
      if (expects && !threw) {
        errorPathEscapes.push({ id: dc.id, depth: testDepth, swallowed: true })
      }
      if (uncaughtEscapes.length > beforeEsc) {
        const last = uncaughtEscapes.at(-1)
        errorPathEscapes.push({
          id: dc.id,
          depth: testDepth,
          errorName: last.name,
          message: last.message,
          uncaught: true,
        })
      }
    }
  }
  process.off(`uncaughtException`, onUncaught)

  await session.post(`Profiler.disable`)
  session.disconnect()
  writeFileSync(
    join(outDir, `pass0-raw.json`),
    JSON.stringify({
      rawWorkloads,
      stackCeilings,
      uncaughtEscapes,
      errorPathEscapes,
      sectionErrors,
      isolatedDepthChecks,
    }),
  )
  process.exit(0)
}

// `src/*.ts` modules import each other without an extension (bundler
// resolution). Node's type stripping needs the file name, so resolve an
// extensionless relative import from a `.ts` module to its `.ts` file.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.startsWith(`.`) &&
      context.parentURL?.endsWith(`.ts`) &&
      !/\.[cm]?[jt]s$/.test(specifier)
    ) {
      return nextResolve(`${specifier}.ts`, context)
    }
    return nextResolve(specifier, context)
  },
})

// Normal-JIT only: dynamically import our zero-gap TS analysis modules!
const { decodeSourceMapV3 } = await import(`../src/perf-scanner-core.ts`)
const { evaluateMetamorphicSuite, testStationaryTwinDiff } = await import(
  `../src/perf-analyzer.ts`
)
const {
  analyzePass0Workload,
  diffPairedArms,
  formatCoverageLocation,
  formatMappedPosition,
} = await import(`../src/perf-run-pass0.ts`)
const { buildAtlasPhase2 } = await import(`../src/perf-run-phase2.ts`)
const { startAnalysis } = await import(`../src/analysis-bridge.ts`)
// Statistics run in the Python analysis package (decision A); one process
// per runner process, started on first use.
let analysisBridge = null
const analyze = (fn, ...args) => {
  analysisBridge ??= startAnalysis(join(dirname(SELF), `..`, `analysis`))
  return analysisBridge.call(fn, ...args)
}
const closeAnalysis = () => analysisBridge?.close()
const {
  findDivergences,
  findLowActivity,
  findProbeCalibrationWarnings,
  findWarmupCollapses,
  findSlopeViolations,
  findSuspectUnflushedAsync,
  flaggedWorkloadIds,
  flattenHeapProfile,
  summarizeCpuProfile,
} = await import(`../src/perf-run-findings.ts`)
const { buildPerfDigest } = await import(`../src/perf-run-digest.ts`)
const { attestApiCoverage } = await import(`../src/api-coverage.ts`)
const { reconcileBenchmarkCoverage } = await import(
  `../src/benchmark-harvest.ts`
)
const { fitInfluenceModel, selectNextCandidates } = await import(
  `../src/influence-model.ts`
)

function sumHeapProfileBytes(node) {
  let s = node?.selfSize || 0
  if (node?.children) for (const c of node.children) s += sumHeapProfileBytes(c)
  return s
}

/**
 * A workload's contexts at size `n`. Without `fresh`, one context serves
 * every run, so caches stay warm. With `fresh` (the workload's
 * `freshCtxPerRun`), each run of a batch gets its own context, built before
 * the batch so building stays off the clock and released after it. `run`,
 * `setup` and `cleanup` are the workload's own or its twin's.
 */
/**
 * Runs `batch` from index `from` up to `to`, awaiting only a run that returns
 * a promise: a microtask per synchronous run would cost more than a fast
 * target does. Returns whether any run was awaited.
 */
async function runBatch(batch, from, to) {
  let awaited = false
  for (let j = from; j < to; j++) {
    const result = batch.run(j)
    if (typeof result?.then === `function`) {
      awaited = true
      await result
    }
  }
  return awaited
}

/**
 * The largest depth in [0, maxTry] at which a depth check's `run` neither
 * throws, fails `postCheck`, nor adds to `escapes` (uncaught errors),
 * assuming failure is monotone in depth.
 */
function bisectDepthCeiling(maxTry, probe) {
  let lo = 0
  let hi = maxTry
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (probe(mid)) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** Whether a depth check's run succeeds at depth `d` in this process. */
function probeDepth(dc, d, escapes) {
  const before = escapes.length
  try {
    const res = dc.run(d)
    if (dc.postCheck && !dc.postCheck(res)) return false
  } catch {
    return false
  }
  return escapes.length === before
}

/** The same probe in a fresh Node process with `nodeFlags`. */
function probeDepthFresh(dc, d, nodeFlags) {
  try {
    execFileSync(
      process.execPath,
      [...nodeFlags, SELF, specPath, `--depth-probe`, dc.id, String(d)],
      { stdio: `ignore`, env: { ...process.env, NODE_ENV: `production` } },
    )
    return true
  } catch {
    return false
  }
}

/**
 * A depth check's ceiling: the largest depth whose run succeeds on its own.
 * Bisection assumes independent probes, but a target that one failed probe
 * leaves broken (React's client renderer after a stack overflow) fails every
 * later probe. When depth 1 succeeded before the bisection and fails after
 * it, the check is bisected again with every probe in a fresh process.
 */
function depthCeiling(dc, escapes, nodeFlags, fresh = false) {
  const maxTry = dc.maxTry ?? 2500
  const freshCeiling = () =>
    bisectDepthCeiling(maxTry, (d) => probeDepthFresh(dc, d, nodeFlags))
  // A check already known to break its target probes only in fresh processes.
  if (fresh) return { ceiling: freshCeiling(), isolated: true }
  const probe = (d) => probeDepth(dc, d, escapes)
  const saneBefore = probe(1)
  const ceiling = bisectDepthCeiling(maxTry, probe)
  if (!saneBefore || probe(1)) return { ceiling, isolated: false }
  return { ceiling: freshCeiling(), isolated: true }
}

/**
 * Every identifier in the spec and the local modules it imports (relative
 * specifiers, followed transitively, stopping at the target's own scripts,
 * those whose path contains `targetPart`): the names the harness references.
 */
function harnessNames(entry, targetPart) {
  const names = new Set()
  const seen = new Set()
  const visit = (file) => {
    if (seen.has(file) || !existsSync(file)) return
    if (targetPart && file !== entry && file.includes(targetPart)) return
    seen.add(file)
    const text = readFileSync(file, `utf8`)
    for (const m of text.matchAll(/[A-Za-z_$][\w$]*/g)) names.add(m[0])
    for (const m of text.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
      visit(resolve(dirname(file), m[1]))
    }
  }
  visit(entry)
  return names
}

/** A source whose runs all call `fn`: how a spec's own closure measures. */
const fnSource = (fn) => ({
  chunk: Number.POSITIVE_INFINITY,
  batch: async () => ({ run: () => fn(), done: async () => {} }),
})

/**
 * A retention box holds three WeakRefs: `control` (the probe drops it
 * itself, so it must be freed, else the probe is miscalibrated), `released`
 * (the target should have let it go) and `afterUnmount` (freed once
 * `unmount()` runs).
 */
const RETENTION_SLOTS = [`control`, `released`, `afterUnmount`]
function buildRetentionBox(rc) {
  const box = rc.build()
  if (
    !RETENTION_SLOTS.every((slot) => box?.[slot] instanceof WeakRef) ||
    typeof box.unmount !== `function`
  ) {
    throw new TypeError(
      `retentionChecks.${rc.id}.build() must return WeakRefs ${RETENTION_SLOTS.join(`, `)} and unmount()`,
    )
  }
  return box
}

/** The coverage ledger of a spec's claim against a Round 0 scan.json (`--scan`). */
function coverageLedgerFor(scanArg, claim = { swept: [], deferred: [] }) {
  const scanResolved = resolve(scanArg)
  if (!existsSync(scanResolved)) {
    throw new Error(`--scan file not found: ${scanResolved}`)
  }
  const scan = JSON.parse(readFileSync(scanResolved, `utf8`))
  const expectedModes = scan.coverageChecklist?.modes ?? scan.runtimeModes ?? []
  return reconcileBenchmarkCoverage(expectedModes, claim)
}

/** The most fresh contexts alive at once. */
const FRESH_CHUNK = 64

async function contextSource(fresh, n, { run, setup, cleanup }) {
  const build = async () => (setup ? await setup(n) : n)
  const release = async (ctxs) => {
    if (cleanup) for (const c of ctxs) await cleanup(c)
  }
  if (!fresh) {
    const shared = await build()
    return {
      chunk: Number.POSITIVE_INFINITY,
      batch: async () => ({ run: () => run(shared, n), done: async () => {} }),
      close: () => release([shared]),
    }
  }
  return {
    // Fresh contexts are built at most FRESH_CHUNK at a time, so a large
    // fixture times thousands of runs without holding thousands of copies.
    chunk: FRESH_CHUNK,
    batch: async (count) => {
      const ctxs = []
      for (let i = 0; i < count; i++) ctxs.push(await build())
      return { run: (j) => run(ctxs[j], n), done: () => release(ctxs) }
    },
    close: async () => {},
  }
}

// ============================================================================
// WORKER 2: Node Phase 1 (--expose-gc: null gate, drift, wall/p95, GC-inclusive allocs, WeakRef)
// ============================================================================
if (mode === `node`) {
  const spec = (await import(pathToFileURL(specPath).href)).default
  const session = new Session()
  session.connect()
  await session.post(`HeapProfiler.enable`)

  // Pass A Node telemetry: GC minor/major pause breakdown + event-loop lag p99
  const gcSummary = { minorCount: 0, majorCount: 0, pauseMs: 0 }
  const gcObs = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      const kind = e.detail?.kind
      if (kind === 1) gcSummary.minorCount++
      else gcSummary.majorCount++
      gcSummary.pauseMs += e.duration
    }
  })
  gcObs.observe({ entryTypes: [`gc`] })
  const eld = monitorEventLoopDelay({ resolution: 10 })
  eld.enable()

  /** GC-inclusive bytes per run, for allocation hypercubes in specs. */
  async function measureAllocBytes(source, reps = 3) {
    const batch = await source.batch(Math.min(reps, source.chunk))
    await session.post(`HeapProfiler.startSampling`, HEAP_SAMPLING)
    await runBatch(batch, 0, Math.min(reps, source.chunk))
    const { profile } = await session.post(`HeapProfiler.stopSampling`)
    await batch.done()
    return Math.round(sumHeapProfileBytes(profile.head) / reps)
  }

  const HEAP_SAMPLING = {
    samplingInterval: 1024,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  }

  /** Raw GC-inclusive sampled bytes of single runs, one per sample. */
  async function sampleAllocBytes(source, reps) {
    const bytes = []
    for (let r = 0; r < reps; r++) {
      const batch = await source.batch(1)
      await session.post(`HeapProfiler.startSampling`, HEAP_SAMPLING)
      await runBatch(batch, 0, 1)
      const { profile } = await session.post(`HeapProfiler.stopSampling`)
      await batch.done()
      bytes.push(sumHeapProfileBytes(profile.head))
    }
    return bytes
  }

  /**
   * Wall time of `count` runs of `source`, built and released in chunks of
   * `source.chunk` off the clock, and whether any run was awaited.
   */
  async function timeBatch(source, count) {
    let ms = 0
    let awaited = false
    for (let done = 0; done < count;) {
      const size = Math.min(source.chunk, count - done)
      const batch = await source.batch(size)
      const t0 = process.hrtime.bigint()
      awaited = (await runBatch(batch, 0, size)) || awaited
      ms += Number(process.hrtime.bigint() - t0) / 1e6
      await batch.done()
      done += size
    }
    return { ms, awaited }
  }

  /** Harness hygiene (SKILL.md): a timed sample lasts at least 50 µs. */
  const SAMPLE_FLOOR_MS = 0.05
  /** Runs per batch aim for a batch of 0.5-8 ms (the floor, with margin). */
  const BATCH_TARGET_MS = 0.5
  const stageStart = process.hrtime.bigint()
  const nowMs = () => Number(process.hrtime.bigint() - stageStart) / 1e6
  // Kyle's prototype hygiene (gist 8a92ff4b SKILL.md:236-240): warm up once,
  // until two consecutive block medians agree within 15%, after at least
  // 50 ms or 10,000 calls (V8 tier-up); capped so a slow op cannot stall.
  const WARMUP_FLOOR_MS = 50
  const WARMUP_FLOOR_CALLS = 10_000
  const WARMUP_CAP_MS = 2_000
  // The exact two-sided signed-rank test needs 7 pairs to reach p < 0.05;
  // an unrelated workload needs only its medians.
  const UNRELATED_ROUNDS = { min: 7, max: 11 }
  const sampleBudgetMs = spec.sampleBudgetMs ?? 1_000

  /** Runs per batch, from a starting guess; every call it makes is counted. */
  async function calibrate(source, start) {
    let inner = start
    let calls = 0
    let awaited = false
    for (let step = 0; step < 24; step++) {
      const b = await timeBatch(source, inner)
      calls += inner
      awaited ||= b.awaited
      if (b.ms < BATCH_TARGET_MS && inner < 1 << 22) inner *= 4
      else if (b.ms > 16 * BATCH_TARGET_MS && inner > 1) {
        inner = Math.max(1, Math.floor(inner / 4))
      } else break
    }
    return { inner, calls, awaited }
  }

  /** The workload's one warm-up, at its first size. */
  async function warmUp(source) {
    const t0 = nowMs()
    const cal = await calibrate(source, 1)
    let calls = cal.calls
    let awaited = cal.awaited
    let prev = null
    let converged = false
    while (nowMs() - t0 < WARMUP_CAP_MS) {
      const b = await timeBatch(source, cal.inner)
      calls += cal.inner
      awaited ||= b.awaited
      const perRun = b.ms / cal.inner
      const floorMet =
        nowMs() - t0 >= WARMUP_FLOOR_MS || calls >= WARMUP_FLOOR_CALLS
      if (prev !== null && floorMet && Math.abs(perRun - prev) <= 0.15 * prev) {
        converged = true
        break
      }
      prev = perRun
      // Libraries that schedule microtasks must not fill the queue.
      await Promise.resolve()
    }
    return {
      inner: cal.inner,
      awaited,
      warmup: { ms: nowMs() - t0, calls, converged },
    }
  }

  /**
   * Raw samples of the arms of one point (design grammar FP10, O3): each
   * round times every arm once, in a rotating order, so drift and order
   * effects fall on every arm and round i of each arm forms a pair. A point
   * takes at most sampleBudgetMs but never fewer than rounds.min rounds.
   * Records each batch's wall time and start time and reduces nothing; when
   * an arm's median batch is below the 50 µs floor, its runs per batch grow
   * 4x and the point is sampled again (the discarded runs are counted).
   */
  async function sampleRounds(arms, rounds) {
    for (;;) {
      for (const arm of arms) {
        arm.batchMs = []
        arm.startMs = []
      }
      const t0 = nowMs()
      for (let r = 0; r < rounds.max; r++) {
        for (let i = 0; i < arms.length; i++) {
          const arm = arms[(i + r) % arms.length]
          const t = nowMs()
          arm.startMs.push(t)
          const batch = await timeBatch(arm.source, arm.inner)
          arm.ownMs += nowMs() - t
          arm.awaited ||= batch.awaited
          arm.batchMs.push(batch.ms)
        }
        if (r + 1 >= rounds.min && nowMs() - t0 >= sampleBudgetMs) break
      }
      const short = arms.filter(
        (a) => pct(a.batchMs, 0.5) < SAMPLE_FLOOR_MS && a.inner < 1 << 22,
      )
      if (short.length === 0) return
      for (const arm of arms) arm.probeCalls += arm.batchMs.length * arm.inner
      for (const arm of short) arm.inner *= 4
    }
  }

  // Specs measure through the samples module's summary of a raw arm.
  async function timeNodeOp(source) {
    const wu = await warmUp(source)
    const arm = {
      source,
      inner: wu.inner,
      awaited: wu.awaited,
      probeCalls: 0,
      ownMs: 0,
      batchMs: [],
      startMs: [],
    }
    await sampleRounds([arm], UNRELATED_ROUNDS)
    return analyze(`summarizeArm`, {
      batchMs: arm.batchMs,
      inner: arm.inner,
      startMs: arm.startMs,
      allocBytes: [0],
      awaited: arm.awaited,
    })
  }

  // A throwing section is recorded and the stage goes on: what was measured
  // is kept, and the run reports itself incomplete at the end.
  const sectionErrors = []
  const section = async (name, id, fn) => {
    try {
      return await fn()
    } catch (err) {
      sectionErrors.push({
        section: name,
        ...(id === undefined ? {} : { id }),
        error: `${err?.name ?? `Error`}: ${String(err?.message ?? err).slice(0, 200)}`,
      })
      return null
    }
  }

  // 1. A/A Null Gate
  const nullGate = !spec.nullGate
    ? null
    : await section(`nullGate`, undefined, async () => {
        const ng = await spec.nullGate.setup()
        for (let w = 0; w < 20; w++) {
          await ng.stepA()
          await ng.stepB()
        }
        if (global.gc) global.gc()
        const wallA = []
        const wallB = []
        const diffs = []
        for (let i = 0; i < 60; i++) {
          const t0 = process.hrtime.bigint()
          for (let r = 0; r < 5; r++) await ng.stepA()
          const a = Number(process.hrtime.bigint() - t0) / 1e6 / 5
          const t1 = process.hrtime.bigint()
          for (let r = 0; r < 5; r++) await ng.stepB()
          const b = Number(process.hrtime.bigint() - t1) / 1e6 / 5
          wallA.push(a)
          wallB.push(b)
          diffs.push(i % 2 === 0 ? a - b : b - a)
        }
        if (ng.cleanup) await ng.cleanup()
        const stat = testStationaryTwinDiff(diffs, {
          blockSize: 8,
          perms: 300,
          seed: 42,
        })
        return {
          aaRatio: Number((pct(wallB, 0.5) / pct(wallA, 0.5)).toFixed(3)),
          stationary: stat,
          pass: stat.pEdivisive >= 0.01 && stat.pCusum >= 0.01,
        }
      })

  // 2. Chained-History Drift
  const chainedDrift = !spec.chainedDrift
    ? null
    : await section(`chainedDrift`, undefined, async () => {
        const cd = await spec.chainedDrift.setup()
        for (let w = 0; w < 15; w++) {
          await cd.stepChained(w)
          await cd.stepFixed(w)
        }
        const diffs = []
        for (let k = 0; k < 60; k++) {
          const t0 = process.hrtime.bigint()
          await cd.stepChained(k)
          const dc = Number(process.hrtime.bigint() - t0) / 1e6
          const t1 = process.hrtime.bigint()
          await cd.stepFixed(k)
          const df = Number(process.hrtime.bigint() - t1) / 1e6
          diffs.push(dc - df)
        }
        if (cd.cleanup) await cd.cleanup()
        return testStationaryTwinDiff(diffs, {
          blockSize: 8,
          perms: 300,
          seed: 42,
        })
      })

  // 3. Node workloads (wall median + p95 + GC-inclusive allocs + optional reference twin)
  // Workloads joined by relations are sampled together, point by point.
  const relations = relationsOf(spec)
  const workloads = spec.nodeWorkloads ?? []
  const parent = new Map(workloads.map((w) => [w.id, w.id]))
  const root = (id) => {
    while (parent.get(id) !== id) id = parent.get(id)
    return id
  }
  for (const r of relations) {
    if (parent.has(r.a) && parent.has(r.b)) parent.set(root(r.a), root(r.b))
  }
  const components = new Map()
  for (const w of workloads) {
    const k = root(w.id)
    if (!components.has(k)) components.set(k, [])
    components.get(k).push(w)
  }
  // A relation is judged where its rounds reach this floor: the exact
  // signed-rank test's smallest p with r pairs is 2 / 2^r, and Holm over one
  // claim per relation needs it well below 0.05 / R (Kyle's prototype: >=
  // 25-30 pairs, gist SKILL.md:223-224). Related points sample up to 30
  // rounds, but every point stops at its budget once it has 7: an expensive
  // point may fall short, and the analysis judges the relation at a size
  // that reached the floor (or reports it underpowered).
  const roundsFloor = Math.max(
    7,
    Math.ceil(Math.log2(80 * Math.max(1, relations.length))),
  )
  const RELATED_ROUNDS = { min: 7, max: 30 }
  const nodeLadders = {}
  for (const members of components.values()) {
    const sampled = await section(
      `nodeWorkloads`,
      members.map((m) => m.id).join(`+`),
      async () => {
        const state = new Map(
          members.map((w) => [w.id, { inner: 1, warmup: null, points: [] }]),
        )
        const sizes = [...new Set(members.flatMap((w) => w.sizes))].sort(
          (x, y) => x - y,
        )
        for (const n of sizes) {
          const allocReps = n <= 400 ? 5 : 2
          const arms = []
          for (const w of members.filter((m) => m.sizes.includes(n))) {
            const st = state.get(w.id)
            const source = await contextSource(w.freshCtxPerRun === true, n, w)
            const arm = {
              w,
              st,
              source,
              ownMs: 0,
              probeCalls: 0,
              batchMs: [],
              startMs: [],
            }
            if (st.warmup === null) {
              const wu = await warmUp(source)
              st.warmup = wu.warmup
              arm.inner = wu.inner
              arm.awaited = wu.awaited
            } else {
              const t = nowMs()
              const c = await calibrate(source, st.inner)
              arm.ownMs += nowMs() - t
              arm.inner = c.inner
              arm.awaited = c.awaited
              arm.probeCalls = c.calls
            }
            arms.push(arm)
          }
          await sampleRounds(
            arms,
            members.length > 1 ? RELATED_ROUNDS : UNRELATED_ROUNDS,
          )
          for (const arm of arms) {
            const t = nowMs()
            arm.allocBytes = await sampleAllocBytes(arm.source, allocReps)
            arm.ownMs += nowMs() - t
            await arm.source.close()
            // The arm still does its work at this size (off the clock): a
            // run that fails verify is not a measurement of the workload.
            const wl = arm.w
            if (wl.verify) {
              const ctx = wl.setup ? await wl.setup(n) : n
              await wl.run(ctx, n)
              const verified = await wl.verify(ctx, n)
              if (wl.cleanup) await wl.cleanup(ctx)
              if (!verified) {
                throw new Error(`verify() returned false at n=${n}`)
              }
            }
            arm.st.inner = arm.inner
            arm.st.points.push({
              n,
              arm: {
                batchMs: arm.batchMs,
                inner: arm.inner,
                startMs: arm.startMs,
                allocBytes: arm.allocBytes,
                awaited: arm.awaited,
                probeCalls: arm.probeCalls,
                allocCalls: allocReps,
              },
              elapsedMs: arm.ownMs,
            })
          }
        }
        // Raw: the orchestrator's samples module summarizes it (FP10).
        return members.map((w) => [
          w.id,
          {
            desc: w.desc ?? w.id,
            cold: w.freshCtxPerRun === true,
            warmup: state.get(w.id).warmup,
            points: state.get(w.id).points,
          },
        ])
      },
    )
    for (const [id, ladder] of sampled ?? []) nodeLadders[id] = ladder
  }

  // 4. Sync-builder WeakRef retention checks
  const retention = {}
  for (const rc of spec.retentionChecks ?? []) {
    const result = await section(`retentionChecks`, rc.id, async () => {
      const box = buildRetentionBox(rc)
      await new Promise((r) => setTimeout(r, 20))
      if (global.gc) {
        global.gc()
        global.gc()
      }
      const mid = {
        controlFreed: box.control.deref() === undefined,
        releasedFreed: box.released.deref() === undefined,
      }
      box.unmount()
      await new Promise((r) => setTimeout(r, 20))
      if (global.gc) {
        global.gc()
        global.gc()
      }
      return {
        ...mid,
        freedAfterUnmount: box.afterUnmount.deref() === undefined,
      }
    })
    if (result) retention[rc.id] = result
  }

  // 5. Optional Node hypercube & alloc hypercube (so pure-Node libraries build full Atlas Phase 2 without Chromium!)
  // Specs measure with plain functions, each on the context its closure holds.
  const specMeasures = {
    timeNodeOp: (fn) => timeNodeOp(fnSource(fn)),
    measureAllocBytes: (fn, reps) => measureAllocBytes(fnSource(fn), reps),
  }
  const nodeHypercube = spec.runHypercube
    ? await section(`runHypercube`, undefined, () =>
        spec.runHypercube(specMeasures),
      )
    : null
  const allocHypercube = spec.runAllocHypercube
    ? await section(`runAllocHypercube`, undefined, () =>
        spec.runAllocHypercube(specMeasures),
      )
    : null

  // 6. Optional deterministic counters & compat probes
  const counters = spec.runCounters
    ? await section(`runCounters`, undefined, () => spec.runCounters())
    : null
  const compatProbes = spec.runCompatProbes
    ? await section(`runCompatProbes`, undefined, () => spec.runCompatProbes())
    : null

  // Stack ceilings under the normal JIT: not monotone in depth and moving
  // between runs (inlining, OSR), so the range of repeated bisections. They
  // run last: a target that a stack overflow leaves broken cannot poison
  // the sections above.
  const JIT_CEILING_RUNS = 5
  const jitStackCeilings = {}
  const jitEscapes = []
  const onJitUncaught = (err) => jitEscapes.push(err)
  process.on(`uncaughtException`, onJitUncaught)
  for (const dc of spec.depthChecks ?? []) {
    const range = await section(`jitStackCeilings`, dc.id, () => {
      const first = depthCeiling(dc, jitEscapes, [`--expose-gc`])
      const runs = [
        first,
        ...Array.from({ length: JIT_CEILING_RUNS - 1 }, () =>
          depthCeiling(dc, jitEscapes, [`--expose-gc`], first.isolated),
        ),
      ]
      const ceilings = runs.map((r) => r.ceiling)
      return {
        low: Math.min(...ceilings),
        high: Math.max(...ceilings),
        ...(runs.some((r) => r.isolated) ? { isolated: true } : {}),
      }
    })
    if (range) jitStackCeilings[dc.id] = range
  }
  process.off(`uncaughtException`, onJitUncaught)

  gcObs.disconnect()
  eld.disable()
  gcSummary.pauseMs = Number(gcSummary.pauseMs.toFixed(2))
  const eventLoopLagP99Ms = Number((eld.percentile(99) / 1e6).toFixed(3))

  await session.post(`HeapProfiler.disable`)
  session.disconnect()
  writeFileSync(
    join(outDir, `phase1-node.json`),
    JSON.stringify(
      {
        nullGate,
        chainedDrift,
        gcSummary,
        eventLoopLagP99Ms,
        nodeLadders,
        relations,
        roundsFloor,
        retention,
        jitStackCeilings,
        nodeHypercube,
        allocHypercube,
        counters,
        compatProbes,
        sectionErrors,
      },
      null,
      2,
    ),
  )
  process.exit(0)
}

// ============================================================================
// ORCHESTRATOR: spawns Pass 0 (--jitless) + Node (--expose-gc) + Chromium (prod & dev) + Phase 2!
// ============================================================================
const tStart = performance.now()
// Every pass runs the production build (SKILL.md Phase 0: one production
// bundle across passes): the workers force it, and so does the orchestrator,
// which runs --validate and Pass D and imports the target through the spec.
process.env.NODE_ENV = `production`
// The orchestrator times nothing (the workers do); it profiles (Pass D) and
// attributes. With inlining on, V8 charges an inlined target function's
// time to its caller (a spec closure): linearWork's samples fell from 88%
// to under 1%. So the orchestrator compiles without inlining, before it
// imports the target.
v8.setFlagsFromString(`--no-turbo-inlining`)
v8.setFlagsFromString(`--no-maglev-inlining`)
// Public-API coverage is measured, not declared (decision 2026-12-17): V8
// records which target functions run from here on, the spec's import
// included (a global plugin switch is called there), through validation's
// smoke runs.
const scanForValidate = flag(`--scan`, null)
const scanData =
  scanForValidate && existsSync(resolve(scanForValidate))
    ? JSON.parse(readFileSync(resolve(scanForValidate), `utf8`))
    : null
const apiSurface =
  args.includes(`--validate`) || flag(`--only`, `all`) !== `phase2`
    ? (scanData?.apiSurface ?? null)
    : null
const coverage = apiSurface ? new Session() : null
if (coverage) {
  coverage.connect()
  await coverage.post(`Profiler.enable`)
  await coverage.post(`Profiler.startPreciseCoverage`, { callCount: true })
}
const spec = (await import(pathToFileURL(specPath).href)).default
const validateOnly = args.includes(`--validate`)
const onlyStage = flag(`--only`, `all`)
const runStage = (stage) => onlyStage === `all` || onlyStage === stage

// Fast 1-point smoke validation (--validate): catches broken imports/setups/bundles in <2s!
// Validation: the smallest point of every spec section, each judged on its
// own, so one run shows every place the harness fails (A-3a). Every run
// validates first (decision 2026-12-17): a harness that fails, or a run that
// would silently drop a scan mode, stops here, before Pass 0. --validate
// stops after it; --only phase2 re-analyzes artifacts and skips it.
if (validateOnly || onlyStage !== `phase2`) {
  const checks = []
  const check = async (section, id, fn) => {
    const at = id === undefined ? { section } : { section, id }
    try {
      await fn()
      checks.push({ ...at, ok: true })
    } catch (err) {
      checks.push({
        ...at,
        ok: false,
        error: `${err?.name ?? `Error`}: ${String(err?.message ?? err).slice(0, 4000)}`,
      })
    }
  }
  const smokeWorkload = async (wl) => {
    const n = wl.sizes?.[0] ?? 10
    const ctx = wl.setup ? await wl.setup(n) : n
    await wl.run(ctx, n)
    if (wl.verify && !(await wl.verify(ctx, n))) {
      throw new Error(`verify() returned false at n=${n}`)
    }
    if (wl.cleanup) await wl.cleanup(ctx)
    if (wl.twinRun) {
      throw new Error(
        `twinRun is gone: make the other implementation its own workload (${wl.id}@impl), which relates to ${wl.id}`,
      )
    }
  }
  for (const wl of spec.pass0Workloads ?? []) {
    await check(`pass0Workloads`, wl.id, () => smokeWorkload(wl))
  }
  for (const wl of spec.nodeWorkloads ?? []) {
    await check(`nodeWorkloads`, wl.id, () => smokeWorkload(wl))
  }
  for (const rel of relationsOf(spec)) {
    await check(`relations`, rel.id, () => checkRelation(spec, rel))
  }
  for (const dc of spec.depthChecks ?? []) {
    await check(`depthChecks`, dc.id, () => {
      for (const key of [`run`, `postCheck`, `errorPathRun`, `expectError`]) {
        const fn = dc[key]
        if ((key === `run` || fn !== undefined) && typeof fn !== `function`) {
          throw new TypeError(`${key} must be a function`)
        }
      }
      // At depth 1 nothing can overflow, so an error expectError rejects is
      // the harness's own. (A swallowed error is a finding, not judged here.)
      if (dc.errorPathRun) {
        try {
          dc.errorPathRun(1)
        } catch (err) {
          if (dc.expectError && !dc.expectError(err)) {
            throw new Error(
              `errorPathRun(1) threw ${err?.name ?? `Error`}: ${err?.message ?? err}, which expectError rejects`,
            )
          }
        }
      }
    })
    // A run that fails at depth 1 gives a ceiling of 0: a finding, so a warning.
    let warning = null
    try {
      const res = typeof dc.run === `function` ? dc.run(1) : undefined
      if (typeof dc.run === `function` && dc.postCheck && !dc.postCheck(res)) {
        warning = `postCheck rejected run(1): its ceiling will be 0`
      }
    } catch (err) {
      warning = `run(1) threw ${err?.name ?? `Error`}: its ceiling will be 0`
    }
    const last = checks.at(-1)
    if (warning !== null && last.ok) last.warning = warning
  }
  for (const rc of spec.retentionChecks ?? []) {
    await check(`retentionChecks`, rc.id, () => buildRetentionBox(rc).unmount())
  }
  if (spec.nullGate) {
    await check(`nullGate`, undefined, async () => {
      const ng = await spec.nullGate.setup()
      await ng.stepA()
      await ng.stepB()
      if (ng.cleanup) await ng.cleanup()
    })
  }
  if (spec.chainedDrift) {
    await check(`chainedDrift`, undefined, async () => {
      const cd = await spec.chainedDrift.setup()
      await cd.stepChained(0)
      await cd.stepFixed(0)
      if (cd.cleanup) await cd.cleanup()
    })
  }
  if (spec.runCounters) {
    await check(`runCounters`, undefined, () => spec.runCounters())
  }
  if (spec.runCompatProbes) {
    await check(`runCompatProbes`, undefined, () => spec.runCompatProbes())
  }
  // Measures run each function once: the shapes matter here, not the numbers.
  const smokeMeasures = {
    timeNodeOp: async (fn) => {
      await fn()
      return { medianMs: 0, p95Ms: 0, innerRepeats: 1, sampleMs: 0 }
    },
    measureAllocBytes: async (fn) => {
      await fn()
      return 0
    },
  }
  if (spec.runHypercube) {
    await check(`runHypercube`, undefined, async () => {
      const cube = await spec.runHypercube(smokeMeasures)
      if (
        !Array.isArray(cube?.hypercubeCells) ||
        !Array.isArray(cube.hypercubeFlags)
      ) {
        throw new TypeError(
          `runHypercube must return hypercubeCells and hypercubeFlags arrays (Phase 2 skips it otherwise)`,
        )
      }
    })
  }
  if (spec.runAllocHypercube) {
    await check(`runAllocHypercube`, undefined, async () => {
      const cube = await spec.runAllocHypercube(smokeMeasures)
      if (!Array.isArray(cube?.cells)) {
        throw new TypeError(`runAllocHypercube must return a cells array`)
      }
    })
  }
  if (spec.activeSearch) {
    await check(`activeSearch`, undefined, async () => {
      const {
        featureNames = [],
        candidatePool = [],
        measure,
      } = spec.activeSearch
      const first = candidatePool[0]
      if (first === undefined) throw new TypeError(`candidatePool is empty`)
      const missing = featureNames.filter((f) => !(f in first))
      if (missing.length > 0) {
        throw new TypeError(`candidatePool[0] lacks features ${missing}`)
      }
      const target = await measure(first)
      if (!Number.isFinite(target)) {
        throw new TypeError(`measure() returned ${target}, not a finite number`)
      }
    })
  }
  if (typeof spec.metamorphicLaws === `function`) {
    checks.push({
      section: `metamorphicLaws`,
      ok: true,
      skipped: `needs measured artifacts`,
    })
  }
  if (spec.browserEntry) {
    await check(`browserEntry`, undefined, async () => {
      if (!existsSync(spec.browserEntry)) {
        throw new Error(`browserEntry not found: ${spec.browserEntry}`)
      }
      const reqBase = spec.repoRoot
        ? join(spec.repoRoot, `package.json`)
        : join(dirname(specPath), `package.json`)
      const esbuild = createRequire(reqBase)(`esbuild`)
      await esbuild.build({
        entryPoints: [spec.browserEntry],
        bundle: true,
        format: `iife`,
        write: false,
        nodePaths: [resolve(dirname(SELF), `../node_modules`)],
        define: { 'process.env.NODE_ENV': `"production"` },
      })
    })
  }
  if (coverage) {
    const { result } = await coverage.post(`Profiler.takePreciseCoverage`)
    await coverage.post(`Profiler.stopPreciseCoverage`)
    coverage.disconnect()
    const urlPart = spec.urlFilterSubstr ?? scanData.packageDir
    const ranFunctions = new Set()
    for (const script of result) {
      if (!script.url || (urlPart && !script.url.includes(urlPart))) continue
      for (const fn of script.functions) {
        if ((fn.ranges[0]?.count ?? 0) > 0) ranFunctions.add(fn.functionName)
      }
    }
    const referencedNames = harnessNames(specPath, urlPart)
    // The raw record, for reading and re-analysis.
    writeFileSync(
      join(outDir, `api-coverage-raw.json`),
      JSON.stringify({
        ranFunctions: [...ranFunctions].sort(),
        referencedNames: [...referencedNames].sort(),
      }),
    )
    await check(`apiCoverage`, undefined, () => {
      const ledger = attestApiCoverage({
        apis: apiSurface,
        ranFunctions,
        referencedNames,
        deferred: (spec.coverageClaim?.deferred ?? []).filter((d) =>
          d.id.startsWith(`api:`),
        ),
      })
      if (!ledger.ok) {
        throw new Error(
          `silently dropped ${JSON.stringify(ledger.silentlyDropped)}, invalid deferrals ${JSON.stringify(ledger.invalidDeferred)}: run each public API in a workload, or defer it as api:<name> with a reason`,
        )
      }
    })
  }
  if (scanForValidate) {
    await check(`coverageLedger`, undefined, () => {
      const ledger = coverageLedgerFor(scanForValidate, spec.coverageClaim)
      if (!ledger.ok) {
        throw new Error(
          `silently dropped ${JSON.stringify(ledger.silentlyDropped)}, invalid deferrals ${JSON.stringify(ledger.invalidDeferred)}`,
        )
      }
    })
  }
  const ok = checks.every((c) => c.ok)
  writeFileSync(
    join(outDir, `validate.json`),
    JSON.stringify({ ok, checks }, null, 2),
  )
  if (ok) {
    console.log(`[perf-run] validation OK: ${checks.length} sections checked`)
  } else {
    for (const c of checks.filter((x) => !x.ok)) {
      console.error(
        `[perf-run] validation FAILED ${c.section}${c.id === undefined ? `` : `.${c.id}`}: ${c.error}`,
      )
    }
    process.exit(1)
  }
  if (validateOnly) process.exit(0)
}

if (runStage(`pass0`)) {
  console.log(
    `[perf-run] 1/4 Pass 0 (--jitless V8 block slopes + stack ceilings)...`,
  )
  execFileSync(
    process.execPath,
    [`--jitless`, SELF, specPath, `--out`, outDir, `--pass0-worker`],
    {
      env: { ...process.env, NODE_ENV: `production` },
      stdio: `inherit`,
    },
  )

  // Decode Pass 0 raw coverage & resolve source maps in normal-JIT parent (zero --jitless TS issues!)
  {
    const raw = JSON.parse(readFileSync(join(outDir, `pass0-raw.json`), `utf8`))
    const sourceMapCache = new Map()
    const scriptSrcCache = new Map()
    const resolveLoc = (url, offset) => {
      const filePath = url.startsWith(`file://`) ? fileURLToPath(url) : url
      if (!scriptSrcCache.has(filePath) && existsSync(filePath)) {
        scriptSrcCache.set(filePath, readFileSync(filePath, `utf8`))
      }
      const mapPath = `${filePath}.map`
      if (!sourceMapCache.has(filePath)) {
        sourceMapCache.set(
          filePath,
          existsSync(mapPath)
            ? decodeSourceMapV3(JSON.parse(readFileSync(mapPath, `utf8`)))
            : null,
        )
      }
      return formatCoverageLocation(
        filePath,
        scriptSrcCache.get(filePath) ?? ``,
        offset,
        sourceMapCache.get(filePath),
      )
    }
    // Pass 0's fits and slopes run in the Python analysis package.
    const pass0Stats = {
      fitScalingModelsBatch: (sizes, countsList) =>
        analyze(`fitScalingModelsBatch`, sizes, countsList),
      theilSenSlope: (xs, ys) => analyze(`theilSenSlope`, xs, ys),
    }
    const pass0Results = []
    for (const wl of raw.rawWorkloads) {
      pass0Results.push(await analyzePass0Workload(wl, resolveLoc, pass0Stats))
    }
    writeFileSync(
      join(outDir, `pass0.json`),
      JSON.stringify(
        {
          pass0Results,
          stackCeilings: raw.stackCeilings,
          uncaughtEscapes: raw.uncaughtEscapes ?? [],
          sectionErrors: raw.sectionErrors ?? [],
          isolatedDepthChecks: raw.isolatedDepthChecks ?? [],
          errorPathEscapes: raw.errorPathEscapes ?? [],
        },
        null,
        2,
      ),
    )
  }
}

if (runStage(`node`)) {
  console.log(
    `[perf-run] 2/4 Phase 1 Node (--expose-gc: null gate, drift, wall/p95, allocs, WeakRef)...`,
  )
  execFileSync(
    process.execPath,
    [`--expose-gc`, SELF, specPath, `--out`, outDir, `--node-worker`],
    {
      env: { ...process.env, NODE_ENV: `production` },
      stdio: `inherit`,
    },
  )
}

let browserData = null
if (runStage(`browser`) && spec.browserEntry && existsSync(spec.browserEntry)) {
  console.log(
    `[perf-run] 3/4 Phase 1 Headless Chromium (prod + dev+DevTools, >= 4ms/sample auto-calibrated)...`,
  )
  const reqBase = spec.repoRoot
    ? join(spec.repoRoot, `package.json`)
    : join(dirname(specPath), `package.json`)
  const req = createRequire(reqBase)
  const esbuild = req(`esbuild`)
  const { chromium } = req(`playwright`)

  const prodBundle = join(outDir, `browser-prod.js`)
  const devBundle = join(outDir, `browser-dev.js`)
  const oraclesNodeModules = resolve(dirname(SELF), `../node_modules`)
  await esbuild.build({
    entryPoints: [spec.browserEntry],
    bundle: true,
    format: `iife`,
    minify: true,
    nodePaths: [oraclesNodeModules],
    define: { 'process.env.NODE_ENV': `"production"` },
    outfile: prodBundle,
  })
  if (spec.runDevMode !== false) {
    await esbuild.build({
      entryPoints: [spec.browserEntry],
      bundle: true,
      format: `iife`,
      minify: false,
      nodePaths: [oraclesNodeModules],
      define: { 'process.env.NODE_ENV': `"development"` },
      outfile: devBundle,
    })
  }

  // Built-in auto-calibrated >= 4ms/sample timing helper injected before browserEntry!
  const harnessPrelude = `
    window.__perfHarness = {
      pct(arr, q) {
        const s = [...arr].sort((a, b) => a - b);
        return s[Math.min(s.length - 1, Math.floor(s.length * q))];
      },
      timeOp(fn, warmup = 3, reps = 9) {
        for (let i = 0; i < warmup; i++) fn();
        let inner = 1;
        while (inner < 256) {
          const t0 = performance.now();
          for (let j = 0; j < inner; j++) fn();
          const dt = performance.now() - t0;
          if (dt >= 4.0) break;
          inner = dt < 0.2 ? Math.min(256, inner * 8) : Math.min(256, Math.ceil(inner * (4.5 / dt)));
        }
        const samples = [];
        for (let i = 0; i < reps; i++) {
          const t0 = performance.now();
          for (let j = 0; j < inner; j++) fn();
          samples.push((performance.now() - t0) / inner);
        }
        return {
          medianMs: Number(this.pct(samples, 0.5).toFixed(5)),
          p95Ms: Number(this.pct(samples, 0.95).toFixed(5)),
          inner,
        };
      },
    };
  `

  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    const cdp = await page.context().newCDPSession(page)
    await cdp.send(`Performance.enable`)
    const getCdpMetrics = async () => {
      const { metrics } = await cdp.send(`Performance.getMetrics`)
      const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]))
      const dom = await cdp.send(`Memory.getDOMCounters`)
      return {
        layoutCount: m.LayoutCount ?? 0,
        layoutDurationMs: Number(((m.LayoutDuration ?? 0) * 1000).toFixed(2)),
        recalcStyleCount: m.RecalcStyleCount ?? 0,
        recalcStyleDurationMs: Number(
          ((m.RecalcStyleDuration ?? 0) * 1000).toFixed(2),
        ),
        domNodes: dom.nodes,
        jsEventListeners: dom.jsEventListeners,
        documents: dom.documents,
      }
    }
    await page.setContent(`<!doctype html><html><body></body></html>`)
    await page.addScriptTag({ content: harnessPrelude })
    await page.addScriptTag({ path: prodBundle })
    await cdp.send(`HeapProfiler.collectGarbage`)
    const metricsBefore = await getCdpMetrics()
    const prod = await page.evaluate(() => window.__runPerfBrowserProd())
    await page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r())),
        ),
    )
    await cdp.send(`HeapProfiler.collectGarbage`)
    await cdp.send(`HeapProfiler.collectGarbage`)
    const metricsAfter = await getCdpMetrics()
    const browserFrameMetrics = {
      layoutCountDelta: metricsAfter.layoutCount - metricsBefore.layoutCount,
      layoutDurationMsDelta: Number(
        (
          metricsAfter.layoutDurationMs - metricsBefore.layoutDurationMs
        ).toFixed(2),
      ),
      recalcStyleCountDelta:
        metricsAfter.recalcStyleCount - metricsBefore.recalcStyleCount,
      recalcStyleDurationMsDelta: Number(
        (
          metricsAfter.recalcStyleDurationMs -
          metricsBefore.recalcStyleDurationMs
        ).toFixed(2),
      ),
      domNodesDelta: metricsAfter.domNodes - metricsBefore.domNodes,
      jsEventListenersDelta:
        metricsAfter.jsEventListeners - metricsBefore.jsEventListeners,
    }

    // Pass 2 (Observer-Isolated Browser GC-Inclusive Allocations via Playwright CDP HeapProfiler!)
    let browserAllocCells = null
    const hasAllocRunner = await page.evaluate(
      () => typeof window.__runPerfBrowserAllocCell === `function`,
    )
    if (hasAllocRunner && prod?.hypercubeCells) {
      await cdp.send(`HeapProfiler.enable`)
      browserAllocCells = []
      for (const cell of prod.hypercubeCells) {
        if (cell.status === `crash`) {
          browserAllocCells.push({
            runtime: cell.runtime,
            op: cell.op,
            flags: cell.flags,
            allocB: null,
            status: `crash`,
          })
          continue
        }
        const reps = cell.allocReps ?? 3
        await cdp.send(`HeapProfiler.startSampling`, {
          samplingInterval: 1024,
          includeObjectsCollectedByMajorGC: true,
          includeObjectsCollectedByMinorGC: true,
        })
        const ok = await page.evaluate(
          ({ c, r }) => window.__runPerfBrowserAllocCell(c, r),
          { c: cell, r: reps },
        )
        const { profile } = await cdp.send(`HeapProfiler.stopSampling`)
        const allocB = ok
          ? Math.round(sumHeapProfileBytes(profile?.head) / reps)
          : null
        browserAllocCells.push({
          runtime: cell.runtime,
          op: cell.op,
          flags: cell.flags,
          allocB,
          status: ok ? `ok` : `crash`,
        })
      }
      await cdp.send(`HeapProfiler.disable`)
    }

    let trustedClick = null
    let retainedHeap = null
    const hasClick = await page.evaluate(
      () => typeof window.__mountClickBench === `function`,
    )
    if (hasClick) {
      trustedClick = {}
      retainedHeap = {}
      const rts = await page.evaluate(
        () => window.__clickBenchRuntimes ?? [`subject`, `twin`],
      )
      for (const rt of rts) {
        await cdp.send(`HeapProfiler.collectGarbage`)
        await page.evaluate((r) => window.__mountClickBench(r), rt)
        await cdp.send(`HeapProfiler.collectGarbage`)
        await cdp.send(`HeapProfiler.collectGarbage`)
        const heapKB = await page.evaluate(() =>
          performance.memory
            ? Number((performance.memory.usedJSHeapSize / 1024).toFixed(1))
            : null,
        )
        for (let w = 0; w < 3; w++) await page.click(`#target-btn`)
        const samples = []
        for (let i = 0; i < 12; i++) {
          const before = await page.textContent(`#target-btn`)
          const t0 = performance.now()
          await page.click(`#target-btn`)
          await page.waitForFunction(
            (b) => document.querySelector(`#target-btn`)?.textContent !== b,
            before,
          )
          samples.push(performance.now() - t0)
        }
        await page.evaluate(() => window.__unmountClickBench?.())
        await cdp.send(`HeapProfiler.collectGarbage`)
        const domAfterUnmount = await page.evaluate(
          () => document.body.children.length,
        )
        trustedClick[rt] = {
          medianMs: Number(pct(samples, 0.5).toFixed(2)),
          p95Ms: Number(pct(samples, 0.95).toFixed(2)),
        }
        retainedHeap[rt] = { mountedHeapKB: heapKB, domAfterUnmount }
      }
    }
    await page.close()

    let dev = null
    if (spec.runDevMode !== false) {
      const devPage = await browser.newPage()
      await devPage.setContent(`<!doctype html><html><body></body></html>`)
      if (
        typeof spec.devInitScript === `string` &&
        spec.devInitScript.length > 0
      ) {
        await devPage.addScriptTag({ content: spec.devInitScript })
      }
      await devPage.addScriptTag({ content: harnessPrelude })
      await devPage.addScriptTag({ path: devBundle })
      dev = await devPage.evaluate(() =>
        typeof window.__runPerfBrowserDev === `function`
          ? window.__runPerfBrowserDev()
          : null,
      )
      await devPage.close()
    }
    browserData = {
      prod,
      browserFrameMetrics,
      browserAllocCells,
      dev,
      trustedClick,
      retainedHeap,
    }
  } finally {
    await browser.close()
  }
  writeFileSync(
    join(outDir, `phase1-browser.json`),
    JSON.stringify(browserData, null, 2),
  )
}

if (!runStage(`phase2`)) {
  console.log(`[perf-run] --only ${onlyStage} complete -> ${outDir}`)
  process.exit(0)
}
if (!browserData && existsSync(join(outDir, `phase1-browser.json`))) {
  browserData = JSON.parse(
    readFileSync(join(outDir, `phase1-browser.json`), `utf8`),
  )
}
console.log(
  `[perf-run] 4/4 Phase 2 (src/perf-analyzer.ts + guided active search + auto source-snippet slicing)...`,
)
const pass0 = JSON.parse(readFileSync(join(outDir, `pass0.json`), `utf8`))
// phase1-node.json holds the raw arms; the report holds their summaries.
const node1Raw = JSON.parse(
  readFileSync(join(outDir, `phase1-node.json`), `utf8`),
)
const nodeStage = await analyze(
  `summarizeNodeStage`,
  node1Raw.nodeLadders ?? {},
  node1Raw.relations ?? [],
  node1Raw.roundsFloor ?? 7,
)
const node1 = {
  ...node1Raw,
  nodeLadders: nodeStage.ladders,
  relations: nodeStage.relations,
}

// Optional Guided Active Search (Siegmund surrogate + active acquisition over candidatePool)
let activeSearchSummary = null
if (spec.activeSearch) {
  const {
    featureNames,
    candidatePool,
    measure,
    initialCount = 4,
    totalBudget = 16,
    includeInteractions = true,
    includeSquares = false,
    mode: acqMode = `combined`,
  } = spec.activeSearch
  const measuredIdx = new Set()
  const samples = []
  const step = Math.max(1, Math.floor(candidatePool.length / initialCount))
  for (
    let i = 0;
    i < candidatePool.length && samples.length < initialCount;
    i += step
  ) {
    measuredIdx.add(i)
    const features = candidatePool[i]
    samples.push({ features, target: await measure(features) })
  }
  while (
    samples.length < totalBudget &&
    measuredIdx.size < candidatePool.length
  ) {
    const model = fitInfluenceModel(samples, {
      featureNames,
      includeInteractions,
      includeSquares,
    })
    const remaining = []
    const remainingIdx = []
    for (let i = 0; i < candidatePool.length; i++) {
      if (!measuredIdx.has(i)) {
        remaining.push(candidatePool[i])
        remainingIdx.push(i)
      }
    }
    const pick = selectNextCandidates(model, remaining, {
      count: 1,
      mode: acqMode,
    })[0]
    const origIdx = remainingIdx[pick.index]
    measuredIdx.add(origIdx)
    const features = candidatePool[origIdx]
    samples.push({ features, target: await measure(features) })
  }
  const finalModel = fitInfluenceModel(samples, {
    featureNames,
    includeInteractions,
    includeSquares,
  })
  activeSearchSummary = {
    budgetUsed: samples.length,
    r2: Number(finalModel.r2.toFixed(4)),
    rmse: Number(finalModel.rmse.toFixed(4)),
    topTerms: finalModel.topTerms.slice(0, 6).map((t) => ({
      term: t.term,
      weight: Number(t.weight.toFixed(4)),
      se: Number((finalModel.standardErrors[t.term] ?? 0).toFixed(4)),
    })),
    worstResiduals: finalModel.worstResiduals.slice(0, 4).map((r) => ({
      index: r.index,
      features: samples[r.index].features,
      observed: Number(r.observed.toFixed(4)),
      predicted: Number(r.predicted.toFixed(4)),
      residual: Number(r.residual.toFixed(4)),
    })),
  }
}

// Phase 2 Atlas analysis (works for BOTH browser hypercubes AND pure-Node hypercubes, arbitrary flagNames & variant keys!)
let atlasPhase2 = null
const hcSource =
  browserData?.prod?.hypercubeCells && browserData?.prod?.hypercubeFlags
    ? browserData.prod
    : node1.nodeHypercube?.hypercubeCells && node1.nodeHypercube?.hypercubeFlags
      ? node1.nodeHypercube
      : null
if (hcSource) {
  atlasPhase2 = buildAtlasPhase2(
    hcSource,
    browserData?.browserAllocCells ?? node1.allocHypercube?.cells ?? [],
  )
}

// Compute Theil-Sen slopes for every browser ladder automatically (supports arbitrary subjectKey/twinKey!)
const browserLadders = {}
const bSubj = browserData?.prod?.subjectKey ?? `subject`
const bTwin = browserData?.prod?.twinKey ?? `twin`
for (const [kind, pair] of Object.entries(browserData?.prod?.ladders ?? {})) {
  const keys = Object.keys(pair)
  const arrA = pair[bSubj] ?? pair[keys[0]]
  const arrB = pair[bTwin] ?? pair[keys[1]]
  if (!Array.isArray(arrA) || arrA.length === 0) continue
  const xs = arrA.map((p) => Math.log(p.n))
  const bA = Number(
    (
      await analyze(
        `theilSenSlope`,
        xs,
        arrA.map((p) => Math.log(Math.max(p.medianMs, 1e-6))),
      )
    ).toFixed(2),
  )
  const bB = Array.isArray(arrB)
    ? Number(
        (
          await analyze(
            `theilSenSlope`,
            xs,
            arrB.map((p) => Math.log(Math.max(p.medianMs, 1e-6))),
          )
        ).toFixed(2),
      )
    : null
  const aLast = arrA.at(-1)
  const bLast = Array.isArray(arrB) ? (arrB.at(-1) ?? null) : null
  browserLadders[kind] = {
    bA,
    bB,
    maxN: aLast.n,
    aLast,
    bLast,
    ratio: bLast
      ? Number((aLast.medianMs / Math.max(bLast.medianMs, 1e-6)).toFixed(2))
      : null,
    points: pair,
  }
}

// Auto-slice verbatim source snippets around every super-linear & top Pass 0 hotspot!
const autoSnippets = {}
for (const r of pass0.pass0Results) {
  const top = r.topSuperLinear[0] ?? r.topLinear[0]
  if (top) {
    const sn = sliceSourceSnippet(spec.srcRoot, top.loc)
    if (sn) autoSnippets[r.id] = { ...sn, b: top.b, fnName: top.fnName }
  }
}

// Optional fail-closed coverage ledger against Round 0 scan.json (--scan <path>)
const scanArg = flag(`--scan`, null)
const coverageLedger = scanArg
  ? coverageLedgerFor(scanArg, spec.coverageClaim)
  : null

// Flag physically implausible sub-500ns timings at N>=100 (classic unflushed async setter trap!)
const suspectUnflushedAsync = findSuspectUnflushedAsync(
  node1.nodeLadders ?? {},
  browserLadders,
)

// Automatic probe self-calibration warnings (catches closure-retained WeakRefs & undrained MutationObservers!)
const probeCalibrationWarnings = findProbeCalibrationWarnings(
  node1.retention ?? {},
  node1.counters,
)

// Flag Pass 0 workloads exceeding their declared expectedMaxSlope (checks all valid fits, including b < 0.75!)
const slopeViolations = findSlopeViolations(pass0.pass0Results, autoSnippets)

// What each variant arm (a flag, plugin or option on) adds over its baseline, per element
const pairedArmDiffs = diffPairedArms(pass0.pass0Results)

// The measurement checks the runner owns: cross-instrument divergence, warmup collapse, low activity
const divergences = findDivergences(pass0.pass0Results, node1.nodeLadders ?? {})
const warmupCollapses = findWarmupCollapses(node1.nodeLadders ?? {})
const lowActivity = findLowActivity(pass0.pass0Results)

// Pass D (Auto-escalated CPU self-time attribution ONLY on flagged super-linear / slope-violation workloads!)
const flaggedIds = flaggedWorkloadIds(pass0.pass0Results, slopeViolations)
const passDCpuAttribution = []
// Pass D frames resolve through the same source maps as Pass 0 locations.
const passDSourceMaps = new Map()
const resolveCpuFrame = (url, line0, col0) => {
  if (!url) return `(native)`
  const filePath = url.startsWith(`file://`) ? fileURLToPath(url) : url
  if (!passDSourceMaps.has(filePath)) {
    const mapPath = `${filePath}.map`
    passDSourceMaps.set(
      filePath,
      existsSync(mapPath)
        ? decodeSourceMapV3(JSON.parse(readFileSync(mapPath, `utf8`)))
        : null,
    )
  }
  return formatMappedPosition(
    filePath,
    line0 + 1,
    col0 + 1,
    passDSourceMaps.get(filePath),
  )
}
/** Pass D profiles each flagged workload for this long. */
const PASS_D_BUDGET_MS = 40
const PASS_D_MAX_ITERS = 1 << 22
/** Profiler restarts cost milliseconds: a cold workload gets at most this many chunks. */
const PASS_D_MAX_COLD_CHUNKS = 32
/**
 * Frames that are not the target's: this runner, Node's internals, and,
 * when the spec names the target's scripts (urlFilterSubstr), any other
 * script, such as the spec's own closures. Native frames (no url) stay:
 * they are builtins and GC the target causes.
 */
const isHarnessUrl = (url) =>
  url === import.meta.url ||
  url.startsWith(`node:`) ||
  (Boolean(spec.urlFilterSubstr) &&
    url !== `` &&
    !url.includes(spec.urlFilterSubstr))
if (flaggedIds.size > 0 && onlyStage === `all`) {
  const allWls = [...(spec.pass0Workloads ?? []), ...(spec.nodeWorkloads ?? [])]
  const profSession = new Session()
  profSession.connect()
  await profSession.post(`Profiler.enable`)
  await profSession.post(`Profiler.setSamplingInterval`, { interval: 100 })
  for (const id of flaggedIds) {
    const wl = allWls.find((w) => w.id === id)
    if (!wl) continue
    const n = wl.sizes.at(-1)
    const cold = wl.freshCtxPerRun === true
    const source = await contextSource(cold, n, wl)
    // A shared context runs every iteration from one batch under one
    // profile. Fresh contexts come in bounded chunks: each chunk is built off
    // the profile, then profiled, and the chunks' samples merge; a cold
    // workload stops at its budget or after PASS_D_MAX_COLD_CHUNKS chunks.
    // Doubling steps between clock reads keep the clock off the profile.
    const nodes = []
    let iters = 0
    let chunks = 0
    let elapsedMs = 0
    while (
      iters < PASS_D_MAX_ITERS &&
      elapsedMs < PASS_D_BUDGET_MS &&
      (!cold || chunks < PASS_D_MAX_COLD_CHUNKS)
    ) {
      chunks++
      const size = Math.min(source.chunk, PASS_D_MAX_ITERS - iters)
      const batch = await source.batch(size)
      await profSession.post(`Profiler.start`)
      const t0 = performance.now()
      let ran = 0
      for (
        let step = 1;
        ran < size && elapsedMs + performance.now() - t0 < PASS_D_BUDGET_MS;
        step *= 2
      ) {
        const end = Math.min(size, ran + step)
        await runBatch(batch, ran, end)
        ran = end
      }
      elapsedMs += performance.now() - t0
      const { profile } = await profSession.post(`Profiler.stop`)
      for (const node of profile?.nodes ?? []) nodes.push(node)
      await batch.done()
      iters += ran
    }
    const profiledMs = Number(elapsedMs.toFixed(1))
    await source.close()
    const { totalHits, topFunctions } = summarizeCpuProfile(
      nodes,
      resolveCpuFrame,
      isHarnessUrl,
    )
    passDCpuAttribution.push({
      id,
      n,
      iters,
      cold,
      chunks,
      profiledMs,
      totalHits,
      topFunctions,
    })
  }
  await profSession.post(`Profiler.disable`)
  profSession.disconnect()
} else if (
  onlyStage === `phase2` &&
  existsSync(join(outDir, `perf-report.json`))
) {
  try {
    const prev = JSON.parse(
      readFileSync(join(outDir, `perf-report.json`), `utf8`),
    )
    if (Array.isArray(prev.passDCpuAttribution)) {
      passDCpuAttribution.push(...prev.passDCpuAttribution)
    }
  } catch {
    // ignore unreadable previous report
  }
}

// Allocation attribution: analysis of the heap profiles the Node pass
// recorded, with the Pass D frame resolver and harness filter.
const allocAttribution = {}
const heapDir = join(outDir, `heap`)
if (existsSync(heapDir)) {
  for (const file of readdirSync(heapDir)
    .filter((f) => f.endsWith(`.json`))
    .sort()) {
    const id = decodeURIComponent(file.slice(0, -5)).replace(
      /@@twin$/,
      ` (twin)`,
    )
    const profile = JSON.parse(readFileSync(join(heapDir, file), `utf8`))
    const { totalHits, topFunctions } = summarizeCpuProfile(
      flattenHeapProfile(profile.head),
      resolveCpuFrame,
      isHarnessUrl,
    )
    allocAttribution[id] = {
      sampledKB: Number((totalHits / 1024).toFixed(1)),
      topAllocators: topFunctions.map(({ fnName, loc, selfPct }) => ({
        fnName,
        loc,
        pct: selfPct,
      })),
    }
  }
}

// Optional open metamorphic law suite evaluated over all measured artifacts
const metamorphicSuite =
  typeof spec.metamorphicLaws === `function`
    ? await evaluateMetamorphicSuite(
        await spec.metamorphicLaws({
          pass0,
          node1,
          browserLadders,
          browserProbes: browserData?.prod?.probes ?? null,
          atlasPhase2,
        }),
        (xs, ys) => analyze(`theilSenSlope`, xs, ys),
      )
    : null

const report = {
  name: spec.name,
  stageMode: onlyStage,
  elapsedSec: Number(((performance.now() - tStart) / 1000).toFixed(1)),
  pass0,
  node1,
  browserLadders,
  browserFrameMetrics: browserData?.browserFrameMetrics ?? null,
  devResults: browserData?.dev ?? null,
  trustedClick: browserData?.trustedClick ?? null,
  retainedHeap: browserData?.retainedHeap ?? null,
  browserProbes: browserData?.prod?.probes ?? null,
  atlasPhase2,
  activeSearch: activeSearchSummary,
  autoSnippets,
  coverageLedger,
  suspectUnflushedAsync,
  probeCalibrationWarnings,
  slopeViolations,
  pairedArmDiffs,
  divergences,
  warmupCollapses,
  lowActivity,
  // Sections that threw in any stage: the run is incomplete.
  sectionErrors: [
    ...(pass0.sectionErrors ?? []),
    ...(node1.sectionErrors ?? []),
  ],
  passDCpuAttribution,
  allocAttribution,
  metamorphicSuite,
}

writeFileSync(join(outDir, `perf-report.json`), JSON.stringify(report, null, 2))

// Emit compact agent digest so cheap models read anomalies + snippets + all verdicts, not raw dumps!
const digest = buildPerfDigest(report)
// Compact JSON: agents read the digest, and indentation is tokens without information.
writeFileSync(join(outDir, `perf-digest.json`), JSON.stringify(digest))
console.log(
  `[perf-run] DONE in ${report.elapsedSec}s -> ${join(outDir, `perf-report.json`)}`,
)
console.log(
  JSON.stringify({
    elapsedSec: report.elapsedSec,
    pass0SuperLinear: pass0.pass0Results
      .filter((r) => r.topSuperLinear.length > 0)
      .map((r) => ({ id: r.id, top: r.topSuperLinear[0] })),
    stackCeilings: pass0.stackCeilings,
    nullGatePass: node1.nullGate?.pass ?? null,
    retention: node1.retention,
    browserLaddersCount: Object.keys(browserLadders).length,
    nodeLaddersCount: Object.keys(node1.nodeLadders).length,
    autoSnippetsCount: Object.keys(autoSnippets).length,
  }),
)

// An incomplete run keeps its report for reading, then fails (R3-4): a
// section threw, or a scan mode is neither swept nor validly deferred.
if (report.sectionErrors.length > 0) {
  console.error(
    `[perf-run] INCOMPLETE: ${report.sectionErrors.length} section(s) threw: ${JSON.stringify(report.sectionErrors)}; the report is written`,
  )
  process.exitCode = 1
}
if (coverageLedger && !coverageLedger.ok) {
  console.error(
    `[perf-run] INCOMPLETE: coverage ledger not ok (silently dropped ${JSON.stringify(coverageLedger.silentlyDropped)}, invalid deferrals ${JSON.stringify(coverageLedger.invalidDeferred)}); the report is written`,
  )
  process.exitCode = 1
}

// The analysis process ends when its input closes.
closeAnalysis()
