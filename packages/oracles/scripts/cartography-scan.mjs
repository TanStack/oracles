#!/usr/bin/env node
/**
 * Thin I/O CLI shell over `src/surface-scan.ts`, `src/authority-harvest.ts`,
 * and `src/benchmark-harvest.ts`.
 * Deterministically scans any JS/TS package or monorepo (< 500ms, $0.00):
 *  - Walks up to `.git` repoRoot so monorepo docs/benchmarks/scripts/examples/fixtures/tests/git are never missed
 *  - Reconciles ALL ESM exports subpaths vs TS/.d.ts AST (zero function invocation)
 *  - Computes exact raw/gzip/brotli bundle footprint for every dist/ export via node:zlib
 *  - Extracts modeFlags, runtimeModes, throws, globals, class fields, 9 AST red flags
 *  - Builds weighted API coupling graph + budget-constrained Louvain modularity clusters
 *  - Harvests existing benchmarks (npm scripts, code, result JSONs, doc tables) + metrics + modes
 *  - Harvests word-boundary authority refs across README/docs/tests/JSDoc/git log
 *  - Emits `cartography/.bus/scan.json` + import-safe `generators.scaffold.mjs`
 *
 * Usage:
 *   node scripts/cartography-scan.mjs <pkgDir> [--entry <relEntry>] [--out <cartographyDir>] [--max-weight 40] [--exclude oracles/,sweeps/]
 */
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brotliCompressSync, gzipSync } from 'node:zlib'
import {
  analyzeSourceText,
  buildApiCouplingGraph,
  clusterApiGraph,
  reconcileSurface,
  renderGeneratorsScaffold,
} from '../src/surface-scan.ts'
import { registerHooks } from 'node:module'

// `src/*.ts` modules import each other without an extension (bundler
// resolution); Node's type stripping needs the file name.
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
const { describeApiSurface } = await import(`../src/api-coverage.ts`)
const { findRepoRoot } = await import(`../src/repo-root.ts`)
import { harvestAuthority } from '../src/authority-harvest.ts'
import { harvestBenchmarks } from '../src/benchmark-harvest.ts'

function walkFiles(dir, skipDirs, acc = []) {
  if (!existsSync(dir)) return acc
  for (const name of readdirSync(dir)) {
    if (skipDirs.has(name) || name.startsWith(`.git`)) continue
    const full = join(dir, name)
    let st
    try {
      st = statSync(full)
    } catch {
      continue
    }
    if (st.isDirectory()) walkFiles(full, skipDirs, acc)
    else acc.push(full)
  }
  return acc
}

/** A file's text, '' for a directory, null when absent: findRepoRoot's reader. */
const readTextOrNull = (path) => {
  if (!existsSync(path)) return null
  return statSync(path).isDirectory() ? `` : readFileSync(path, `utf8`)
}

const args = process.argv.slice(2)
const pkgDir = resolve(args[0] ?? `.`)
const repoRoot = findRepoRoot(pkgDir, readTextOrNull)
const flag = (k, def) => {
  const idx = args.indexOf(k)
  return idx >= 0 ? args[idx + 1] : def
}
const maxClusterWeight = Number(flag(`--max-weight`, `40`))
const excludePaths = (flag(`--exclude`, `oracles/,sweeps/`) ?? ``)
  .split(`,`)
  .map((s) => s.trim())
  .filter(Boolean)
const outDir = flag(`--out`, null) ? resolve(flag(`--out`, ``)) : null

const t0 = performance.now()
const readJsonSafe = (p) => {
  if (!existsSync(p)) return {}
  try {
    return JSON.parse(readFileSync(p, `utf8`))
  } catch {
    return {}
  }
}
const pkgJson = readJsonSafe(join(pkgDir, `package.json`))
const rootPkgJson =
  repoRoot !== pkgDir ? readJsonSafe(join(repoRoot, `package.json`)) : {}

const skip = new Set([`node_modules`, `.git`, `coverage`, `.turbo`, `.next`])
const pkgAllFiles = walkFiles(pkgDir, skip)
const pkgRelFiles = pkgAllFiles.map((f) =>
  relative(pkgDir, f).replace(/\\/g, `/`),
)

const distFiles = pkgRelFiles.filter((f) => f.startsWith(`dist/`))
const srcTsFiles = pkgRelFiles.filter(
  (f) =>
    (f.startsWith(`src/`) || f.startsWith(`source/`)) &&
    /\.(?:tsx?|mts)$/.test(f) &&
    !/\.(?:test|spec)\./.test(f),
)
const dtsFallbackFiles =
  srcTsFiles.length > 0
    ? srcTsFiles
    : pkgRelFiles.filter(
        (f) => f.startsWith(`dist/`) && /\.(?:d\.ts|js|mjs)$/.test(f),
      )

// Resolve ESM runtime entries (all subpaths in exports, or explicit --entry; zero function invocation!)
const explicitEntry = flag(`--entry`, null)
function collectExportEntries(pkg) {
  const found = new Set()
  const addTarget = (val) => {
    if (typeof val === `string`) found.add(val.replace(/^\.\//, ``))
    else if (val && typeof val === `object`) {
      const pick = val.import?.default ?? val.import ?? val.default
      if (typeof pick === `string`) found.add(pick.replace(/^\.\//, ``))
    }
  }
  if (pkg.exports && typeof pkg.exports === `object`) {
    for (const [sub, target] of Object.entries(pkg.exports)) {
      if (sub.includes(`*`) || sub.endsWith(`.json`)) continue
      addTarget(target)
    }
  } else if (typeof pkg.exports === `string`) {
    addTarget(pkg.exports)
  }
  if (found.size === 0) {
    const fallback =
      pkg.module ?? pkg.main ?? distFiles.find((f) => f === `dist/index.js`)
    if (fallback) found.add(fallback.replace(/^\.\//, ``))
  }
  return [...found]
}
const relEntries = explicitEntry
  ? [explicitEntry]
  : collectExportEntries(pkgJson)
const absEntry = relEntries[0] ? resolve(pkgDir, relEntries[0]) : null

// Exact bundle footprint (raw, gzip, brotli) for every dist/ export via node:zlib
const bundleFootprint = []
for (const rel of relEntries) {
  const full = resolve(pkgDir, rel)
  if (!existsSync(full) || !/\.(?:m?js|cjs)$/.test(rel)) continue
  const buf = readFileSync(full)
  bundleFootprint.push({
    entry: rel,
    rawBytes: buf.length,
    gzipBytes: gzipSync(buf, { level: 9 }).length,
    brotliBytes: brotliCompressSync(buf).length,
  })
}

// Collect devDependencies across pkgDir and parent workspace roots
function collectDevDeps(dir) {
  const deps = new Set(Object.keys(pkgJson.devDependencies ?? {}))
  let cur = dir
  for (let up = 0; up < 3; up++) {
    const parent = resolve(cur, `..`)
    if (parent === cur) break
    cur = parent
    const parsed = readJsonSafe(join(cur, `package.json`))
    for (const k of Object.keys(parsed.devDependencies ?? {})) deps.add(k)
  }
  return [...deps].sort()
}

let runtimeExports = null
const exportsByEntry = {}
/** Each public export by its runtime value (merged across entries by name). */
const apiSurfaceByName = new Map()
{
  const names = new Set()
  let importedAny = false
  for (const rel of relEntries) {
    const full = resolve(pkgDir, rel)
    if (!existsSync(full)) continue
    try {
      const mod = await import(pathToFileURL(full).href)
      importedAny = true
      const entryNames = new Set()
      for (const key of Object.keys(mod)) {
        const val = mod[key]
        const exportName =
          key === `default` && typeof val === `function` && val.name
            ? val.name
            : key
        names.add(exportName)
        entryNames.add(exportName)
        if (typeof val === `function` && val.prototype) {
          for (const prop of Object.getOwnPropertyNames(val.prototype)) {
            if (prop !== `constructor` && !prop.startsWith(`_`)) {
              names.add(`${exportName}.${prop}`)
              entryNames.add(`${exportName}.${prop}`)
            }
          }
        }
      }
      exportsByEntry[rel] = [...entryNames].sort()
      for (const api of describeApiSurface(mod)) {
        const prev = apiSurfaceByName.get(api.name)
        apiSurfaceByName.set(
          api.name,
          prev
            ? {
                ...prev,
                runNames: [
                  ...new Set([...prev.runNames, ...api.runNames]),
                ].sort(),
              }
            : api,
        )
      }
    } catch {
      // ignore entry that requires a browser/host global
    }
  }
  runtimeExports = importedAny ? [...names].sort() : null
}

const astFiles = dtsFallbackFiles.map((rel) =>
  analyzeSourceText(rel, readFileSync(join(pkgDir, rel), `utf8`)),
)
// Reference twins: devDependencies the target's own README or docs name,
// such as a library it benchmarks against. No twin list is built in.
const devDependencies = collectDevDeps(pkgDir)
const docsText = [pkgDir, repoRoot]
  .flatMap((dir) =>
    [
      `README.md`,
      `readme.md`,
      `docs/performance.md`,
      `website/docs/performance.mdx`,
    ].map((f) => join(dir, f)),
  )
  .filter((f) => existsSync(f))
  .map((f) => readFileSync(f, `utf8`))
  .join(`\n`)
const referenceTwinCandidates = devDependencies.filter((dep) =>
  new RegExp(
    `(?<![\\w@/-])${dep.replace(/[.*+?^${}()|[\]\\/]/g, `\\$&`)}(?![\\w-])`,
  ).test(docsText),
)
const surface = reconcileSurface({
  runtimeExports,
  astFiles,
  distFiles,
  devDependencies,
  referenceTwinCandidates,
})

const allUnits = astFiles.flatMap((f) => f.units)
const publicSet = new Set(surface.publicApis)
const taggedUnits = allUnits.map((u) => ({
  ...u,
  exported:
    u.exported && (publicSet.has(u.id) || publicSet.has(u.id.split(`.`)[0])),
}))
const couplingEdges = buildApiCouplingGraph(taggedUnits)
const exportedApiUnits = taggedUnits.filter((u) => u.exported)
const clustering = clusterApiGraph(exportedApiUnits, couplingEdges, {
  maxClusterWeight,
})

// Collect repo-root + pkgDir files for benchmarks and authority (monorepo-aware!)
const repoDirsToScan = [
  `benchmarks`,
  `scripts`,
  `examples`,
  `fixtures`,
  `docs`,
  `tests`,
]
const repoScanFull = new Set(pkgAllFiles)
for (const rootMd of [
  `README.md`,
  `readme.md`,
  `CHANGELOG.md`,
  `ARCHITECTURE.md`,
]) {
  const full = join(repoRoot, rootMd)
  if (existsSync(full)) repoScanFull.add(full)
}
for (const d of repoDirsToScan) {
  for (const f of walkFiles(join(repoRoot, d), skip)) repoScanFull.add(f)
}

const benchmarkSources = []
const authoritySources = []
const MAX_READ_BYTES = 4 * 1024 * 1024 // guard against huge multi-MB fixtures while keeping parity JSONs

for (const full of [...repoScanFull].sort()) {
  const rel = relative(repoRoot, full).replace(/\\/g, `/`)
  let st
  try {
    st = statSync(full)
  } catch {
    continue
  }
  if (st.size > MAX_READ_BYTES) continue
  const isBenchPath =
    /(?:bench|perf|size|savings|vinext|metric)/i.test(rel) &&
    !/\.(?:png|jpg|svg|pdf|patch|lock|map)$/.test(rel)
  if (isBenchPath) {
    const text = readFileSync(full, `utf8`)
    if (/\.json$/i.test(rel)) {
      benchmarkSources.push({ path: rel, kind: `result-json`, text })
    } else if (/\.md$/i.test(rel)) {
      benchmarkSources.push({ path: rel, kind: `doc`, text })
    } else if (/\.(?:tsx?|jsx?|mjs|cjs)$/.test(rel)) {
      benchmarkSources.push({ path: rel, kind: `code`, text })
    }
  }
  if (
    /^(?:readme|changelog|architecture|docs\/|benchmarks\/).*\.md$/i.test(rel)
  ) {
    authoritySources.push({
      path: rel,
      kind: `doc`,
      text: readFileSync(full, `utf8`),
    })
  } else if (/\.(?:test|spec)\.(?:ts|tsx|js|mjs)$/.test(rel)) {
    authoritySources.push({
      path: rel,
      kind: `test`,
      text: readFileSync(full, `utf8`),
    })
  }
}

for (const rel of srcTsFiles) {
  const jsdocLines = readFileSync(join(pkgDir, rel), `utf8`)
    .split(/\r?\n/)
    .map((l) => (/^\s*(?:\/\*\*|\*|\/\/)/.test(l) ? l : ``))
    .join(`\n`)
  authoritySources.push({ path: rel, kind: `jsdoc`, text: jsdocLines })
}

let commits = []
if (existsSync(join(repoRoot, `.git`))) {
  try {
    const log = execFileSync(
      `git`,
      [
        `-C`,
        repoRoot,
        `log`,
        `-n`,
        `80`,
        `--grep=fix\\|perf\\|leak\\|bug\\|revert`,
        `-i`,
        `--format=%h\t%s`,
      ],
      // A repository with no commits makes git print to stderr: keep it quiet.
      { encoding: `utf8`, stdio: [`ignore`, `pipe`, `ignore`] },
    )
    commits = log
      .split(`\n`)
      .filter(Boolean)
      .map((line) => {
        const [hash, ...rest] = line.split(`\t`)
        return { hash, subject: rest.join(`\t`) }
      })
  } catch {
    commits = []
  }
}

const mergedScripts = {
  ...(rootPkgJson.scripts ?? {}),
  ...(pkgJson.scripts ?? {}),
}
const existingBenchmarks = harvestBenchmarks(mergedScripts, benchmarkSources, {
  excludePaths,
  maxWorkloads: 1000,
})

const symbols = [
  ...new Set([
    ...surface.publicApis.map((a) => a.split(`.`).pop()),
    ...surface.modeFlags,
  ]),
]
const authorityHits = harvestAuthority(authoritySources, symbols, commits, {
  excludePaths,
  maxRefsPerSymbol: 3,
  maxTotalRefs: 80,
  maxExcerptChars: 160,
})

const runtimeModes = [
  ...new Set([
    ...astFiles.flatMap((f) => f.runtimeModes),
    ...existingBenchmarks.modes,
  ]),
].sort()

const scan = {
  packageName: pkgJson.name ?? relative(process.cwd(), pkgDir),
  repoRoot,
  entryPath: absEntry,
  packageDir: pkgDir,
  exportsByEntry,
  // What validation attests coverage against (attestApiCoverage).
  apiSurface: [...apiSurfaceByName.values()].sort((a, z) =>
    a.name.localeCompare(z.name),
  ),
  elapsedMs: Number((performance.now() - t0).toFixed(1)),
  surface,
  bundleFootprint,
  runtimeModes,
  existingBenchmarks,
  coverageChecklist: {
    apis: surface.publicApis,
    workloads: existingBenchmarks.workloads.map((w) => w.id),
    metrics: existingBenchmarks.metrics,
    modes: runtimeModes,
  },
  totalConceptualWeight: astFiles.reduce((s, f) => s + f.conceptualWeight, 0),
  filesScanned: astFiles.length,
  redFlags: astFiles.flatMap((f) => f.redFlags),
  moduleMutableState: astFiles.flatMap((f) => f.moduleMutableState),
  hostGuards: [...new Set(astFiles.flatMap((f) => f.hostGuards))].sort(),
  couplingEdges,
  clustering,
  authorityHits,
}

if (outDir) {
  mkdirSync(join(outDir, `.bus`), { recursive: true })
  writeFileSync(
    join(outDir, `.bus`, `scan.json`),
    JSON.stringify(scan, null, 2),
  )
  const scaffold = renderGeneratorsScaffold({
    targetEntryPath: absEntry ?? ``,
    combinatorsPath: resolve(
      new URL(`../src/combinators.ts`, import.meta.url).pathname,
    ),
    cartographyPath: resolve(
      new URL(`../src/cartography.ts`, import.meta.url).pathname,
    ),
    apis: surface.publicApis,
    modeFlags: surface.modeFlags,
    declaredStates: [`cliff-size`],
    metamorphicFamilies: [`round-trip-baseline`],
  })
  writeFileSync(join(outDir, `generators.scaffold.mjs`), scaffold)
}

console.log(
  JSON.stringify({
    packageName: scan.packageName,
    elapsedMs: scan.elapsedMs,
    runtimeVerified: surface.runtimeVerified,
    filesScanned: scan.filesScanned,
    publicApis: surface.publicApis.length,
    internalOnly: surface.internalOnly.length,
    modeFlags: surface.modeFlags.length,
    runtimeModes: scan.runtimeModes,
    bundleEntries: scan.bundleFootprint.length,
    existingBenchmarks: {
      scannedFiles: existingBenchmarks.scannedFiles.length,
      workloads: existingBenchmarks.workloads.length,
      metrics: existingBenchmarks.metrics,
      modes: existingBenchmarks.modes,
    },
    commitsHarvested: commits.length,
    authorityHits: scan.authorityHits.length,
    referenceTwins: surface.referenceTwins,
  }),
)
