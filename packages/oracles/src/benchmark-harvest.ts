export type BenchmarkBacking =
  `code` | `npm-script` | `result-json` | `doc-table`

export type BenchmarkMetricFamily =
  | `wall-ms`
  | `tail-percentile`
  | `alloc-bytes`
  | `retained-heap`
  | `dom-nodes`
  | `bundle-size`
  | `build-time`
  | `fmp`
  | `cpu-profile`

export type BenchmarkRuntimeMode =
  | `node-env-dev`
  | `devtools`
  | `jsx-transform`
  | `browser-ssr`
  | `streaming`
  | `hydration`
  | `headful`
  | `cold-browser`
  | `trusted-input`
  | `cpu-throttle`

export interface BenchmarkSourceFile {
  readonly path: string
  readonly kind: `code` | `result-json` | `doc`
  readonly text: string
}

export interface HarvestedWorkload {
  readonly id: string
  readonly backing: BenchmarkBacking
  readonly location: string
  readonly sourcePath: string
}

export interface BenchmarkHarvestOptions {
  readonly excludePaths?: ReadonlyArray<string>
  readonly maxWorkloads?: number
}

export interface BenchmarkHarvestResult {
  readonly workloads: ReadonlyArray<HarvestedWorkload>
  readonly metrics: ReadonlyArray<BenchmarkMetricFamily>
  readonly modes: ReadonlyArray<BenchmarkRuntimeMode>
  readonly scannedFiles: ReadonlyArray<string>
}

export interface DeferredItem {
  readonly id: string
  readonly reason: string
}

export interface CoverageClaim {
  readonly swept: ReadonlyArray<string>
  readonly deferred: ReadonlyArray<DeferredItem>
}

export interface CoverageLedgerResult {
  readonly ok: boolean
  readonly swept: ReadonlyArray<string>
  readonly deferred: ReadonlyArray<DeferredItem>
  readonly silentlyDropped: ReadonlyArray<string>
  readonly invalidDeferred: ReadonlyArray<string>
}

const BACKING_RANK: Record<BenchmarkBacking, number> = {
  code: 0,
  'npm-script': 1,
  'result-json': 2,
  'doc-table': 3,
}

const METRIC_RULES: ReadonlyArray<readonly [BenchmarkMetricFamily, RegExp]> = [
  [`wall-ms`, /\b(?:performance\.now|hrtime|medianMs|durationMs|wallMs|ms)\b/],
  [`tail-percentile`, /\b(?:p95|p99|percentile)\b/i],
  [`alloc-bytes`, /\b(?:allocBytes|allocKB|HeapProfiler\.startSampling)\b/],
  [`retained-heap`, /\b(?:usedJSHeapSize|retainedHeap|heapUsed)\b/],
  [`dom-nodes`, /\b(?:extraDomNodes|domNodes|childNodes\.length)\b/],
  [`bundle-size`, /\b(?:gzip|brotli|size-limit|bundleSize|size:check)\b/i],
  [`build-time`, /\b(?:buildTimeMs|coldStart|production build)\b/i],
  [`fmp`, /\bfirst-meaningful-paint\b/i],
  [`cpu-profile`, /\b(?:Profiler\.start|cpuprofile|PROFILE_)\b/],
]

const MODE_RULES: ReadonlyArray<readonly [BenchmarkRuntimeMode, RegExp]> = [
  [`node-env-dev`, /NODE_ENV\s*[=:]\s*['"]?development/],
  [`devtools`, /\b(?:react-devtools|__REACT_DEVTOOLS_GLOBAL_HOOK__)\b/],
  [`jsx-transform`, /\bjsx\s*:\s*['"](?:automatic|classic)['"]/],
  [`browser-ssr`, /\brenderToString\b/],
  [`streaming`, /\b(?:renderToReadableStream|renderToPipeableStream)\b/],
  [`hydration`, /\bhydrateRoot\b/],
  [`headful`, /--headless\s*=\s*false|\bheadless\s*:\s*false\b/],
  [`cold-browser`, /\b(?:freshBrowser|launchChrome|timesToRun)\b/],
  [`trusted-input`, /\b(?:page\.click|\.click\(|trusted click)\b/],
  [`cpu-throttle`, /\b(?:cpuRate|setCPUThrottlingRate)\b/],
]

/** Script-name words that mark a benchmark script (`bench:x`, `sizeCheck`, `perf-ci`). */
const SCRIPT_WORDS = new Set([
  `bench`,
  `benches`,
  `benchmark`,
  `benchmarks`,
  `perf`,
  `performance`,
  `size`,
])
/** A literal workload name: `bench('x')`, `test("x")`, `` it(`x`) ``, `id: 'x'`, `name: 'x'`. */
const NAMED_LITERAL_RES: ReadonlyArray<RegExp> = [
  /\b(?:bench|test|it)\s*\(\s*(['"`])((?:(?!\1).)+)\1/g,
  /\b(?:id|name)\s*:\s*(['"`])((?:(?!\1).)+)\1/g,
]
/** Build-tool configuration (`rolldown.config.js`, `vite.config.ts`): plugin and entry names, never workloads. */
const TOOL_CONFIG_RE = /(?:^|\/)[^/]+\.config\.[cm]?[jt]s$/
/** `__performance_tests__/add-data.mjs`, `perf-testing/x.mjs`: a code file directly in a perf directory is one workload. */
const PERF_FILE_RE = /(?:^|\/)([^/]+)\/([^/]+)\.[cm]?[jt]sx?$/
/** One workload per `benchmarks/<name>/` directory; `_`-prefixed dirs hold shared helpers. */
const BENCH_DIR_RE = /(?:^|\/)benchmarks\/([^/_][^/]*)\/[^/]+$/
const WORKLOAD_JSON_SECTIONS = new Set([
  `throughput`,
  `interactions`,
  `calibration`,
  `benchmarks`,
  `workloads`,
  `scenarios`,
])

function normalizePath(p: string): string {
  return p.replace(/\\/g, `/`).replace(/^(?:\.\/)+/, ``)
}

/** Whether a script or directory name (`perf-ci`, `bench:browser`, `sizeCheck`, `__performance_tests__`) has a benchmark word. */
function namesBenchmark(name: string): boolean {
  return name
    .replace(/([a-z0-9])([A-Z])/g, `$1 $2`)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((word) => SCRIPT_WORDS.has(word))
}

/** Normalizes an exclude to a bare directory (`./a/b/` → `a/b`); one naming no directory is a caller error. */
function toExcludeDir(p: string): string {
  const dir = normalizePath(p).replace(/\/+$/, ``)
  if (dir.length === 0) {
    throw new RangeError(
      `excludePaths entry ${JSON.stringify(p)} names no directory`,
    )
  }
  return dir
}

/** Whether `path` is `dir` itself or lies inside it (whole path segments). */
function isWithin(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}/`)
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === `object` && v !== null && !Array.isArray(v)
}

function collectDimensions(
  text: string,
  metrics: Set<BenchmarkMetricFamily>,
  modes: Set<BenchmarkRuntimeMode>,
): void {
  for (const [metric, re] of METRIC_RULES) {
    if (re.test(text)) metrics.add(metric)
  }
  for (const [mode, re] of MODE_RULES) {
    if (re.test(text)) modes.add(mode)
  }
}

function addWorkload(
  map: Map<string, HarvestedWorkload>,
  entry: HarvestedWorkload,
): void {
  const prev = map.get(entry.id)
  if (!prev || BACKING_RANK[entry.backing] < BACKING_RANK[prev.backing]) {
    map.set(entry.id, entry)
  }
}

function harvestCodeFile(
  normPath: string,
  text: string,
  map: Map<string, HarvestedWorkload>,
): void {
  if (TOOL_CONFIG_RE.test(normPath)) return
  const fileMatch = PERF_FILE_RE.exec(normPath)
  if (fileMatch && namesBenchmark(fileMatch[1]!)) {
    addWorkload(map, {
      id: fileMatch[2]!,
      backing: `code`,
      location: `${normPath}:1`,
      sourcePath: normPath,
    })
  }
  const dirMatch = BENCH_DIR_RE.exec(normPath)
  if (dirMatch) {
    addWorkload(map, {
      id: dirMatch[1]!,
      backing: `code`,
      location: `${normPath}:1`,
      sourcePath: normPath,
    })
  }
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const loc = `${normPath}:${i + 1}`
    for (const m of line.matchAll(
      /(?:\bfunction\s+|\.)(__bench[A-Za-z0-9_]+)\b/g,
    )) {
      addWorkload(map, {
        id: m[1]!,
        backing: `code`,
        location: loc,
        sourcePath: normPath,
      })
    }
    for (const re of NAMED_LITERAL_RES) {
      for (const m of line.matchAll(re)) {
        // An interpolated template literal is computed at run time: no name.
        if (m[1] === '`' && m[2]!.includes('${')) continue
        addWorkload(map, {
          id: m[2]!,
          backing: `code`,
          location: loc,
          sourcePath: normPath,
        })
      }
    }
  }
}

function harvestResultJson(
  normPath: string,
  text: string,
  map: Map<string, HarvestedWorkload>,
  metrics: Set<BenchmarkMetricFamily>,
  modes: Set<BenchmarkRuntimeMode>,
): void {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return
  }
  if (!isPlainRecord(parsed)) return
  let found = false
  for (const [section, value] of Object.entries(parsed)) {
    if (!WORKLOAD_JSON_SECTIONS.has(section) || !isPlainRecord(value)) {
      continue
    }
    for (const key of Object.keys(value)) {
      found = true
      addWorkload(map, {
        id: key,
        backing: `result-json`,
        location: `${normPath}:${section}.${key}`,
        sourcePath: normPath,
      })
    }
  }
  if (found) collectDimensions(text, metrics, modes)
}

function harvestDocTables(
  normPath: string,
  text: string,
  map: Map<string, HarvestedWorkload>,
): void {
  const lines = text.split(/\r?\n/)
  let inTable = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim()
    if (!line.startsWith(`|`)) {
      inTable = false
      continue
    }
    if (/^\|\s*[-:]+(?:\s*\|\s*[-:]+)*\s*\|?$/.test(line)) {
      inTable = true
      continue
    }
    if (!inTable) continue
    const firstCell = line.split(`|`)[1]!.replace(/[*`]/g, ``).trim()
    if (firstCell.length > 0) {
      addWorkload(map, {
        id: firstCell,
        backing: `doc-table`,
        location: `${normPath}:${i + 1}`,
        sourcePath: normPath,
      })
    }
  }
}

export function harvestBenchmarks(
  packageScripts: Readonly<Record<string, string>>,
  files: ReadonlyArray<BenchmarkSourceFile>,
  options?: BenchmarkHarvestOptions,
): BenchmarkHarvestResult {
  const excludeDirs = (options?.excludePaths ?? []).map(toExcludeDir)
  const maxWorkloads = options?.maxWorkloads ?? Number.POSITIVE_INFINITY
  if (
    !(Number.isInteger(maxWorkloads) && maxWorkloads >= 0) &&
    maxWorkloads !== Number.POSITIVE_INFINITY
  ) {
    throw new RangeError(
      `maxWorkloads must be a non-negative integer or Infinity, got ${maxWorkloads}`,
    )
  }
  const workloadMap = new Map<string, HarvestedWorkload>()
  const metrics = new Set<BenchmarkMetricFamily>()
  const modes = new Set<BenchmarkRuntimeMode>()
  const scannedFiles: Array<string> = []

  for (const [name, cmd] of Object.entries(packageScripts)) {
    if (!namesBenchmark(name)) continue
    addWorkload(workloadMap, {
      id: `script:${name}`,
      backing: `npm-script`,
      location: `package.json:scripts.${name}`,
      sourcePath: `package.json`,
    })
    collectDimensions(`${name} ${cmd}`, metrics, modes)
  }

  const sortedFiles = [...files]
    .map((f) => ({ ...f, normPath: normalizePath(f.path) }))
    .sort((a, b) => a.normPath.localeCompare(b.normPath))

  for (const file of sortedFiles) {
    const { normPath } = file
    if (excludeDirs.some((dir) => isWithin(normPath, dir))) continue
    scannedFiles.push(normPath)
    if (file.kind === `result-json`) {
      harvestResultJson(normPath, file.text, workloadMap, metrics, modes)
    } else if (file.kind === `code`) {
      harvestCodeFile(normPath, file.text, workloadMap)
      collectDimensions(file.text, metrics, modes)
    } else {
      harvestDocTables(normPath, file.text, workloadMap)
      collectDimensions(file.text, metrics, modes)
    }
  }

  const workloads = [...workloadMap.values()]
    .sort((a, b) => {
      const d = BACKING_RANK[a.backing] - BACKING_RANK[b.backing]
      return d !== 0 ? d : a.id.localeCompare(b.id)
    })
    .slice(0, maxWorkloads)

  return {
    workloads,
    metrics: [...metrics].sort((a, b) => a.localeCompare(b)),
    modes: [...modes].sort((a, b) => a.localeCompare(b)),
    scannedFiles,
  }
}

export function reconcileBenchmarkCoverage(
  discoveredIds: ReadonlyArray<string>,
  claim: CoverageClaim,
): CoverageLedgerResult {
  const uniq = [...new Set(discoveredIds)].sort((a, b) => a.localeCompare(b))
  const sweptSet = new Set(claim.swept)
  const deferredMap = new Map<string, string>()
  for (const d of claim.deferred) deferredMap.set(d.id, d.reason)

  const swept: Array<string> = []
  const deferred: Array<DeferredItem> = []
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
    ok: silentlyDropped.length === 0 && invalidDeferred.length === 0,
    swept,
    deferred,
    silentlyDropped,
    invalidDeferred,
  }
}
