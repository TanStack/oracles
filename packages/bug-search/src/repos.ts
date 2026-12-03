/**
 * Benchmark repos. `loadBench` reads each folder of the bench directory that
 * has a manifest.json, and the answer key and live patches that belong to it
 * under the keys directory. A folder that cannot be loaded is listed as
 * failed, naming its file and field; the other repos still load.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { LiveFixes } from './live.ts'

export type Split = `train` | `test`

/** One benchmark repo, with every path the runner and scorer use. */
export interface Repo {
  name: string
  split: string
  /** A full clone with history: fix commits and HEAD come from here. */
  full: string
  /** The snapshot at the cutoff, with its dependencies installed. */
  snap: string
  /** The answer key (ANSWER-KEY.md) under the keys directory. */
  key: string
  /** The key's own repros: `<keyReproDir>/<ID>.mjs`. */
  keyReproDir: string
  tsx: boolean
  kind: string
  area: string
  hint: string
  /** Class ids the manifest marks weak or contaminated. */
  weak: Array<string>
  contaminated: Array<string>
  url: string
  cutoff: string
  setup: Array<string>
  /**
   * Shell commands run inside each fix-commit tree after `git archive`, with
   * SNAP set to the snapshot: for files the repo ignores in git but the
   * snapshot has (z-schema's generated metaschemas). Default none.
   */
  treeSetup: Array<string>
  /** Seconds one setup or tree-setup command may run (default: see setup.ts). */
  setupTimeoutSec?: number
  /**
   * Fixes written for bugs still present upstream, applied by the snapshot
   * step as commits in the full clone's live ref (see live.ts).
   */
  live?: LiveFixes
}

export interface Manifest {
  name: string
  url: string
  cutoff: string
  split: Split
  kind: string
  area: string
  hint: string
  tsx: boolean
  setup: Array<string>
  treeSetup: Array<string>
  setupTimeoutSec?: number
  weak: Array<string>
  contaminated: Array<string>
  /** The manifest's `live`: a base sha and class ids, in order. */
  live?: { base: string; fixes: Array<string> }
}

export interface BenchLoad {
  repos: Array<Repo>
  /** Each folder that did not load: its name, and the error naming its file and field. */
  failed: Array<{ name: string; error: string }>
}

/** The fields the manifest table and the README list. Any other field is an error. */
const FIELDS = new Set([
  `name`,
  `url`,
  `cutoff`,
  `split`,
  `kind`,
  `area`,
  `hint`,
  `tsx`,
  `setup`,
  `treeSetup`,
  `weak`,
  `contaminated`,
  `live`,
  `setupTimeoutSec`,
])

function fail(where: string, msg: string): never {
  throw new Error(`${where}: ${msg}`)
}

function str(where: string, o: Record<string, unknown>, k: string): string {
  const v = o[k]
  if (typeof v !== `string`) fail(where, `"${k}" must be a string`)
  return v
}

function strArray(
  where: string,
  o: Record<string, unknown>,
  k: string,
): Array<string> {
  const v = o[k]
  // An absent field is empty; a null or any other non-array is a wrong type.
  if (v === undefined) return []
  if (!Array.isArray(v) || v.some((x) => typeof x !== `string`))
    fail(where, `"${k}" must be an array of strings`)
  return v as Array<string>
}

/** Validates one manifest object; every error names the file and the field. */
function parseManifest(raw: unknown, where: string): Manifest {
  if (!raw || typeof raw !== `object` || Array.isArray(raw))
    fail(where, `not a JSON object`)
  const o = raw as Record<string, unknown>
  for (const k of Object.keys(o))
    if (!FIELDS.has(k)) fail(where, `unknown field "${k}"`)
  const cutoff = str(where, o, `cutoff`)
  if (!/^[0-9a-f]{40}$/.test(cutoff))
    fail(where, `"cutoff" must be a full 40-character sha`)
  const split = str(where, o, `split`)
  if (split !== `train` && split !== `test`)
    fail(where, `"split" must be "train" or "test"`)
  if (typeof o.tsx !== `boolean`) fail(where, `"tsx" must be a boolean`)
  if (
    o.setupTimeoutSec !== undefined &&
    (typeof o.setupTimeoutSec !== `number` ||
      !Number.isFinite(o.setupTimeoutSec) ||
      o.setupTimeoutSec <= 0)
  )
    fail(where, `"setupTimeoutSec" must be a positive number when present`)
  const ids = (k: string) => {
    const v = strArray(where, o, k)
    for (const id of v)
      if (!/^[A-Z]\d+$/.test(id))
        fail(where, `"${k}" has a bad class id "${id}"`)
    return v
  }
  let live: Manifest[`live`]
  if (o.live !== undefined) {
    const liveRaw = o.live
    if (!liveRaw || typeof liveRaw !== `object` || Array.isArray(liveRaw))
      fail(where, `"live" must be an object when present`)
    const l = liveRaw as Record<string, unknown>
    for (const k of Object.keys(l))
      if (k !== `base` && k !== `fixes`)
        fail(where, `"live" has no field "${k}"`)
    const base = str(where, l, `base`)
    if (!/^[0-9a-f]{40}$/.test(base))
      fail(where, `"live" base must be a full 40-character sha`)
    // The table lists `fixes` with `base`: a live without it is a wrong shape, not an empty chain.
    if (l.fixes === undefined) fail(where, `"live" has no field "fixes"`)
    const fixes = strArray(where, l, `fixes`)
    for (const id of fixes)
      if (!/^[A-Z]\d+$/.test(id))
        fail(where, `"live" fixes has a bad class id "${id}"`)
    if (new Set(fixes).size !== fixes.length)
      fail(where, `"live" fixes lists a class id twice`)
    live = { base, fixes }
  }
  return {
    name: str(where, o, `name`),
    url: str(where, o, `url`),
    cutoff,
    split,
    kind: str(where, o, `kind`),
    area: str(where, o, `area`),
    hint: str(where, o, `hint`),
    tsx: o.tsx,
    setup: strArray(where, o, `setup`),
    treeSetup: strArray(where, o, `treeSetup`),
    ...(o.setupTimeoutSec !== undefined
      ? { setupTimeoutSec: o.setupTimeoutSec }
      : {}),
    weak: ids(`weak`),
    contaminated: ids(`contaminated`),
    ...(live ? { live } : {}),
  }
}

/** The cache paths of a manifest repo. */
export function manifestPaths(cache: string, name: string) {
  const base = join(cache, `repos`, name)
  return {
    base,
    full: join(base, `full`),
    snap: join(base, `snap`),
    done: join(base, `snap.done.json`),
  }
}

function readManifest(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, `utf8`))
  } catch {
    fail(file, `not valid JSON`)
  }
}

/** Loads one folder: its manifest, and its live patches under the keys directory. */
function loadOne(
  file: string,
  dir: string,
  keysDir: string,
  cache: string,
): Repo {
  const m = parseManifest(readManifest(file), file)
  if (m.name !== dir)
    fail(file, `"name" is "${m.name}" but the directory is "${dir}"`)
  const p = manifestPaths(cache, m.name)
  const keys = join(keysDir, m.name)
  const live = m.live && {
    base: m.live.base,
    patches: m.live.fixes.map((id) => {
      const patch = join(keys, `live`, `${id}.patch`)
      // A missing patch fails with stat's own error, which names the file.
      if (!statSync(patch).isFile())
        fail(patch, `live fix ${id} has no patch file`)
      return { id, file: patch }
    }),
  }
  return {
    name: m.name,
    split: m.split,
    full: p.full,
    snap: p.snap,
    key: join(keys, `key`, `ANSWER-KEY.md`),
    keyReproDir: join(keys, `key`, `repro`),
    tsx: m.tsx,
    kind: m.kind,
    area: m.area,
    hint: m.hint,
    weak: m.weak,
    contaminated: m.contaminated,
    url: m.url,
    cutoff: m.cutoff,
    setup: m.setup,
    treeSetup: m.treeSetup,
    ...(m.setupTimeoutSec !== undefined
      ? { setupTimeoutSec: m.setupTimeoutSec }
      : {}),
    ...(live ? { live } : {}),
  }
}

/**
 * Every bench folder with a manifest.json, sorted by name. A folder that
 * fails is listed in `failed` and does not stop the others.
 */
export function loadBench({
  benchDir,
  keysDir,
  cache,
}: {
  benchDir: string
  keysDir: string
  cache: string
}): BenchLoad {
  const repos: Array<Repo> = []
  const failed: Array<{ name: string; error: string }> = []
  const names = existsSync(benchDir)
    ? readdirSync(benchDir)
        .filter((d) => existsSync(join(benchDir, d, `manifest.json`)))
        .sort()
    : []
  for (const dir of names) {
    try {
      repos.push(
        loadOne(join(benchDir, dir, `manifest.json`), dir, keysDir, cache),
      )
    } catch (e) {
      failed.push({ name: dir, error: (e as Error).message })
    }
  }
  return { repos, failed }
}

export function repoByName(
  source: { repos: ReadonlyArray<Repo> },
  name: string,
): Repo {
  const r = source.repos.find((x) => x.name === name)
  if (!r)
    throw new Error(
      `unknown repo "${name}" (known: ${source.repos.map((x) => x.name).join(`, `) || `none`})`,
    )
  return r
}

export function isDir(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true
}
