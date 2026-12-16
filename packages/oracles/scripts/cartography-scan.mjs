#!/usr/bin/env node
/**
 * Thin I/O CLI shell over `src/surface-scan.ts` + `src/authority-harvest.ts`.
 * Deterministically scans any JS/TS package (< 1s, $0.00):
 *  - Inspects package.json, dist/, runtime ESM exports (zero function invocation)
 *  - Runs TS AST signal & conceptual-weight extraction on all source/.d.ts files
 *  - Builds weighted API coupling graph (shared-state / direct-call / shared-helper)
 *  - Clusters APIs by budget-constrained Louvain modularity Q
 *  - Harvests word-boundary authority refs across README/docs/tests/git log
 *  - Emits `cartography/.bus/scan.json` + import-safe `generators.mjs` scaffold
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
import {
  analyzeSourceText,
  buildApiCouplingGraph,
  clusterApiGraph,
  reconcileSurface,
  renderGeneratorsScaffold,
} from '../src/surface-scan.ts'
import { harvestAuthority } from '../src/authority-harvest.ts'

function walkFiles(dir, skipDirs, acc = []) {
  if (!existsSync(dir)) return acc
  for (const name of readdirSync(dir)) {
    if (skipDirs.has(name) || name.startsWith(`.git`)) continue
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) walkFiles(full, skipDirs, acc)
    else acc.push(full)
  }
  return acc
}

const args = process.argv.slice(2)
const pkgDir = resolve(args[0] ?? `.`)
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
const pkgJsonPath = join(pkgDir, `package.json`)
const pkgJson = existsSync(pkgJsonPath)
  ? JSON.parse(readFileSync(pkgJsonPath, `utf8`))
  : {}

const skip = new Set([
  `node_modules`,
  `.git`,
  `coverage`,
  `.turbo`,
  `benchmarks`,
  `examples`,
])
const allFiles = walkFiles(pkgDir, skip)
const relFiles = allFiles.map((f) => relative(pkgDir, f).replace(/\\/g, `/`))

const distFiles = relFiles.filter((f) => f.startsWith(`dist/`))
const srcTsFiles = relFiles.filter(
  (f) =>
    (f.startsWith(`src/`) || f.startsWith(`source/`)) &&
    /\.(?:tsx?|mts)$/.test(f) &&
    !/\.(?:test|spec)\./.test(f),
)
const dtsFallbackFiles =
  srcTsFiles.length > 0
    ? srcTsFiles
    : relFiles.filter(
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

// Also collect workspace-root devDependencies (monorepos often pin reference twins like react/immer at root)
function collectDevDeps(dir) {
  const deps = new Set(Object.keys(pkgJson.devDependencies ?? {}))
  let cur = dir
  for (let up = 0; up < 3; up++) {
    const parent = resolve(cur, `..`)
    if (parent === cur) break
    cur = parent
    const pJson = join(cur, `package.json`)
    if (existsSync(pJson)) {
      try {
        const parsed = JSON.parse(readFileSync(pJson, `utf8`))
        for (const k of Object.keys(parsed.devDependencies ?? {})) deps.add(k)
      } catch {
        // ignore unreadable parent package.json
      }
    }
  }
  return [...deps].sort()
}

let runtimeExports = null
{
  const names = new Set()
  let importedAny = false
  for (const rel of relEntries) {
    const full = resolve(pkgDir, rel)
    if (!existsSync(full)) continue
    try {
      const mod = await import(pathToFileURL(full).href)
      importedAny = true
      for (const key of Object.keys(mod)) {
        const val = mod[key]
        const exportName =
          key === `default` && typeof val === `function` && val.name
            ? val.name
            : key
        names.add(exportName)
        if (typeof val === `function` && val.prototype) {
          for (const prop of Object.getOwnPropertyNames(val.prototype)) {
            if (prop !== `constructor` && !prop.startsWith(`_`)) {
              names.add(`${exportName}.${prop}`)
            }
          }
        }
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
const surface = reconcileSurface({
  runtimeExports,
  astFiles,
  distFiles,
  devDependencies: collectDevDeps(pkgDir),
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

// Harvest authority across README/docs/tests/JSDoc/git log
const authoritySources = []
for (const rel of relFiles) {
  if (/^(?:readme|changelog|architecture|docs\/).*\.md$/i.test(rel)) {
    authoritySources.push({
      path: rel,
      kind: `doc`,
      text: readFileSync(join(pkgDir, rel), `utf8`),
    })
  } else if (/\.(?:test|spec)\.(?:ts|tsx|js|mjs)$/.test(rel)) {
    authoritySources.push({
      path: rel,
      kind: `test`,
      text: readFileSync(join(pkgDir, rel), `utf8`),
    })
  } else if (srcTsFiles.includes(rel)) {
    const jsdocLines = readFileSync(join(pkgDir, rel), `utf8`)
      .split(/\r?\n/)
      .map((l) => (/^\s*(?:\/\*\*|\*|\/\/)/.test(l) ? l : ``))
      .join(`\n`)
    authoritySources.push({ path: rel, kind: `jsdoc`, text: jsdocLines })
  }
}

let commits = []
if (existsSync(join(pkgDir, `.git`))) {
  try {
    const log = execFileSync(
      `git`,
      [
        `-C`,
        pkgDir,
        `log`,
        `-n`,
        `80`,
        `--grep=fix\\|perf\\|leak\\|bug\\|revert`,
        `-i`,
        `--format=%h\t%s`,
      ],
      { encoding: `utf8` },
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

const scan = {
  packageName: pkgJson.name ?? relative(process.cwd(), pkgDir),
  entryPath: absEntry,
  elapsedMs: Number((performance.now() - t0).toFixed(1)),
  surface,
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
    totalWeight: scan.totalConceptualWeight,
    mutableGlobals: scan.moduleMutableState.length,
    redFlags: scan.redFlags.length,
    couplingEdges: scan.couplingEdges.length,
    clusters: scan.clustering.clusters.map((c) => ({
      id: c.id,
      apis: c.apis.length,
      weight: c.weight,
      sharedStates: c.sharedStates,
    })),
    crossBoundaryEdges: scan.clustering.crossBoundaryEdges.length,
    modularityQ: Number(scan.clustering.modularityQ.toFixed(3)),
    authorityHits: scan.authorityHits.length,
    referenceTwins: surface.referenceTwins,
  }),
)
