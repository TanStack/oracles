/**
 * This oracle owns the bench loader's promises: which bench folders become
 * repos, which fail alone and why, where the cache and the keys live, and
 * which environment knobs are accepted. It owns `src/repos.ts#loadBench`,
 * `src/config.ts#cacheDir`, `src/config.ts#keysDir`, and
 * `src/config.ts#knobsFromEnv`.
 *
 * ```ts
 * loadBench({ benchDir, keysDir, cache }) // → repo `alpha` (its cutoff, its split); a folder whose manifest breaks, listed as failed with its file and field
 * loadBench({ benchDir, keysDir, cache }) // → `alpha` is not loaded, `beta` is, when alpha's live patch is missing
 * cacheDir(undefined, { HOME: '/home/u' }) // → '/home/u/.cache/bug-search'
 * keysDir('build/keys', {}) // → the resolved path of build/keys, taken literally
 * knobsFromEnv({ AR_JUDGE_PARALLEL: '1e3' }) // → throws, naming AR_JUDGE_PARALLEL
 * ```
 *
 * Why is a manifest with a misspelled field a failure and not an ignored
 * key? Because the scorer would then run with the default the author meant
 * to change, and nothing reports it. A loader that checks only the cutoff
 * passes every well-formed manifest and misses that one.
 *
 * Laws. For every bench folder with a manifest.json, loading gives a repo
 * named after the folder, with a 40-character lowercase-hex cutoff and split
 * train or test, or fails naming the file and the field (manifest). For every
 * manifest with a field the table doesn't list, loading fails and names that
 * field (unknown field). For every bench, a repo whose manifest or live
 * patches are invalid fails by itself, and the other repos still load (one
 * repo fails alone). For every path the runner reads or writes, the cache is
 * the first of --cache, BUG_SEARCH_CACHE, $XDG_CACHE_HOME/bug-search, and
 * ~/.cache/bug-search that is set, the keys are the first of --keys and
 * BUG_SEARCH_KEYS and ~/.local/share/bug-search/keys, and a repo's key,
 * repro folder and live patches sit under the keys folder, all taken
 * literally (paths). For every remaining environment knob, its value is a
 * positive integer written in digits, or the run fails naming the knob
 * (knobs).
 *
 * How the oracle knows. Each history is a set of bench folders, each with a
 * manifest that is the valid base plus at most one edited field, and some
 * live patches that may be missing. The model decides validity from the
 * documented field table (adding-a-benchmark.md, and README for the optional
 * fields) and predicts each folder's outcome. The driver writes the folders
 * into a temporary bench and keys directory, calls the loader, and records
 * what it returns. Path and knob histories are strings and environments,
 * and the model is the path rule written out, not the code that resolves it.
 *
 * Limits. Knobs and paths are checked as written: an empty value counts as
 * unset, as production has always done, which is not a decided rule. A path
 * is taken literally, so `~` is not expanded and a relative path is resolved
 * against the working directory. An XDG_CACHE_HOME that is relative is taken
 * as written, which the XDG specification does not allow; the specification's
 * rule is not decided here. Knob values are generated up to six digits, so a
 * value beyond the safe integer range is not checked. A key line's files are
 * the key oracle's (`bench-key.oracle.property.test.ts`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import * as config from '../../src/config.ts'
import * as repos from '../../src/repos.ts'
import type { Observation, Verdict } from '@tanstack/oracles'

const CUTOFF = `0123456789abcdef0123456789abcdef01234567`
const FOLDERS = [`alpha`, `beta`, `gamma`]
// The fields the documented table lists, with the required ones first.
const REQUIRED = [
  `name`,
  `url`,
  `cutoff`,
  `split`,
  `kind`,
  `area`,
  `hint`,
  `tsx`,
]
const DOCUMENTED = [
  ...REQUIRED,
  `setup`,
  `treeSetup`,
  `weak`,
  `contaminated`,
  `live`,
  `setupTimeoutSec`,
]
const UNKNOWN = [
  `package`,
  `buildOutputs`,
  `bogus`,
  `Cutoff`,
  `notes`,
  `concurrency`,
]
const ALL_FIELDS = [...DOCUMENTED, ...UNKNOWN]
const SHA = /^[0-9a-f]{40}$/
const KEY_ID = /^[A-Z][0-9]+$/

/** An edit's value: absent (the field is removed), a JSON value, or Infinity (written as 1e999, which JSON.stringify cannot write). */
type Value =
  { kind: `absent` } | { kind: `value`; value: unknown } | { kind: `infinity` }
const INFINITY_TOKEN = `__infinite__`
interface Edit {
  field: string
  value: Value
}
interface Live {
  fixes: Array<string>
  /** Whether each fix's patch is a file (true), missing (false), or a folder at its path (`folder`); only a file loads. */
  present: Array<boolean | `folder`>
}
interface Folder {
  folder: string
  edit: Edit | null
  live: Live | null
  /** The manifest file's text when it is written by hand: a text that is not an object. */
  rawText: string | null
}
interface Plan {
  folders: Array<Folder>
}
interface Paths {
  benchDir: string
  keysDir: string
  cache: string
}
/** What loading gave: the repos (as plain data) and the folders that failed, or the error that stopped the loader. */
type Bench =
  | {
      repos: Array<Record<string, unknown>>
      failed: Array<{ name: string; error: string }>
    }
  | { error: string }

/** Fields the documented table accepts, with the type each one must have. */
function fieldOk(field: string, value: unknown, folder: string): boolean {
  switch (field) {
    case `name`:
      return value === folder
    case `cutoff`:
      return typeof value === `string` && SHA.test(value)
    case `split`:
      return value === `train` || value === `test`
    case `tsx`:
      return typeof value === `boolean`
    case `url`:
    case `kind`:
    case `area`:
    case `hint`:
      return typeof value === `string`
    case `setup`:
    case `treeSetup`:
      return isStrings(value)
    case `weak`:
    case `contaminated`:
      return isIds(value)
    case `setupTimeoutSec`:
      return typeof value === `number` && Number.isFinite(value) && value > 0
    case `live`:
      return liveOk(value)
    default:
      return false
  }
}

const isStrings = (v: unknown): boolean =>
  Array.isArray(v) && v.every((x) => typeof x === `string`)
const isIds = (v: unknown): boolean =>
  isStrings(v) && (v as Array<string>).every((x) => KEY_ID.test(x))

function liveOk(v: unknown): boolean {
  if (!v || typeof v !== `object` || Array.isArray(v)) return false
  const o = v as Record<string, unknown>
  if (!Object.keys(o).every((k) => k === `base` || k === `fixes`)) return false
  if (typeof o.base !== `string` || !SHA.test(o.base)) return false
  if (!isIds(o.fixes)) return false
  const fixes = o.fixes as Array<string>
  return new Set(fixes).size === fixes.length
}

/** A single edit keeps the base valid, or breaks it in the edited field only. */
function editOk(folder: string, e: Edit): boolean {
  if (e.value.kind === `absent`) return !REQUIRED.includes(e.field)
  return fieldOk(
    e.field,
    e.value.kind === `infinity` ? Infinity : e.value.value,
    folder,
  )
}

/** The manifest a folder writes: the valid base, the live fixes, then the edit. */
function manifestOf(f: Folder): Record<string, unknown> {
  const m: Record<string, unknown> = {
    name: f.folder,
    url: `https://example.invalid/${f.folder}.git`,
    cutoff: CUTOFF,
    split: `train`,
    kind: `library`,
    area: `the public API`,
    hint: `load it with node`,
    tsx: false,
  }
  if (f.live) m.live = { base: CUTOFF, fixes: [...f.live.fixes] }
  if (f.edit) {
    if (f.edit.value.kind === `absent`) delete m[f.edit.field]
    else if (f.edit.value.kind === `infinity`) m[f.edit.field] = Infinity
    else m[f.edit.field] = f.edit.value.value
  }
  return m
}

/** The reason a text that the grammar writes by hand is not a manifest. */
const rawField = (text: string): string => {
  try {
    JSON.parse(text)
  } catch {
    return `not valid JSON`
  }
  return `not a JSON object`
}

/**
 * The repo a valid manifest gives: each documented field carried over as the
 * table says (an absent list is empty), the live fixes with their patches, and
 * the paths under the cache and the keys directories.
 */
function repoOf(
  m: Record<string, unknown>,
  paths: Paths,
): Record<string, unknown> {
  const name = m.name as string
  const keys = join(paths.keysDir, name)
  const live = m.live as { base: string; fixes: Array<string> } | undefined
  return {
    name,
    split: m.split,
    full: join(paths.cache, `repos`, name, `full`),
    snap: join(paths.cache, `repos`, name, `snap`),
    key: join(keys, `key`, `ANSWER-KEY.md`),
    keyReproDir: join(keys, `key`, `repro`),
    tsx: m.tsx,
    kind: m.kind,
    area: m.area,
    hint: m.hint,
    weak: m.weak ?? [],
    contaminated: m.contaminated ?? [],
    url: m.url,
    cutoff: m.cutoff,
    setup: m.setup ?? [],
    treeSetup: m.treeSetup ?? [],
    setupTimeoutSec: m.setupTimeoutSec,
    live: live && {
      base: live.base,
      patches: live.fixes.map((id) => ({
        id,
        file: join(keys, `live`, `${id}.patch`),
      })),
    },
  }
}

/** Plain data with its keys sorted, so two repos compare by their content. */
const canonical = (x: unknown): string =>
  JSON.stringify(x, (_k, v: unknown) =>
    v && typeof v === `object` && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : v,
  )

const seen = (trace: ReadonlyArray<Observation>, c: string) =>
  trace.find((o) => o.checkpoint === c)?.value

/**
 * Why a folder fails: its manifest's edited field, or a live fix whose patch
 * is missing. The two never occur together in one folder. Undefined when the
 * folder loads.
 */
function failureOf(f: Folder): { field: string; patch: boolean } | undefined {
  if (f.edit && !editOk(f.folder, f.edit))
    return { field: f.edit.field, patch: false }
  const fix = f.live?.fixes.find((_, i) => f.live!.present[i] !== true)
  return fix === undefined ? undefined : { field: fix, patch: true }
}

function expectOf(plan: Plan, trace: ReadonlyArray<Observation>) {
  const paths = seen(trace, `paths`) as Paths
  const accepted: Array<Record<string, unknown>> = []
  const rejected: Array<{ name: string; file: string; field: string }> = []
  for (const f of plan.folders) {
    const manifest = join(paths.benchDir, f.folder, `manifest.json`)
    if (f.rawText !== null) {
      // The grammar writes only texts that are not a valid object.
      rejected.push({
        name: f.folder,
        file: manifest,
        field: rawField(f.rawText),
      })
      continue
    }
    const failure = failureOf(f)
    if (failure?.patch)
      rejected.push({
        name: f.folder,
        file: join(paths.keysDir, f.folder, `live`, `${failure.field}.patch`),
        field: failure.field,
      })
    else if (failure)
      rejected.push({ name: f.folder, file: manifest, field: failure.field })
    else accepted.push(repoOf(manifestOf(f), paths))
  }
  return { accepted, rejected }
}

function judgeBench(
  law: string,
  trace: ReadonlyArray<Observation>,
  plan: Plan,
): Verdict {
  const expected = expectOf(plan, trace)
  const b = seen(trace, `bench`) as
    | (Partial<Extract<Bench, { repos: unknown }>> & { error?: string })
    | undefined
  if (b === undefined)
    return differs(`bench`, law, `no result`, `loaded`) ?? pass
  if (b.error !== undefined)
    return differs(`bench`, law, b.error, `loaded`) ?? pass
  if (!Array.isArray(b.repos) || !Array.isArray(b.failed))
    return (
      differs(`bench`, law, `no repos or failed list`, `repos and failed`) ??
      pass
    )
  // The repos in the order the loader gives them: by name (code units), whatever order the folders are on disk.
  const acc = b.repos.map(canonical)
  const want = [...expected.accepted]
    .sort((x, y) => (String(x.name) < String(y.name) ? -1 : 1))
    .map(canonical)
  const named = b.failed
    .map((f) => {
      const w = expected.rejected.find((r) => r.name === f.name)
      const error = String(f.error)
      return `${String(f.name)} ${w && error.includes(w.file) && error.includes(w.field) ? `named` : `not named`}`
    })
    .sort()
  const wantNamed = expected.rejected.map((r) => `${r.name} named`).sort()
  return (
    differs(`bench`, law, acc, want) ??
    differs(`bench`, law, named, wantNamed) ??
    pass
  )
}

/** A path inside the temporary root, with the root written as <root>. */
const at = (root: string, text: string) => text.split(root).join(`<root>`)

/** Plain data, with every string's temporary root written as <root>. */
const plainAt = (root: string, x: unknown): unknown =>
  JSON.parse(
    JSON.stringify(x, (_k, v: unknown) =>
      typeof v === `string` ? at(root, v) : v,
    ),
  )

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Writes the folders into a temporary bench and keys directory, then loads them. */
function driveBench(
  folders: ReadonlyArray<Folder>,
  observe: (checkpoint: string, value: unknown) => void,
) {
  // The temporary root differs on every run; the observations name it as <root>.
  const root = mkdtempSync(join(tmpdir(), `bench-manifest-`))
  try {
    const benchDir = join(root, `bench`)
    const keysDir = join(root, `keys`)
    const cache = join(root, `cache`)
    mkdirSync(benchDir)
    for (const f of folders) {
      const dir = join(benchDir, f.folder)
      mkdirSync(dir)
      if (f.rawText !== null) {
        writeFileSync(join(dir, `manifest.json`), f.rawText)
        continue
      }
      const m = manifestOf(f)
      // JSON.stringify writes Infinity as null, so it is written as the literal 1e999 instead.
      const text = JSON.stringify(
        m,
        (_k, v: unknown) => (v === Infinity ? INFINITY_TOKEN : v),
        2,
      )
      writeFileSync(
        join(dir, `manifest.json`),
        text.replace(`"${INFINITY_TOKEN}"`, `1e999`),
      )
      writePatches(keysDir, f, m)
    }
    observe(`paths`, {
      benchDir: at(root, benchDir),
      keysDir: at(root, keysDir),
      cache: at(root, cache),
    } satisfies Paths)
    try {
      const loaded: unknown = repos.loadBench({ benchDir, keysDir, cache })
      observe(`bench`, plainAt(root, loaded))
    } catch (e) {
      observe(`bench`, { error: at(root, messageOf(e)) } satisfies Bench)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** A folder's live patches: every listed fix, except the ones the plan marks missing. */
function writePatches(keysDir: string, f: Folder, m: Record<string, unknown>) {
  if (f.live)
    f.live.fixes.forEach((id, i) => {
      if (f.live!.present[i] === `folder`)
        mkdirSync(join(keysDir, f.folder, `live`, `${id}.patch`), {
          recursive: true,
        })
    })
  const live = f.live
    ? f.live.fixes.filter((_, i) => f.live!.present[i] === true)
    : Array.isArray((m.live as { fixes?: unknown } | undefined)?.fixes)
      ? ((m.live as { fixes: Array<unknown> }).fixes.filter(
          (x) => typeof x === `string` && KEY_ID.test(x),
        ) as Array<string>)
      : []
  for (const id of live) {
    mkdirSync(join(keysDir, f.folder, `live`), { recursive: true })
    writeFileSync(join(keysDir, f.folder, `live`, `${id}.patch`), `patch\n`)
  }
}

// Histories. Values are drawn from a small set that includes each documented
// rule's edge, so the grammar reaches every rejection.
const valueArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom(
    `A`.repeat(40),
    CUTOFF.slice(0, 39),
    `train`,
    `test`,
    `Train`,
    `dev`,
    `beta`,
    `library`,
    ``,
    null,
  ),
  fc.boolean(),
  fc.constantFrom(0, -1, 900, 1.5),
  fc.stringMatching(/^[0-9a-f]{40}$/),
  fc.array(
    fc.oneof(
      fc.constantFrom(`N14`, `n14`, `setup one`, `M2`),
      fc.integer({ min: 0, max: 2 }),
    ),
    { maxLength: 2 },
  ),
  fc.record(
    {
      base: fc.constantFrom(CUTOFF, `A`.repeat(40), `x`),
      fixes: fc.array(fc.constantFrom(`N14`, `n14`), { maxLength: 2 }),
      extra: fc.boolean(),
    },
    // `fixes` may be missing: the table lists it, so a live without it fails.
    { requiredKeys: [`base`] },
  ),
  fc.string({ maxLength: 6 }),
)
const setValue = fc.record({
  kind: fc.constant(`value` as const),
  value: valueArb,
})
const valueOrAbsent: fc.Arbitrary<Value> = fc.oneof(
  fc.record({ kind: fc.constant(`absent` as const) }),
  fc.record({ kind: fc.constant(`infinity` as const) }),
  setValue,
)
const editOver = (fields: ReadonlyArray<string>): fc.Arbitrary<Edit> =>
  fc.record({ field: fc.constantFrom(...fields), value: valueOrAbsent })
const liveArb: fc.Arbitrary<Live> = fc.record({
  fixes: fc.uniqueArray(fc.constantFrom(`N14`, `N15`), {
    minLength: 1,
    maxLength: 2,
  }),
  present: fc.array(fc.oneof(fc.boolean(), fc.constant<`folder`>(`folder`)), {
    minLength: 2,
    maxLength: 2,
  }),
})
const rawArb: fc.Arbitrary<string | null> = fc.oneof(
  fc.constant<string | null>(null),
  fc.constant<string | null>(null),
  fc.constantFrom<string | null>(`null`, `[]`, `5`, `"x"`, `{`, ``),
)
const folderArb = (
  edit: fc.Arbitrary<Edit | null>,
  live: fc.Arbitrary<Live | null>,
  raw: fc.Arbitrary<string | null> = fc.constant(null),
): fc.Arbitrary<Folder> =>
  fc.record({ folder: fc.constantFrom(...FOLDERS), edit, live, rawText: raw })
const foldersOf = (folder: fc.Arbitrary<Folder>): fc.Arbitrary<Array<Folder>> =>
  fc.uniqueArray(folder, {
    selector: (f) => f.folder,
    minLength: 1,
    maxLength: 3,
  })

// Manifest histories: one edit to a valid base (or a manifest written by hand),
// in any documented or unknown field.
const manifestArb = fc.record({
  folders: foldersOf(
    folderArb(
      fc.option(editOver(ALL_FIELDS), { nil: null }),
      fc.constant(null),
      rawArb,
    ),
  ),
})
// Unknown-field histories: the edit names a field the table does not list.
const unknownArb = fc.record({
  folders: foldersOf(
    folderArb(
      fc.record({ field: fc.constantFrom(...UNKNOWN), value: setValue }),
      fc.constant(null),
    ),
  ),
})
// Bench histories: each folder has a bad manifest, or missing patches, or neither.
const benchArb = fc.record({
  folders: foldersOf(
    fc.oneof(
      folderArb(fc.constant(null), fc.constant(null)),
      folderArb(
        editOver(DOCUMENTED.filter((f) => f !== `live`)),
        fc.constant(null),
      ),
      folderArb(fc.constant(null), liveArb),
    ),
  ),
})

const plan = (folders: Array<Folder>): Plan => ({ folders })
const folder = (
  name: string,
  edit: Edit | null,
  live: Live | null = null,
  rawText: string | null = null,
): Folder => ({
  folder: name,
  edit,
  live,
  rawText,
})
const edit = (field: string, value: unknown): Edit => ({
  field,
  value: { kind: `value`, value },
})

/** A constructed history with one folder, and the state it enters. */
const constructedOne = (name: string, f: Folder) => ({
  name,
  enters: [name],
  build: (): Plan => plan([f]),
})

const manifestStates = [
  `a manifest that loads`,
  `a cutoff that is not 40 lowercase hex`,
  `a split that is not train or test`,
  `a name that is not the folder`,
  `a live fix with its patch`,
  `a manifest that is not an object`,
  `a manifest that is not valid JSON`,
  `a live that is not an object`,
  `a live with a bad base`,
  `a live with a repeated fix`,
  `a live with a bad fix id`,
  `a live with an extra field`,
  `a weak id that is not a class id`,
  `a setup that is not an array`,
  `a setup that holds a non-string`,
  `a setup that is null`,
  `a live that is null`,
  `a weak id that is a class id`,
  `a setupTimeoutSec that is not a number`,
  `a setupTimeoutSec that is zero`,
  `a setupTimeoutSec that is infinite`,
  `a live without fixes`,
]
const manifestConstructed = [
  constructedOne(manifestStates[0]!, folder(`alpha`, null)),
  constructedOne(
    manifestStates[1]!,
    folder(`alpha`, edit(`cutoff`, `A`.repeat(40))),
  ),
  constructedOne(manifestStates[2]!, folder(`alpha`, edit(`split`, `Train`))),
  constructedOne(manifestStates[3]!, folder(`alpha`, edit(`name`, `beta`))),
  constructedOne(
    manifestStates[4]!,
    folder(`alpha`, edit(`live`, { base: CUTOFF, fixes: [`N14`] })),
  ),
  constructedOne(manifestStates[5]!, folder(`alpha`, null, null, `null`)),
  constructedOne(manifestStates[6]!, folder(`alpha`, null, null, `{`)),
  constructedOne(manifestStates[7]!, folder(`alpha`, edit(`live`, []))),
  constructedOne(
    manifestStates[8]!,
    folder(`alpha`, edit(`live`, { base: `x`, fixes: [] })),
  ),
  constructedOne(
    manifestStates[9]!,
    folder(`alpha`, edit(`live`, { base: CUTOFF, fixes: [`N14`, `N14`] })),
  ),
  constructedOne(
    manifestStates[10]!,
    folder(`alpha`, edit(`live`, { base: CUTOFF, fixes: [`n14`] })),
  ),
  constructedOne(
    manifestStates[11]!,
    folder(`alpha`, edit(`live`, { base: CUTOFF, fixes: [], extra: true })),
  ),
  constructedOne(manifestStates[12]!, folder(`alpha`, edit(`weak`, [`n14`]))),
  constructedOne(manifestStates[13]!, folder(`alpha`, edit(`setup`, `train`))),
  constructedOne(manifestStates[14]!, folder(`alpha`, edit(`setup`, [0]))),
  constructedOne(manifestStates[15]!, folder(`alpha`, edit(`setup`, null))),
  constructedOne(manifestStates[16]!, folder(`alpha`, edit(`live`, null))),
  constructedOne(manifestStates[17]!, folder(`alpha`, edit(`weak`, [`N14`]))),
  constructedOne(
    manifestStates[18]!,
    folder(`alpha`, edit(`setupTimeoutSec`, `train`)),
  ),
  constructedOne(
    manifestStates[19]!,
    folder(`alpha`, edit(`setupTimeoutSec`, 0)),
  ),
  constructedOne(
    manifestStates[20]!,
    folder(`alpha`, { field: `setupTimeoutSec`, value: { kind: `infinity` } }),
  ),
  constructedOne(
    manifestStates[21]!,
    folder(`alpha`, edit(`live`, { base: CUTOFF })),
  ),
]
/** The edit the driver writes: none when a text written by hand replaces the manifest. */
const editOf = (f: Folder): Edit | null => (f.rawText === null ? f.edit : null)
/** The value an edit writes into its field, or undefined when it deletes the field (or writes none). */
const valueOf = (f: Folder): unknown => {
  const e = editOf(f)
  return e && e.value.kind === `value` ? e.value.value : undefined
}
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === `object` && v !== null && !Array.isArray(v)

/** Each state's predicate over one folder: the folder enters it. */
const manifestEnters: Array<[string, (f: Folder) => boolean]> = [
  [manifestStates[0]!, (f) => failureOf(f) === undefined && f.rawText === null],
  [
    manifestStates[1]!,
    (f) => editOf(f)?.field === `cutoff` && failureOf(f)?.field === `cutoff`,
  ],
  [
    manifestStates[2]!,
    (f) => editOf(f)?.field === `split` && failureOf(f)?.field === `split`,
  ],
  [
    manifestStates[3]!,
    (f) => editOf(f)?.field === `name` && failureOf(f)?.field === `name`,
  ],
  // A live with fixes that loads: the driver wrote its patches.
  [
    manifestStates[4]!,
    (f) =>
      editOf(f)?.field === `live` &&
      failureOf(f) === undefined &&
      isObject(valueOf(f)) &&
      Array.isArray((valueOf(f) as { fixes?: unknown }).fixes) &&
      (valueOf(f) as { fixes: Array<unknown> }).fixes.length > 0,
  ],
  [manifestStates[5]!, (f) => f.rawText === `null`],
  [manifestStates[6]!, (f) => f.rawText === `{`],
  [
    manifestStates[7]!,
    (f) => editOf(f)?.field === `live` && Array.isArray(valueOf(f)),
  ],
  [
    manifestStates[8]!,
    (f) =>
      editOf(f)?.field === `live` &&
      isObject(valueOf(f)) &&
      (valueOf(f) as { base?: unknown }).base === `x`,
  ],
  [
    manifestStates[9]!,
    (f) =>
      editOf(f)?.field === `live` &&
      isObject(valueOf(f)) &&
      JSON.stringify((valueOf(f) as { fixes?: unknown }).fixes) ===
        `["N14","N14"]`,
  ],
  [
    manifestStates[10]!,
    (f) =>
      editOf(f)?.field === `live` &&
      isObject(valueOf(f)) &&
      JSON.stringify((valueOf(f) as { fixes?: unknown }).fixes) === `["n14"]`,
  ],
  [
    manifestStates[11]!,
    (f) =>
      editOf(f)?.field === `live` &&
      isObject(valueOf(f)) &&
      `extra` in (valueOf(f) as object),
  ],
  [
    manifestStates[12]!,
    (f) => editOf(f)?.field === `weak` && failureOf(f)?.field === `weak`,
  ],
  [
    manifestStates[13]!,
    (f) => editOf(f)?.field === `setup` && typeof valueOf(f) === `string`,
  ],
  [
    manifestStates[14]!,
    (f) =>
      editOf(f)?.field === `setup` &&
      Array.isArray(valueOf(f)) &&
      (valueOf(f) as Array<unknown>).some((x) => typeof x !== `string`),
  ],
  [
    manifestStates[15]!,
    (f) => editOf(f)?.field === `setup` && valueOf(f) === null,
  ],
  [
    manifestStates[16]!,
    (f) => editOf(f)?.field === `live` && valueOf(f) === null,
  ],
  [
    manifestStates[17]!,
    (f) =>
      editOf(f)?.field === `weak` &&
      failureOf(f) === undefined &&
      Array.isArray(valueOf(f)) &&
      (valueOf(f) as Array<unknown>).length > 0,
  ],
  [
    manifestStates[18]!,
    (f) =>
      editOf(f)?.field === `setupTimeoutSec` && typeof valueOf(f) === `string`,
  ],
  [
    manifestStates[19]!,
    (f) => editOf(f)?.field === `setupTimeoutSec` && valueOf(f) === 0,
  ],
  [
    manifestStates[20]!,
    (f) =>
      editOf(f)?.field === `setupTimeoutSec` &&
      editOf(f)!.value.kind === `infinity`,
  ],
  [
    manifestStates[21]!,
    (f) =>
      editOf(f)?.field === `live` &&
      isObject(valueOf(f)) &&
      !(`fixes` in (valueOf(f) as object)),
  ],
]
const manifestReached = (p: Plan) =>
  manifestEnters
    .filter(([, enters]) => p.folders.some(enters))
    .map(([state]) => state)

const unknownStates = [`a misspelled field`, `the dropped package field`]
const unknownConstructed = [
  constructedOne(unknownStates[0]!, folder(`alpha`, edit(`Cutoff`, `library`))),
  constructedOne(unknownStates[1]!, folder(`alpha`, edit(`package`, `dev`))),
]
const unknownReached = (p: Plan) =>
  p.folders.flatMap((f) => {
    if (!f.edit || editOk(f.folder, f.edit)) return []
    if (f.edit.field === `Cutoff`) return [unknownStates[0]!]
    if (f.edit.field === `package`) return [unknownStates[1]!]
    return []
  })

const benchStates = [
  `a missing live patch beside a good repo`,
  `a bad manifest beside a good repo`,
  `a folder at a live patch's path`,
]
const benchConstructed = [
  {
    name: benchStates[0]!,
    enters: [benchStates[0]!],
    build: (): Plan =>
      plan([
        folder(`alpha`, null, { fixes: [`N14`], present: [false, true] }),
        folder(`beta`, null),
      ]),
  },
  {
    name: benchStates[1]!,
    enters: [benchStates[1]!],
    build: (): Plan =>
      plan([
        folder(`alpha`, edit(`cutoff`, `A`.repeat(40))),
        folder(`beta`, null),
      ]),
  },
  {
    name: benchStates[2]!,
    enters: [benchStates[0]!, benchStates[2]!],
    build: (): Plan =>
      plan([
        folder(`alpha`, null, { fixes: [`N14`], present: [`folder`, true] }),
        folder(`beta`, null),
      ]),
  },
]
const benchReached = (p: Plan) => {
  const good = p.folders.some((f) => failureOf(f) === undefined)
  const states: Array<string> = []
  if (good && p.folders.some((f) => failureOf(f)?.patch))
    states.push(benchStates[0]!)
  if (good && p.folders.some((f) => failureOf(f) && !failureOf(f)?.patch))
    states.push(benchStates[1]!)
  if (p.folders.some((f) => f.live?.present.includes(`folder`)))
    states.push(benchStates[2]!)
  return states
}

// The four properties below share one model (`expectOf`) and one driver
// (`driveBench`); they differ in which histories they generate and which law
// their check names.

oracleProperty({
  id: `bug-search.bench.manifest`,
  law: {
    statement: `For every bench folder with a manifest.json, loading gives a repo named after the folder, with a 40-character lowercase-hex cutoff and split train or test, or fails naming the file and the field; the repos come back in name order.`,
    authority: `packages/bug-search/docs/adding-a-benchmark.md, the manifest table (name, cutoff, split, and the other fields' types); packages/bug-search/README.md, the manifest table (treeSetup, setupTimeoutSec). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: the loader fails a repo it cannot read, and names the field. src/repos.ts, loadBench ("Every bench folder with a manifest.json, sorted by name"); Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-25: the documented behaviors become laws.`,
    limits: `Required fields are the table's, and optional fields default as the loader always has. A single edit per folder, so each rejection names the edited field. The manifest's own live patches are checked here only for presence (one repo fails alone).`,
  },
  owns: [`src/repos.ts#loadBench`],
  histories: {
    arbitrary: manifestArb,
    runs: 100,
    fixedSeeds: [20261124],
    states: manifestStates,
    constructed: manifestConstructed,
  },
  model: expectOf,
  reached: (p: Plan) => manifestReached(p),
  driver: (p: Plan, observe) => driveBench(p.folders, observe),
  check: (p: Plan, trace: ReadonlyArray<Observation>) =>
    judgeBench(`manifest`, trace, p),
  calibrations: [
    {
      name: `a loader that accepts an uppercase cutoff`,
      law: `manifest`,
      history: { constructed: `a cutoff that is not 40 lowercase hex` },
      corrupt: (trace) => acceptFailed(trace, `alpha`),
    },
  ],
})

oracleProperty({
  id: `bug-search.bench.unknown-field`,
  law: {
    statement: `For every manifest with a field the table doesn't list, loading fails and names that field.`,
    authority: `packages/bug-search/docs/adding-a-benchmark.md, the manifest table; packages/bug-search/README.md, the manifest table. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: reject a misspelled field; the package field is dropped.`,
    limits: `The table's fields and the README's optional fields are the documented set. A field inside live is checked as part of live.`,
  },
  owns: [`src/repos.ts#loadBench`],
  histories: {
    arbitrary: unknownArb,
    runs: 100,
    fixedSeeds: [20261124],
    states: unknownStates,
    constructed: unknownConstructed,
  },
  model: expectOf,
  reached: (p: Plan) => unknownReached(p),
  driver: (p: Plan, observe) => driveBench(p.folders, observe),
  check: (p: Plan, trace: ReadonlyArray<Observation>) =>
    judgeBench(`unknown field`, trace, p),
  calibrations: [
    {
      name: `a loader that ignores a misspelled field`,
      law: `unknown field`,
      history: { constructed: `a misspelled field` },
      corrupt: (trace) => acceptFailed(trace, `alpha`),
    },
  ],
})

oracleProperty({
  id: `bug-search.bench.one-repo-fails-alone`,
  law: {
    statement: `For every bench, a repo whose manifest or live patches are invalid fails by itself, and the other repos still load.`,
    authority: `packages/bug-search/docs/adding-a-benchmark.md, the live fixes section (each live patch is bench/<name>/live/<ID>.patch). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: one repo's bad manifest or patch fails that repo alone.`,
    limits: `A folder has either a manifest defect or a missing patch, never both, so the rejection names one cause. A patch that exists but is unreadable is not generated.`,
  },
  owns: [`src/repos.ts#loadBench`],
  histories: {
    arbitrary: benchArb,
    runs: 100,
    fixedSeeds: [20261124],
    states: benchStates,
    constructed: benchConstructed,
  },
  model: expectOf,
  reached: (p: Plan) => benchReached(p),
  driver: (p: Plan, observe) => driveBench(p.folders, observe),
  check: (p: Plan, trace: ReadonlyArray<Observation>) =>
    judgeBench(`one repo fails alone`, trace, p),
  calibrations: [
    {
      name: `a bad patch that fails every repo`,
      law: `one repo fails alone`,
      history: { constructed: `a missing live patch beside a good repo` },
      corrupt: (trace) => {
        const b = seen(trace, `bench`) as Extract<Bench, { repos: unknown }>
        return trace.map((o) =>
          o.checkpoint === `bench`
            ? {
                ...o,
                value: {
                  repos: [],
                  failed: [
                    ...b.failed,
                    ...b.repos.map((r) => ({
                      name: String(r.name),
                      error: `patch`,
                    })),
                  ],
                } satisfies Bench,
              }
            : o,
        )
      },
    },
  ],
})

/** A trace whose bench result loads the named folder as a repo: the loader that accepts it. */
function acceptFailed(
  trace: ReadonlyArray<Observation>,
  name: string,
): Array<Observation> {
  return trace.map((o) => {
    if (o.checkpoint !== `bench`) return o
    const b = o.value as Extract<Bench, { repos: unknown }>
    if (!b.failed.some((f) => f.name === name)) return o
    return {
      checkpoint: `bench`,
      value: {
        repos: [...b.repos, { name, cutoff: CUTOFF, split: `train` }],
        failed: b.failed.filter((f) => f.name !== name),
      } satisfies Bench,
    }
  })
}

// Paths. Each history is an environment and two explicit values.
// A path is a root and one to three segments, built from primitives so that
// each generated or constructed path can be taken back by its unmapper.
const SEGMENT: fc.Arbitrary<string> = fc.constantFrom(
  `a`,
  `b`,
  `x`,
  `u`,
  `home`,
  `build`,
  `cache`,
  `~`,
)
const pathArb: fc.Arbitrary<string> = fc
  .record({
    root: fc.constantFrom(``, `./`, `~/`),
    segs: fc.array(SEGMENT, { minLength: 1, maxLength: 3 }),
  })
  .map(
    (r) => r.root + r.segs.join(`/`),
    (v: unknown) => {
      const s = v as string
      const root = s.startsWith(`./`) ? `./` : s.startsWith(`~/`) ? `~/` : ``
      return { root, segs: s.slice(root.length).split(`/`) }
    },
  )
const absPathArb: fc.Arbitrary<string> = fc
  .record({ segs: fc.array(SEGMENT, { minLength: 1, maxLength: 3 }) })
  .map(
    (r) => `/` + r.segs.join(`/`),
    (v: unknown) => ({ segs: (v as string).slice(1).split(`/`) }),
  )
const optPath = fc.oneof(
  fc.constant<string | null>(null),
  fc.constant(``),
  pathArb,
  absPathArb,
)
const pathsArb = fc.record({
  home: fc.oneof(absPathArb, fc.constant<string | null>(null)),
  cacheExplicit: optPath,
  keysExplicit: optPath,
  env: fc.record({
    BUG_SEARCH_CACHE: optPath,
    XDG_CACHE_HOME: fc.oneof(
      fc.constant<string | null>(null),
      fc.constant(``),
      absPathArb,
      pathArb,
    ),
    BUG_SEARCH_KEYS: optPath,
  }),
})
interface PathsPlan {
  /** The HOME the environment sets; null when it sets none, so the home directory is the process's own. */
  home: string | null
  cacheExplicit: string | null
  keysExplicit: string | null
  env: {
    BUG_SEARCH_CACHE: string | null
    XDG_CACHE_HOME: string | null
    BUG_SEARCH_KEYS: string | null
  }
}

const pathStates = [
  `a cache under the home directory`,
  `an unset cache`,
  `a relative cache path`,
  `no HOME in the environment`,
]
const pathsConstructed = [
  {
    name: pathStates[0]!,
    enters: [pathStates[0]!],
    build: (): PathsPlan => ({
      home: `/home/u`,
      cacheExplicit: `/home/u/cache`,
      keysExplicit: null,
      env: {
        BUG_SEARCH_CACHE: null,
        XDG_CACHE_HOME: null,
        BUG_SEARCH_KEYS: null,
      },
    }),
  },
  {
    name: pathStates[1]!,
    enters: [pathStates[1]!],
    build: (): PathsPlan => ({
      home: `/home/u`,
      cacheExplicit: null,
      keysExplicit: null,
      env: {
        BUG_SEARCH_CACHE: null,
        XDG_CACHE_HOME: null,
        BUG_SEARCH_KEYS: null,
      },
    }),
  },
  {
    name: pathStates[2]!,
    enters: [pathStates[2]!],
    build: (): PathsPlan => ({
      home: `/home/u`,
      cacheExplicit: `build/cache`,
      keysExplicit: null,
      env: {
        BUG_SEARCH_CACHE: null,
        XDG_CACHE_HOME: null,
        BUG_SEARCH_KEYS: null,
      },
    }),
  },
  {
    name: pathStates[3]!,
    enters: [pathStates[3]!],
    build: (): PathsPlan => ({
      home: null,
      cacheExplicit: null,
      keysExplicit: null,
      env: {
        BUG_SEARCH_CACHE: null,
        XDG_CACHE_HOME: null,
        BUG_SEARCH_KEYS: null,
      },
    }),
  },
]

function envOf(p: PathsPlan): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  if (p.home !== null) env.HOME = p.home
  for (const [k, v] of Object.entries(p.env)) if (v !== null) env[k] = v
  return env
}

const expectCache = (p: PathsPlan): string => {
  if (p.cacheExplicit) return resolve(p.cacheExplicit)
  if (p.env.BUG_SEARCH_CACHE) return resolve(p.env.BUG_SEARCH_CACHE)
  if (p.env.XDG_CACHE_HOME)
    return resolve(join(p.env.XDG_CACHE_HOME, `bug-search`))
  return resolve(join(p.home ?? homedir(), `.cache`, `bug-search`))
}
const expectKeys = (p: PathsPlan): string => {
  if (p.keysExplicit) return resolve(p.keysExplicit)
  if (p.env.BUG_SEARCH_KEYS) return resolve(p.env.BUG_SEARCH_KEYS)
  return resolve(
    join(p.home ?? homedir(), `.local`, `share`, `bug-search`, `keys`),
  )
}

const call = (f: () => string): { value: string } | { error: string } => {
  try {
    return { value: f() }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

oracleProperty({
  id: `bug-search.bench.paths`,
  law: {
    statement: `For every path the runner reads or writes, the cache is the first of --cache, BUG_SEARCH_CACHE, $XDG_CACHE_HOME/bug-search and ~/.cache/bug-search that is set, the keys are the first of --keys, BUG_SEARCH_KEYS and ~/.local/share/bug-search/keys, and a repo's key, repro folder and live patches sit under the keys folder, all taken literally.`,
    authority: `packages/bug-search/README.md, runtime state (the cache directory: BUG_SEARCH_CACHE, --cache). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-23: keys live outside bench, at <keys>/<repo>/key and <keys>/<repo>/live; any cache location is allowed, and the home-directory refusal is removed. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: drop the home-directory refusal and BUG_SEARCH_ALLOW_HOME_CACHE.`,
    limits: `Paths are taken literally: ~ is not expanded, and a relative path is resolved against the working directory. A relative XDG_CACHE_HOME is taken as written; the XDG specification's rule for it is not decided here. An empty value counts as unset.`,
  },
  owns: [
    `src/config.ts#cacheDir`,
    `src/config.ts#keysDir`,
    `src/repos.ts#loadBench`,
  ],
  histories: {
    arbitrary: pathsArb,
    runs: 100,
    fixedSeeds: [20261124],
    states: pathStates,
    constructed: pathsConstructed,
    fixed: [],
  },
  model: (p: PathsPlan) => ({ cache: expectCache(p), keys: expectKeys(p) }),
  reached: (p: PathsPlan) => {
    const states: Array<string> = []
    if (p.cacheExplicit && p.home && p.cacheExplicit.startsWith(p.home))
      states.push(pathStates[0]!)
    if (!p.cacheExplicit && !p.env.BUG_SEARCH_CACHE && !p.env.XDG_CACHE_HOME)
      states.push(pathStates[1]!)
    if (p.cacheExplicit && !p.cacheExplicit.startsWith(`/`))
      states.push(pathStates[2]!)
    if (
      p.home === null &&
      !p.cacheExplicit &&
      !p.env.BUG_SEARCH_CACHE &&
      !p.env.XDG_CACHE_HOME
    )
      states.push(pathStates[3]!)
    return states
  },
  driver: (p: PathsPlan, observe) => {
    const env = envOf(p)
    observe(
      `cache`,
      call(() => config.cacheDir(p.cacheExplicit ?? undefined, env)),
    )
    observe(
      `keys`,
      call(() => config.keysDir(p.keysExplicit ?? undefined, env)),
    )
    const root = mkdtempSync(join(tmpdir(), `bench-paths-`))
    try {
      const keysRoot = join(root, `keys`)
      const benchDir = join(root, `bench`)
      mkdirSync(join(benchDir, `alpha`), { recursive: true })
      const alpha = folder(`alpha`, null, {
        fixes: [`N14`],
        present: [true, true],
      })
      writeFileSync(
        join(benchDir, `alpha`, `manifest.json`),
        JSON.stringify(manifestOf(alpha)),
      )
      writePatches(keysRoot, alpha, manifestOf(alpha))
      observe(`paths`, {
        benchDir: at(root, benchDir),
        keysDir: at(root, keysRoot),
        cache: at(root, join(root, `cache`)),
      })
      observe(
        `manifest`,
        plainAt(root, repos.manifestPaths(join(root, `cache`), `alpha`)),
      )
      const loaded = repos.loadBench({
        benchDir,
        keysDir: keysRoot,
        cache: join(root, `cache`),
      }) as {
        repos: Array<{
          name: string
          key: string
          keyReproDir: string
          live?: { patches: Array<{ file: string }> }
        }>
      }
      const r = loaded.repos.find((x) => x.name === `alpha`)
      observe(`repo`, {
        key: at(root, r?.key ?? ``),
        keyReproDir: at(root, r?.keyReproDir ?? ``),
        patch: at(root, r?.live?.patches[0]?.file ?? ``),
      })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  },
  check: (p: PathsPlan, trace: ReadonlyArray<Observation>) => {
    const paths = seen(trace, `paths`) as Paths
    const repo = seen(trace, `repo`) as {
      key: string
      keyReproDir: string
      patch: string
    }
    const want = expectCache(p)
    const wantKeys = expectKeys(p)
    return (
      differs(`cache`, `paths`, seen(trace, `cache`), { value: want }) ??
      differs(`keys`, `paths`, seen(trace, `keys`), { value: wantKeys }) ??
      differs(`manifest`, `paths`, seen(trace, `manifest`), {
        base: join(paths.cache, `repos`, `alpha`),
        full: join(paths.cache, `repos`, `alpha`, `full`),
        snap: join(paths.cache, `repos`, `alpha`, `snap`),
        done: join(paths.cache, `repos`, `alpha`, `snap.done.json`),
      }) ??
      differs(`repo`, `paths`, repo, {
        key: join(paths.keysDir, `alpha`, `key`, `ANSWER-KEY.md`),
        keyReproDir: join(paths.keysDir, `alpha`, `key`, `repro`),
        patch: join(paths.keysDir, `alpha`, `live`, `N14.patch`),
      }) ??
      pass
    )
  },
  calibrations: [
    {
      name: `a cache under the home directory is refused`,
      law: `paths`,
      history: { constructed: `a cache under the home directory` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `cache`
            ? { ...o, value: { error: `under the home directory` } }
            : o,
        ),
    },
  ],
})

// Knobs. Each knob is a value that is unset, empty, digits, or a near miss.
const knobArb = fc.oneof(
  fc.constant<string | null>(null),
  fc.constant(``),
  fc.stringMatching(/^[0-9]{1,6}$/),
  fc.constantFrom(
    `0`,
    `00`,
    `-1`,
    `+5`,
    ` 12`,
    `12 `,
    `12abc`,
    `1.5`,
    `1e3`,
    `0x1f`,
    `1_000`,
    `abc`,
    `١٢`,
    // Past the safe integer range: digits that no number holds exactly.
    `9007199254740992`,
    `12345678901234567890`,
    `1${`0`.repeat(309)}`,
  ),
)
const knobsArb = fc.record({ repro: knobArb, judge: knobArb })
const knobStates = [
  `a value written in digits`,
  `a value with an exponent`,
  `an unset knob`,
  `a value of one`,
  `a value past the safe integer range`,
]
const knobsConstructed = [
  {
    name: knobStates[0]!,
    enters: [knobStates[0]!],
    build: () => ({ repro: `12`, judge: `3` }),
  },
  {
    name: knobStates[1]!,
    enters: [knobStates[1]!],
    build: () => ({ repro: null, judge: `1e3` }),
  },
  {
    name: knobStates[2]!,
    enters: [knobStates[2]!],
    build: () => ({ repro: null, judge: null }),
  },
  {
    name: knobStates[3]!,
    enters: [knobStates[3]!],
    build: () => ({ repro: `1`, judge: `1` }),
  },
  {
    name: knobStates[4]!,
    enters: [knobStates[4]!],
    build: () => ({ repro: `1${`0`.repeat(309)}`, judge: `9007199254740992` }),
  },
]
const NAMES = {
  repro: `BUG_SEARCH_REPRO_PROCS`,
  judge: `AR_JUDGE_PARALLEL`,
} as const
type KnobPlan = { repro: string | null; judge: string | null }

/** The knob's outcome: the value (a repro cap of the largest safe integer is no cap), or a named failure. */
function expectKnob(knob: keyof typeof NAMES, v: string | null): string {
  if (v === null || v === ``)
    return knob === `repro` ? `value no cap` : `value 6`
  if (/^[0-9]+$/.test(v) && Number(v) >= 1 && Number.isSafeInteger(Number(v)))
    return `value ${Number(v)}`
  return `error names ${NAMES[knob]}`
}

const normalize = (knob: keyof typeof NAMES, o: unknown): string => {
  const x = o as { value?: number; error?: string }
  if (x.error !== undefined)
    return x.error.split(/[^A-Za-z0-9_]+/).includes(NAMES[knob])
      ? `error names ${NAMES[knob]}`
      : `error does not name ${NAMES[knob]}: ${x.error}`
  return x.value! >= Number.MAX_SAFE_INTEGER
    ? `value no cap`
    : `value ${x.value}`
}

oracleProperty({
  id: `bug-search.bench.knobs`,
  law: {
    statement: `For every remaining environment knob, the value is a positive integer written in digits that a number holds exactly (a safe integer), or the run fails naming the knob.`,
    authority: `packages/bug-search/README.md, environment knobs (BUG_SEARCH_REPRO_PROCS caps repro processes; AR_JUDGE_PARALLEL sets judge batches in parallel). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: drop Python parity, and keep only the knobs a PR-1 command reads. README.md, Commands: a bad value names the problem (a value past the safe integer range is one: as a number it is no longer the value written).`,
    limits: `Empty counts as unset, as production has always done. Only the two remaining knobs are judged; a removed knob's value has no effect and is not checked.`,
  },
  owns: [`src/config.ts#knobsFromEnv`],
  histories: {
    arbitrary: knobsArb,
    runs: 100,
    fixedSeeds: [20261124],
    states: knobStates,
    constructed: knobsConstructed,
    fixed: [
      { name: `1e3 is not digits`, history: { repro: `1e3`, judge: null } },
    ],
  },
  model: (p: KnobPlan) => ({
    repro: expectKnob(`repro`, p.repro),
    judge: expectKnob(`judge`, p.judge),
  }),
  reached: (p: KnobPlan) => {
    const states: Array<string> = []
    if (p.repro !== null && /^[0-9]+$/.test(p.repro) && Number(p.repro) >= 1)
      states.push(knobStates[0]!)
    if (p.judge === `1e3`) states.push(knobStates[1]!)
    if (p.repro === null && p.judge === null) states.push(knobStates[2]!)
    if (p.repro === `1` && p.judge === `1`) states.push(knobStates[3]!)
    if (
      [p.repro, p.judge].some(
        (v) =>
          v !== null && /^[0-9]+$/.test(v) && !Number.isSafeInteger(Number(v)),
      )
    )
      states.push(knobStates[4]!)
    return states
  },
  driver: (p: KnobPlan, observe) => {
    for (const knob of [`repro`, `judge`] as const) {
      const env: NodeJS.ProcessEnv = {}
      if (p[knob] !== null) env[NAMES[knob]] = p[knob]
      try {
        const k = config.knobsFromEnv(env)
        observe(knob, {
          value: knob === `repro` ? k.reproProcs : k.judgeParallel,
        })
      } catch (e) {
        observe(knob, { error: e instanceof Error ? e.message : String(e) })
      }
    }
  },
  check: (p: KnobPlan, trace: ReadonlyArray<Observation>) =>
    differs(
      `repro`,
      `knobs`,
      normalize(`repro`, seen(trace, `repro`)),
      expectKnob(`repro`, p.repro),
    ) ??
    differs(
      `judge`,
      `knobs`,
      normalize(`judge`, seen(trace, `judge`)),
      expectKnob(`judge`, p.judge),
    ) ??
    pass,
  calibrations: [
    {
      name: `a knob that accepts an exponent`,
      law: `knobs`,
      history: { fixed: `1e3 is not digits` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `repro` ? { ...o, value: { value: 1000 } } : o,
        ),
    },
  ],
})
