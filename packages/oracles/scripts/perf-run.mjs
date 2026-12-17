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
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { Session } from 'node:inspector/promises'
import { monitorEventLoopDelay, PerformanceObserver } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'
// Note: `.ts` modules are dynamically imported ONLY in normal-JIT workers/orchestrator
// because Node's built-in TS stripper uses WebAssembly (disabled under `--jitless`).

const args = process.argv.slice(2)
const mode = args.includes(`--pass0-worker`)
  ? `pass0`
  : args.includes(`--node-worker`)
    ? `node`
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

  await session.post(`Profiler.startPreciseCoverage`, {
    callCount: true,
    detailed: true,
  })
  for (const wl of workloads) {
    const sizes = wl.pass0Sizes ?? wl.sizes.slice(0, 4)
    const rawSnapshots = []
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
    rawWorkloads.push({
      id: wl.id,
      desc: wl.desc ?? wl.id,
      sizes,
      expectedMaxSlope: wl.expectedMaxSlope ?? null,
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
  for (const dc of spec.depthChecks ?? []) {
    let lo = 0
    let hi = dc.maxTry ?? 2500
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      let ok = true
      const beforeEsc = uncaughtEscapes.length
      try {
        const res = dc.run(mid)
        if (dc.postCheck && !dc.postCheck(res)) ok = false
      } catch {
        ok = false
      }
      if (uncaughtEscapes.length > beforeEsc) ok = false
      if (ok) lo = mid
      else hi = mid - 1
    }
    stackCeilings[dc.id] = lo
    if (typeof dc.errorPathRun === `function`) {
      const testDepth = Math.max(1, lo - (dc.nearCeilingOffset ?? 5))
      const beforeEsc = uncaughtEscapes.length
      try {
        dc.errorPathRun(testDepth)
      } catch (err) {
        errorPathEscapes.push({
          id: dc.id,
          depth: testDepth,
          errorName: err?.name ?? `Error`,
          message: String(err?.message ?? err).slice(0, 140),
        })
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
    }),
  )
  process.exit(0)
}

// Normal-JIT only: dynamically import our zero-gap TS analysis modules!
const {
  buildCoverageSnapshot,
  decodeSourceMapV3,
  fitScalingModels,
  lookupInheritedCount,
  resolveMappedLocation,
} = await import(`../src/perf-scanner-core.ts`)
const {
  classifyWarmupRegime,
  clusterCoScalingBlocks,
  dolanMoreProfile,
  evaluateMetamorphicSuite,
  fanovaPairwise,
  primBumpHunt,
  testStationaryTwinDiff,
  theilSenSlope,
} = await import(`../src/perf-analyzer.ts`)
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

  function sumBytes(node) {
    let s = node.selfSize || 0
    if (node.children) for (const c of node.children) s += sumBytes(c)
    return s
  }
  async function measureAllocBytes(fn, reps = 3) {
    await session.post(`HeapProfiler.startSampling`, {
      samplingInterval: 1024,
      includeObjectsCollectedByMajorGC: true,
      includeObjectsCollectedByMinorGC: true,
    })
    for (let i = 0; i < reps; i++) await fn()
    const { profile } = await session.post(`HeapProfiler.stopSampling`)
    return Math.round(sumBytes(profile.head) / reps)
  }

  async function timeNodeOp(fn, warmup = 4, reps = 11) {
    for (let i = 0; i < warmup; i++) await fn()
    let inner = 1
    while (inner < 1 << 22) {
      const t0 = process.hrtime.bigint()
      for (let j = 0; j < inner; j++) await fn()
      const dtMs = Number(process.hrtime.bigint() - t0) / 1e6
      if (dtMs >= 0.5) break
      inner *= 4
    }
    const samples = []
    for (let i = 0; i < reps; i++) {
      const t0 = process.hrtime.bigint()
      for (let j = 0; j < inner; j++) await fn()
      samples.push(Number(process.hrtime.bigint() - t0) / 1e6 / inner)
    }
    return {
      medianMs: Number(pct(samples, 0.5).toFixed(5)),
      p95Ms: Number(pct(samples, 0.95).toFixed(5)),
      warmupRegime: classifyWarmupRegime(samples).regime,
      innerRepeats: inner,
      sampleMs: Number((pct(samples, 0.5) * inner).toFixed(5)),
    }
  }

  // 1. A/A Null Gate
  let nullGate = null
  if (spec.nullGate) {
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
    nullGate = {
      aaRatio: Number((pct(wallB, 0.5) / pct(wallA, 0.5)).toFixed(3)),
      stationary: stat,
      pass: stat.pEdivisive >= 0.01 && stat.pCusum >= 0.01,
    }
  }

  // 2. Chained-History Drift
  let chainedDrift = null
  if (spec.chainedDrift) {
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
    chainedDrift = testStationaryTwinDiff(diffs, {
      blockSize: 8,
      perms: 300,
      seed: 42,
    })
  }

  // 3. Node workloads (wall median + p95 + GC-inclusive allocs + optional reference twin)
  const nodeLadders = {}
  for (const wl of spec.nodeWorkloads ?? []) {
    const points = []
    for (const n of wl.sizes) {
      const ctx = wl.setup ? await wl.setup(n) : n
      const wall = await timeNodeOp(() => wl.run(ctx, n))
      const allocB = await measureAllocBytes(
        () => wl.run(ctx, n),
        n <= 400 ? 5 : 2,
      )
      let twin = null
      if (wl.twinRun) {
        const tCtx = wl.twinSetup ? await wl.twinSetup(n) : n
        const tWall = await timeNodeOp(() => wl.twinRun(tCtx, n))
        const tAllocB = await measureAllocBytes(
          () => wl.twinRun(tCtx, n),
          n <= 400 ? 5 : 2,
        )
        if (wl.twinCleanup) await wl.twinCleanup(tCtx)
        twin = { ...tWall, allocKB: Number((tAllocB / 1024).toFixed(1)) }
      }
      if (wl.cleanup) await wl.cleanup(ctx)
      points.push({
        n,
        ...wall,
        allocKB: Number((allocB / 1024).toFixed(1)),
        twin,
      })
    }
    const xs = points.map((p) => Math.log(p.n))
    const bWall = Number(
      theilSenSlope(
        xs,
        points.map((p) => Math.log(Math.max(p.medianMs, 1e-6))),
      ).toFixed(2),
    )
    const bTwin = points[0]?.twin
      ? Number(
          theilSenSlope(
            xs,
            points.map((p) => Math.log(Math.max(p.twin.medianMs, 1e-6))),
          ).toFixed(2),
        )
      : null
    nodeLadders[wl.id] = {
      desc: wl.desc ?? wl.id,
      bWall,
      bTwin,
      warmupRegime: points.at(-1)?.warmupRegime ?? `flat`,
      points,
    }
  }

  // 4. Sync-builder WeakRef retention checks
  const retention = {}
  for (const rc of spec.retentionChecks ?? []) {
    const box = rc.build()
    await new Promise((r) => setTimeout(r, 20))
    if (global.gc) {
      global.gc()
      global.gc()
    }
    const mid = {
      d1Freed: box.w1.deref() === undefined,
      d2Freed: box.w2.deref() === undefined,
    }
    box.unmount()
    await new Promise((r) => setTimeout(r, 20))
    if (global.gc) {
      global.gc()
      global.gc()
    }
    retention[rc.id] = {
      ...mid,
      d3FreedAfterUnmount: box.w3.deref() === undefined,
    }
  }

  // 5. Optional Node hypercube & alloc hypercube (so pure-Node libraries build full Atlas Phase 2 without Chromium!)
  const nodeHypercube = spec.runHypercube
    ? await spec.runHypercube({ measureAllocBytes, timeNodeOp })
    : null
  let allocHypercube = null
  if (spec.runAllocHypercube) {
    allocHypercube = await spec.runAllocHypercube({ measureAllocBytes })
  }

  // 6. Optional deterministic counters & compat probes
  const counters = spec.runCounters ? await spec.runCounters() : null
  const compatProbes = spec.runCompatProbes
    ? await spec.runCompatProbes()
    : null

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
        retention,
        nodeHypercube,
        allocHypercube,
        counters,
        compatProbes,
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
const spec = (await import(pathToFileURL(specPath).href)).default
const validateOnly = args.includes(`--validate`)
const onlyStage = flag(`--only`, `all`)
const runStage = (stage) => onlyStage === `all` || onlyStage === stage

// Fast 1-point smoke validation (--validate): catches broken imports/setups/bundles in <2s!
if (validateOnly) {
  const checked = { pass0: 0, node: 0, browserBundled: false }
  for (const wl of spec.pass0Workloads ?? []) {
    const n = wl.sizes?.[0] ?? 10
    const ctx = wl.setup ? await wl.setup(n) : n
    await wl.run(ctx, n)
    if (wl.verify && !(await wl.verify(ctx, n))) {
      throw new Error(
        `--validate failed: pass0Workload "${wl.id}" verify() returned false`,
      )
    }
    if (wl.cleanup) await wl.cleanup(ctx)
    checked.pass0++
  }
  for (const wl of spec.nodeWorkloads ?? []) {
    const n = wl.sizes?.[0] ?? 10
    const ctx = wl.setup ? await wl.setup(n) : n
    await wl.run(ctx, n)
    if (wl.verify && !(await wl.verify(ctx, n))) {
      throw new Error(
        `--validate failed: nodeWorkload "${wl.id}" verify() returned false`,
      )
    }
    if (wl.cleanup) await wl.cleanup(ctx)
    checked.node++
  }
  if (spec.browserEntry && existsSync(spec.browserEntry)) {
    const reqBase = spec.repoRoot
      ? join(spec.repoRoot, `package.json`)
      : join(dirname(specPath), `package.json`)
    const req = createRequire(reqBase)
    const esbuild = req(`esbuild`)
    await esbuild.build({
      entryPoints: [spec.browserEntry],
      bundle: true,
      format: `iife`,
      write: false,
      nodePaths: [resolve(dirname(SELF), `../node_modules`)],
      define: { 'process.env.NODE_ENV': `"production"` },
    })
    checked.browserBundled = true
  }
  writeFileSync(
    join(outDir, `validate.json`),
    JSON.stringify({ ok: true, checked }, null, 2),
  )
  console.log(`[perf-run] --validate OK`, JSON.stringify(checked))
  process.exit(0)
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
      const text = scriptSrcCache.get(filePath) ?? ``
      // 1-based line and column, the convention of resolveMappedLocation and of `path:line:col`.
      let line1 = 1
      let col1 = 1
      for (let i = 0; i < Math.min(offset, text.length); i++) {
        if (text.charCodeAt(i) === 10) {
          line1++
          col1 = 1
        } else {
          col1++
        }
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
      const sm = sourceMapCache.get(filePath)
      if (sm) {
        const mapped = resolveMappedLocation(sm, line1, col1)
        if (mapped) {
          const cleanSrc = mapped.source.replace(/^(?:\.\.\/)+/, ``)
          return `${cleanSrc}:${mapped.line}:${mapped.col}`
        }
      }
      return `${filePath}:${line1}:${col1}`
    }

    const pass0Results = []
    for (const wl of raw.rawWorkloads) {
      const snapshots = wl.rawSnapshots.map((s) => buildCoverageSnapshot(s))
      const lastSnap = snapshots[snapshots.length - 1]
      const findings = []
      let maxValidFinding = null
      const seen = new Set()
      for (const [url, ranges] of lastSnap.byScript.entries()) {
        for (const r of ranges) {
          const k = `${url}|${r.start}|${r.end}|${r.fnName}`
          if (seen.has(k)) continue
          seen.add(k)
          const counts = snapshots.map((sn) =>
            lookupInheritedCount(sn, url, r.start, r.end, r.fnName),
          )
          const fit = fitScalingModels(wl.sizes, counts)
          if (fit.valid) {
            const entry = {
              b: Number(fit.b.toFixed(3)),
              bHi: Number(fit.bHi.toFixed(3)),
              r2: Number(fit.r2.toFixed(4)),
              counts,
              fnName: r.fnName,
              loc: resolveLoc(url, r.start),
            }
            if (
              !maxValidFinding ||
              entry.b > maxValidFinding.b ||
              (entry.b === maxValidFinding.b &&
                (entry.counts.at(-1) ?? 0) >
                  (maxValidFinding.counts.at(-1) ?? 0))
            ) {
              maxValidFinding = entry
            }
            if (fit.b >= 0.75) {
              findings.push(entry)
            }
          }
        }
      }
      findings.sort((a, b) => b.b - a.b || b.counts.at(-1) - a.counts.at(-1))
      pass0Results.push({
        id: wl.id,
        desc: wl.desc,
        sizes: wl.sizes,
        expectedMaxSlope: wl.expectedMaxSlope ?? null,
        maxObserved: maxValidFinding,
        totalHits: snapshots.map((s) => s.totalHits),
        topSuperLinear: findings.filter((f) => f.b >= 1.35).slice(0, 5),
        topLogLinear: findings
          .filter((f) => f.b >= 1.12 && f.b < 1.35)
          .slice(0, 5),
        topLinear: findings.filter((f) => f.b < 1.12).slice(0, 5),
        blockClusters: clusterCoScalingBlocks(
          findings.map((f) => ({
            loc: f.loc,
            fnName: f.fnName,
            b: f.b,
            maxCount: f.counts.at(-1) ?? 0,
          })),
        ).slice(0, 6),
      })
    }
    writeFileSync(
      join(outDir, `pass0.json`),
      JSON.stringify(
        {
          pass0Results,
          stackCeilings: raw.stackCeilings,
          uncaughtEscapes: raw.uncaughtEscapes ?? [],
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
const node1 = JSON.parse(readFileSync(join(outDir, `phase1-node.json`), `utf8`))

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
  const { hypercubeFlags, ops, hypercubeCells } = hcSource
  const flagNames = Object.keys(hypercubeFlags[0] ?? {})
  const factorNames = [`op`, ...flagNames]
  const runtimeKeys = [...new Set(hypercubeCells.map((c) => c.runtime))]
  const subjectKey = hcSource.subjectKey ?? runtimeKeys[0] ?? `subject`
  const twinKey = hcSource.twinKey ?? runtimeKeys[1] ?? `twin`
  const cellKey = (runtime, op, flags) =>
    `${runtime}|${op}|${flagNames.map((f) => String(flags[f])).join(`|`)}`

  const byKey = new Map()
  for (const c of hypercubeCells) {
    byKey.set(cellKey(c.runtime, c.op, c.flags), c)
  }
  const allocByKey = new Map()
  const allocSource =
    browserData?.browserAllocCells ?? node1.allocHypercube?.cells ?? []
  for (const c of allocSource) {
    allocByKey.set(cellKey(c.runtime, c.op, c.flags), c)
  }

  const hypercubeMatrix = []
  const fanovaCells = []
  const primCells = []
  const dmWallCells = []
  const dmAllocCells = []

  for (const op of ops) {
    const row = { op, cols: [] }
    for (const flags of hypercubeFlags) {
      const kA = cellKey(subjectKey, op, flags)
      const kB = cellKey(twinKey, op, flags)
      const chA = byKey.get(kA)
      const chB = byKey.get(kB)
      const alA = allocByKey.get(kA)
      const alB = allocByKey.get(kB)
      const wallRatio =
        chA?.status === `ok` && chB?.status === `ok`
          ? Number((chA.medianMs / Math.max(chB.medianMs, 0.001)).toFixed(2))
          : null
      const allocRatio =
        alA?.status === `ok` && alB?.status === `ok`
          ? Number((alA.allocB / Math.max(alB.allocB, 1)).toFixed(2))
          : null
      const factorObj = { op }
      for (const f of flagNames) factorObj[f] = flags[f]
      row.cols.push({
        flags,
        subjectStatus: chA?.status ?? `missing`,
        twinStatus: chB?.status ?? `missing`,
        subjectWallMs: chA?.medianMs ?? null,
        twinWallMs: chB?.medianMs ?? null,
        wallRatio,
        subjectAllocKB:
          alA?.allocB != null ? Number((alA.allocB / 1024).toFixed(1)) : null,
        twinAllocKB:
          alB?.allocB != null ? Number((alB.allocB / 1024).toFixed(1)) : null,
        allocRatio,
      })
      primCells.push({
        factors: factorObj,
        crashed: chA?.status === `crash`,
        value: wallRatio ?? 1,
      })
      if (chA?.status === `ok` && wallRatio !== null) {
        fanovaCells.push({
          factors: factorObj,
          value: Math.log2(Math.max(wallRatio, 0.01)),
        })
      }
      dmWallCells.push({
        costs: {
          [subjectKey]:
            chA?.status === `ok` ? Math.max(chA.medianMs, 0.001) : null,
          [twinKey]:
            chB?.status === `ok` ? Math.max(chB.medianMs, 0.001) : null,
        },
      })
      if (alA && alB) {
        dmAllocCells.push({
          costs: {
            [subjectKey]:
              alA.allocB != null ? Math.max(alA.allocB / 1024, 0.1) : null,
            [twinKey]:
              alB.allocB != null ? Math.max(alB.allocB / 1024, 0.1) : null,
          },
        })
      }
    }
    hypercubeMatrix.push(row)
  }

  const taus = [1.0, 1.1, 1.25, 1.5, 2.0, 3.0, 5.0, 10.0]
  atlasPhase2 = {
    subjectKey,
    twinKey,
    flagNames,
    hypercubeFlags,
    hypercubeMatrix,
    fanovaWall: fanovaPairwise(fanovaCells, factorNames),
    prim: {
      crashBox: primBumpHunt(primCells, (c) => c.crashed, factorNames),
      slowBox: primBumpHunt(
        primCells.filter((c) => !c.crashed),
        (c) => c.value >= 1.75,
        factorNames,
      ),
      winBox: primBumpHunt(
        primCells.filter((c) => !c.crashed),
        (c) => c.value <= 0.5,
        factorNames,
      ),
    },
    dolanMore: {
      subjectKey,
      twinKey,
      wall: dolanMoreProfile([subjectKey, twinKey], dmWallCells, taus),
      alloc:
        dmAllocCells.length > 0
          ? dolanMoreProfile([subjectKey, twinKey], dmAllocCells, taus)
          : null,
    },
    regimeGrid: hcSource.regimeGrid ?? [],
  }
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
    theilSenSlope(
      xs,
      arrA.map((p) => Math.log(Math.max(p.medianMs, 1e-6))),
    ).toFixed(2),
  )
  const bB = Array.isArray(arrB)
    ? Number(
        theilSenSlope(
          xs,
          arrB.map((p) => Math.log(Math.max(p.medianMs, 1e-6))),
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
let coverageLedger = null
if (scanArg) {
  const scanResolved = resolve(scanArg)
  if (!existsSync(scanResolved)) {
    throw new Error(`--scan file not found: ${scanResolved}`)
  }
  const scan = JSON.parse(readFileSync(scanResolved, `utf8`))
  const expectedModes = scan.coverageChecklist?.modes ?? scan.runtimeModes ?? []
  const claim = spec.coverageClaim ?? { swept: [], deferred: [] }
  coverageLedger = reconcileBenchmarkCoverage(expectedModes, claim)
}

// Flag physically implausible sub-500ns timings at N>=100 (classic unflushed async setter trap!)
const suspectUnflushedAsync = []
for (const [id, ladder] of Object.entries(node1.nodeLadders ?? {})) {
  const last = ladder.points?.at(-1)
  if (last && last.n >= 100 && last.medianMs < 0.0005) {
    suspectUnflushedAsync.push({
      id,
      env: `node`,
      n: last.n,
      medianMs: last.medianMs,
    })
  }
}
for (const [id, ladder] of Object.entries(browserLadders)) {
  const last = ladder.aLast
  if (last && ladder.maxN >= 100 && last.medianMs < 0.0005) {
    suspectUnflushedAsync.push({
      id,
      env: `browser`,
      n: ladder.maxN,
      medianMs: last.medianMs,
    })
  }
}

// Automatic probe self-calibration warnings (catches closure-retained WeakRefs & undrained MutationObservers!)
const probeCalibrationWarnings = []
for (const [id, r] of Object.entries(node1.retention ?? {})) {
  if (r && r.d1Freed === false) {
    probeCalibrationWarnings.push(
      `retentionChecks.${id}: d1Freed is false (probe closure likely retained a strong ref to d1)`,
    )
  }
}
if (node1.counters && typeof node1.counters === `object`) {
  for (const [k, v] of Object.entries(node1.counters)) {
    if (/mutation/i.test(k) && v === 0) {
      probeCalibrationWarnings.push(
        `runCounters.${k} === 0 (call mo.takeRecords() synchronously before mo.disconnect())`,
      )
    }
  }
}

// Flag Pass 0 workloads exceeding their declared expectedMaxSlope (checks all valid fits, including b < 0.75!)
const slopeViolations = []
for (const r of pass0.pass0Results) {
  if (typeof r.expectedMaxSlope !== `number`) continue
  const top =
    r.maxObserved ??
    r.topSuperLinear[0] ??
    r.topLogLinear?.[0] ??
    r.topLinear[0]
  if (top && top.b > r.expectedMaxSlope) {
    slopeViolations.push({
      id: r.id,
      maxAllowed: r.expectedMaxSlope,
      observedSlope: top.b,
      fnName: top.fnName,
      loc: top.loc,
      counts: top.counts,
      snippet: autoSnippets[r.id] ?? null,
    })
  }
}

// Pass D (Auto-escalated CPU self-time attribution ONLY on flagged super-linear / slope-violation workloads!)
const flaggedIds = new Set([
  ...pass0.pass0Results
    .filter((r) => r.topSuperLinear.length > 0)
    .map((r) => r.id),
  ...slopeViolations.map((v) => v.id),
])
const passDCpuAttribution = []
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
    const ctx = wl.setup ? await wl.setup(n) : n
    await profSession.post(`Profiler.start`)
    const t0 = performance.now()
    let iters = 0
    while (performance.now() - t0 < 40 && iters < 2000) {
      await wl.run(ctx, n)
      iters++
    }
    const { profile } = await profSession.post(`Profiler.stop`)
    if (wl.cleanup) await wl.cleanup(ctx)
    const byFn = new Map()
    let totalHits = 0
    for (const node of profile?.nodes ?? []) {
      const hits = node.hitCount ?? 0
      if (hits <= 0) continue
      totalHits += hits
      const cf = node.callFrame
      const key = `${cf.functionName || `(anon)`}|${cf.url || `(native)`}|${(cf.lineNumber ?? 0) + 1}`
      byFn.set(key, (byFn.get(key) ?? 0) + hits)
    }
    const topFunctions = [...byFn.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([k, hits]) => {
        const [fnName, url, line] = k.split(`|`)
        return {
          fnName,
          url,
          line: Number(line),
          selfPct:
            totalHits > 0 ? Number(((hits / totalHits) * 100).toFixed(1)) : 0,
        }
      })
    passDCpuAttribution.push({ id, n, iters, totalHits, topFunctions })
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

// Optional open metamorphic law suite evaluated over all measured artifacts
const metamorphicSuite =
  typeof spec.metamorphicLaws === `function`
    ? evaluateMetamorphicSuite(
        await spec.metamorphicLaws({
          pass0,
          node1,
          browserLadders,
          browserProbes: browserData?.prod?.probes ?? null,
          atlasPhase2,
        }),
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
  passDCpuAttribution,
  metamorphicSuite,
}

writeFileSync(join(outDir, `perf-report.json`), JSON.stringify(report, null, 2))

// Emit compact agent digest so cheap models read anomalies + snippets + all verdicts, not raw dumps!
const digest = {
  name: report.name,
  elapsedSec: report.elapsedSec,
  nullGate: node1.nullGate,
  chainedDrift: node1.chainedDrift,
  gcSummary: node1.gcSummary,
  eventLoopLagP99Ms: node1.eventLoopLagP99Ms,
  browserFrameMetrics: report.browserFrameMetrics,
  stackCeilings: pass0.stackCeilings,
  uncaughtEscapes: pass0.uncaughtEscapes ?? [],
  errorPathEscapes: pass0.errorPathEscapes ?? [],
  retention: node1.retention,
  coverageLedger,
  suspectUnflushedAsync,
  probeCalibrationWarnings,
  slopeViolations,
  passDCpuAttribution,
  metamorphicSuite,
  counters: node1.counters,
  compatProbes: node1.compatProbes,
  browserProbes: report.browserProbes,
  trustedClick: report.trustedClick,
  retainedHeap: report.retainedHeap,
  devResults: report.devResults,
  superLinearClusters: pass0.pass0Results
    .filter((r) => r.topSuperLinear.length > 0)
    .map((r) => ({
      id: r.id,
      topCluster: r.blockClusters[0] ?? null,
      snippet: autoSnippets[r.id] ?? null,
    })),
  logLinearClusters: pass0.pass0Results
    .filter(
      (r) => r.topSuperLinear.length === 0 && (r.topLogLinear?.length ?? 0) > 0,
    )
    .map((r) => ({
      id: r.id,
      top: r.topLogLinear[0] ?? null,
      snippet: autoSnippets[r.id] ?? null,
    })),
  topLinearClusters: pass0.pass0Results
    .filter((r) => r.topSuperLinear.length === 0 && r.blockClusters.length > 0)
    .map((r) => ({
      id: r.id,
      totalHits: r.totalHits,
      topCluster: r.blockClusters[0] ?? null,
      snippet: autoSnippets[r.id] ?? null,
    })),
  nodeLadderVerdicts: Object.fromEntries(
    Object.entries(node1.nodeLadders).map(([k, v]) => {
      const last = v.points.at(-1)
      return [
        k,
        {
          desc: v.desc,
          bWall: v.bWall,
          bTwin: v.bTwin,
          warmupRegime: v.warmupRegime,
          maxN: last?.n ?? null,
          lastMs: last?.medianMs ?? null,
          lastP95Ms: last?.p95Ms ?? null,
          lastAllocKB: last?.allocKB ?? null,
          twinMs: last?.twin?.medianMs ?? null,
          twinAllocKB: last?.twin?.allocKB ?? null,
        },
      ]
    }),
  ),
  browserLadderVerdicts: Object.fromEntries(
    Object.entries(browserLadders).map(([k, v]) => [
      k,
      {
        maxN: v.maxN,
        bA: v.bA,
        bB: v.bB,
        aMs: v.aLast?.medianMs ?? null,
        aP95Ms: v.aLast?.p95Ms ?? null,
        bMs: v.bLast?.medianMs ?? null,
        ratio: v.ratio,
      },
    ]),
  ),
  primBoxes: atlasPhase2?.prim ?? null,
  topFanova: atlasPhase2?.fanovaWall ?? null,
  dolanMore: atlasPhase2?.dolanMore ?? null,
  activeSearch: activeSearchSummary,
}
writeFileSync(join(outDir, `perf-digest.json`), JSON.stringify(digest, null, 2))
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
