/**
 * This oracle owns `verify`'s verdicts: `verifyKey` in `src/verify.ts`, which
 * checks a benchmark repo's key under the scorer's conditions. Its promise is
 * the row printed for each key class, OK exactly when the repro exits 1 on the
 * snapshot and, for some fix, exits 1 on `fix^` and 0 on `fix`, with the
 * reason on each row that is not OK; the reason on each unusable bug; the
 * warning on each look-alike line; and the cap on repros running at once. It
 * owns `src/verify.ts#verifyKey`, with the repro runs it starts and the report
 * it builds.
 *
 * ```ts
 * verifyKey(repo) // → V1 OK: the snapshot exits 1, and a fix exits 1 on fix^ and 0 on fix
 * verifyKey(repo) // → V1 FAIL with its exits: the snapshot exits 0
 * verifyKey(repo) // → a root-only bug FAIL with its reason: only a root commit (V2)
 * verifyKey(repo) // → a WARN, not a failure, for an indented line that looks like a bug (V2)
 * verifyKey(repo) // → at most BUG_SEARCH_REPRO_PROCS repros at once, rows in key order (V4)
 * ```
 *
 * Why is a root-only bug a failure with a reason and not a bare row? Its only
 * fix commit has no parent, so no repro can exit 1 on `fix^`. Verify must say
 * why it is out, because the key line looks as if it has a fix. The same is
 * true of a bug whose key line names no commit of the clone: a reader sees a
 * FAIL with no cause otherwise.
 *
 * The verdict is a rule over three exits per fix, not a judgment of the
 * repro's content. An exit 1 on the snapshot with no fix that shows 1 then 0
 * fails, however plausible the repro looks, and a repro that exits 1 on a fix
 * is not a pass.
 *
 * How the oracle knows. A history is a key plan: up to five classes, each a
 * fix, a root-only bug, a bug with no commit in the clone, or a fix whose
 * repro file is missing, plus up to two look-alike lines and an optional
 * `BUG_SEARCH_REPRO_PROCS`. The key file may start with a byte order mark,
 * and the look-alike lines may open it, so the first one follows the mark: a
 * second read of the key that keeps the mark misses that line. The model reads the plan only: a fix's verdict is
 * the rule above, an unusable bug is a FAIL with its reason, and each
 * bug-looking look-alike is a WARN. The driver writes the key and the repro
 * files, runs `verifyKey` with an in-memory tree source, a runner that serves
 * the plan's exits and counts the repros in flight, and the commit list. No
 * repro process starts here; the one real run is `bug-search.verify.wiring`.
 *
 * Laws. For every bug, verify says OK exactly when its repro exits 1 on the
 * snapshot and, for some fix, exits 1 on `fix^` and 0 on `fix`; otherwise it
 * says FAIL with the exits that break the rule (verdict). For every key, each
 * unusable bug (no fix found in the key line, only a root commit, or a missing
 * repro) is a FAIL with its reason, and each indented or bulleted line that
 * looks like a bug gets a warning (unusable). For every verify run, at most
 * `BUG_SEARCH_REPRO_PROCS` repros run at once, and the results come back in
 * key order (concurrency).
 *
 * Limits: each run has up to five classes and two look-alike lines, with one
 * or two fix commits per class; the key parser and its unusable reasons are
 * `key.ts`'s, so this oracle takes the key's classification as written; the
 * concurrency law is "at most", so a run that is serial meets it.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { nodeReproRunner } from '../../src/repro.ts'
import { digestSnapshot } from '../../src/seal.ts'
import { verifyKey } from '../../src/verify.ts'
import type { ConstructedHistory, Observation } from '@tanstack/oracles'
import type { Repo } from '../../src/repos.ts'
import type { ExitStatus } from '../../src/repro.ts'
import type { TreeSource } from '../../src/trees.ts'

const DECIDED = `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24`
const DOC = `packages/bug-search/docs/adding-a-benchmark.md`

// ---------- the plan: a key, as the grammar generates it ----------

type Exit = 0 | 1 | 2 | `T`
type Kind = `fix` | `root` | `unknown` | `no repro`
interface Pair {
  before: Exit
  after: Exit
}
interface Cls {
  kind: Kind
  snap: Exit
  pairs: Array<Pair>
}
type Look = `indented bug` | `bulleted bug` | `prose`
interface Plan {
  procs: number | null
  classes: Array<Cls>
  looks: Array<Look>
  /** The key file starts with a byte order mark, as some editors write it. */
  bom: boolean
  /** The look-alike lines open the file, before the title, so the first one follows the BOM. */
  looksFirst: boolean
}

const exit = fc.constantFrom<Exit>(0, 1, 2, `T`)
const cls = fc.record({
  kind: fc.constantFrom<Kind>(
    `fix`,
    `fix`,
    `fix`,
    `root`,
    `unknown`,
    `no repro`,
  ),
  snap: exit,
  pairs: fc.array(fc.record({ before: exit, after: exit }), {
    minLength: 1,
    maxLength: 2,
  }),
})
const plan = fc.record({
  procs: fc.constantFrom<number | null>(null, 1, 2, 3, 4),
  classes: fc.array(cls, { minLength: 1, maxLength: 5 }),
  looks: fc.array(
    fc.constantFrom<Look>(`indented bug`, `bulleted bug`, `prose`),
    {
      maxLength: 2,
    },
  ),
  bom: fc.boolean(),
  looksFirst: fc.boolean(),
})

const hex = (name: string): string =>
  createHash(`sha1`).update(name).digest(`hex`)
const fixSha = (k: number, j: number): string => hex(`fix V${k + 1} ${j}`)
const rootSha = (k: number): string => hex(`root V${k + 1}`)
const unknownSha = (k: number): string => hex(`unknown V${k + 1}`)

/** The commit names a class line lists: a fix per pair, or the one root or unknown name. */
function shasOf(c: Cls, k: number): Array<string> {
  if (c.kind === `root`) return [rootSha(k)]
  if (c.kind === `unknown`) return [unknownSha(k)]
  return c.pairs.map((_, j) => fixSha(k, j))
}

function lookLine(look: Look, j: number): string {
  if (look === `indented bug`)
    return `  W${j + 1} | looks like a bug | call -> x | family: boundary`
  if (look === `bulleted bug`)
    return `- W${j + 1} | bullet | call -> x | family: boundary`
  return `  note ${j + 1}: indented prose, not a bug line`
}

// ---------- the model: what the rule says, from the plan alone ----------

const fixPasses = (c: Cls): boolean =>
  c.snap === 1 && c.pairs.some((p) => p.before === 1 && p.after === 0)

interface Owed {
  /** A fix that runs: its row is OK exactly when the rule holds. */
  verdict: Map<string, boolean>
  /** The snapshot's exit of each running fix, and its pairs: the reason a row gives. */
  snap: Map<string, Exit>
  pairs: Map<string, Array<Pair>>
  /** A FAIL row for each unusable bug, with the reason it gives. */
  unusable: Map<string, string>
  /** Every class's row (one that runs, has no repro, or is unusable), in key order. */
  order: Array<string>
  /** The trimmed look-alike lines, each of which gets a WARN row. */
  warned: Array<string>
  /** Lines that look like a bug line but are prose, which get no row. */
  quiet: Array<string>
  ok: number
  bad: number
  /** At most this many repros run at once. */
  cap: number
}

function owed(p: Plan): Owed {
  const verdict = new Map<string, boolean>()
  const snap = new Map<string, Exit>()
  const pairs = new Map<string, Array<Pair>>()
  const unusable = new Map<string, string>()
  const order: Array<string> = []
  p.classes.forEach((c, k) => {
    const id = `V${k + 1}`
    if (c.kind === `fix`) {
      verdict.set(id, fixPasses(c))
      snap.set(id, c.snap)
      pairs.set(id, c.pairs)
      order.push(id)
    } else if (c.kind === `root`) {
      unusable.set(id, `only a root commit`)
      order.push(id)
    } else if (c.kind === `unknown`) {
      unusable.set(id, `no fix sha found in the key line`)
      order.push(id)
    } else {
      unusable.set(id, `${id}.mjs`)
      order.push(id)
    }
  })
  const lines = p.looks.map((l, j) => lookLine(l, j).trim())
  const bugLike = p.looks
    .map((l, j) => (l === `prose` ? undefined : lines[j]!))
    .filter((x): x is string => x !== undefined)
  const quiet = p.looks
    .map((l, j) => (l === `prose` ? lines[j]! : undefined))
    .filter((x): x is string => x !== undefined)
  const ok = [...verdict.values()].filter(Boolean).length
  return {
    verdict,
    snap,
    pairs,
    unusable,
    order,
    warned: bugLike,
    quiet,
    ok,
    bad: verdict.size - ok + unusable.size,
    cap: p.procs ?? Number.POSITIVE_INFINITY,
  }
}

// ---------- the driver: a key on disk, and verifyKey run over it ----------

/** Seals a snapshot the way its setup does: a finished-marker beside it, with the digest of its files. */
function seal(snap: string): void {
  const d = digestSnapshot(snap)
  writeFileSync(
    join(dirname(snap), `snap.done.json`),
    JSON.stringify({
      url: `fixture`,
      cutoff: `fixture`,
      setup: [],
      contentHash: d.contentHash,
      files: d.files,
      seal: `fixture`,
    }),
  )
}

interface Fixture {
  repo: Repo
  trees: TreeSource
  commits: Array<string>
  runRepro: (repo: Repo, repro: string, root: string) => Promise<ExitStatus>
  peak: () => number
  /** The trees verify asked for of a bug whose repro is missing. */
  askedWithoutRepro: () => Array<string>
}

/** A key directory with its repro files, and the tree and runner it reads. */
function fixture(dir: string, p: Plan): Fixture {
  const snap = join(dir, `snap`)
  const keyDir = join(dir, `key`)
  const reproDir = join(keyDir, `repro`)
  mkdirSync(snap, { recursive: true })
  seal(snap)
  mkdirSync(reproDir, { recursive: true })
  const keyPath = join(keyDir, `ANSWER-KEY.md`)
  const commits: Array<string> = []
  const roots = new Set<string>()
  const noRepro = new Set<string>()
  const exits = new Map<string, ExitStatus>()
  const lines = [`# Answer key`]
  const n = p.classes.length
  p.classes.forEach((c, k) => {
    const id = `V${k + 1}`
    const shas = shasOf(c, k)
    // An unknown name is in no clone: it is never a commit the key can find.
    if (c.kind !== `unknown`) commits.push(...shas)
    if (c.kind === `root`) roots.add(shas[0]!)
    if (c.kind === `no repro`) for (const x of shas) noRepro.add(x)
    lines.push(
      `${id} | behavior ${k + 1} | call -> x | ${shas.join(` `)} | family: boundary`,
    )
    if (c.kind !== `no repro`) writeFileSync(join(reproDir, `${id}.mjs`), ``)
    // A class with a repro file may be run on the snapshot even when it is
    // unusable (a root-only bug's repro is run before the report says so).
    if (c.kind !== `no repro`) exits.set(`${id} ${snap}`, c.snap)
    if (c.kind === `fix` || c.kind === `no repro`) {
      c.pairs.forEach((pr, j) => {
        exits.set(`${id} ${fixSha(k, j)}-before`, pr.before)
        exits.set(`${id} ${fixSha(k, j)}-after`, pr.after)
      })
    }
  })
  const looks = p.looks.map((l, j) => lookLine(l, j))
  const all = p.looksFirst ? [...looks, ...lines] : [...lines, ...looks]
  writeFileSync(keyPath, `${p.bom ? `\uFEFF` : ``}${all.join(`\n`)}\n`)

  const treeOf = (rev: string): string | null => {
    if (rev.endsWith(`^`)) {
      const s = rev.slice(0, -1)
      return commits.includes(s) && !roots.has(s) ? `${s}-before` : null
    }
    return commits.includes(rev) ? `${rev}-after` : null
  }
  const asked: Array<string> = []
  const trees: TreeSource = {
    tree: (_repo, rev) => {
      asked.push(rev)
      return Promise.resolve(treeOf(rev))
    },
    // Whether the revision names a commit; no tree is built.
    has: (_repo, rev) => Promise.resolve(treeOf(rev) !== null),
  }
  let inFlight = 0
  let peak = 0
  const runRepro = async (
    _repo: Repo,
    repro: string,
    root: string,
  ): Promise<ExitStatus> => {
    const id = basename(repro, `.mjs`)
    // Earlier classes take longer, so their rows finish last: a run that
    // keeps no input order shows it.
    const ticks = n - (Number(id.slice(1)) - 1)
    inFlight++
    peak = Math.max(peak, inFlight)
    try {
      for (let t = 0; t < ticks; t++)
        await new Promise<void>((done) => setImmediate(done))
      const e = exits.get(`${id} ${root}`)
      if (e === undefined) throw new Error(`no exit for ${id} at ${root}`)
      return e
    } finally {
      inFlight--
    }
  }
  const repo: Repo = {
    name: `fixture`,
    split: `train`,
    full: join(dir, `full`),
    snap,
    key: keyPath,
    keyReproDir: reproDir,
    tsx: false,
    kind: `fixture`,
    area: `fixture`,
    hint: `fixture`,
    weak: [],
    contaminated: [],
    treeSetup: [],
    url: ``,
    cutoff: ``,
    setup: [],
  }
  return {
    repo,
    trees,
    commits,
    runRepro,
    peak: () => peak,
    askedWithoutRepro: () =>
      asked.filter((rev) => noRepro.has(rev.replace(/\^$/, ``))),
  }
}

async function drive(
  p: Plan,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), `verify-oracle-`))
  // The temp folder's name is random: the driver records the paths as relations.
  // Any value production gives reads as its text, so a check names it rather than crashing on it.
  const here = (text: unknown) => String(text).split(dir).join(`<dir>`)
  const saved = process.env.BUG_SEARCH_REPRO_PROCS
  try {
    const fx = fixture(dir, p)
    if (p.procs === null) delete process.env.BUG_SEARCH_REPRO_PROCS
    else process.env.BUG_SEARCH_REPRO_PROCS = String(p.procs)
    const rows: Array<string> = []
    let counts: { ok: number; bad: number } | null = null
    let returned: Array<string> | null = null
    let threw: string | undefined
    try {
      const r = await verifyKey(fx.repo, {
        trees: fx.trees,
        runRepro: fx.runRepro,
        print: (line) => rows.push(line),
        commits: () => Promise.resolve(fx.commits),
      })
      counts = { ok: r.ok, bad: r.bad }
      returned = r.lines.map(here)
    } catch (e) {
      threw = String(e)
    }
    observe(`rows`, rows.map(here))
    observe(`counts`, counts)
    observe(`returned`, returned)
    observe(`threw`, threw === undefined ? undefined : here(threw))
    observe(`peak`, fx.peak())
    observe(`trees without a repro`, fx.askedWithoutRepro())
  } finally {
    if (saved === undefined) delete process.env.BUG_SEARCH_REPRO_PROCS
    else process.env.BUG_SEARCH_REPRO_PROCS = saved
    rmSync(dir, { recursive: true, force: true })
  }
}

// ---------- the checks ----------

const seen = (trace: ReadonlyArray<Observation>, c: string): unknown =>
  trace.find((o) => o.checkpoint === c)?.value

interface Row {
  id: string
  verdict: string
  reason: string
}
function rowsOf(trace: ReadonlyArray<Observation>): Array<Row> {
  const lines = (seen(trace, `rows`) as Array<unknown> | undefined) ?? []
  // A row that is not text (production printed nothing for a bug) reads as its text, so the check names it.
  return lines.map((line) => {
    const [id = ``, verdict = ``, ...rest] = String(line).split(`\t`)
    return { id, verdict, reason: rest.join(`\t`) }
  })
}

function threwOf(trace: ReadonlyArray<Observation>) {
  return differs(`threw`, `verdict`, seen(trace, `threw`), undefined)
}

/** A tuple as Python prints it: numbers bare, the timeout's `T` quoted. */
const pyExit = (x: Exit): string => (typeof x === `number` ? `${x}` : `'${x}'`)
function reasonOf(o: Owed, id: string): string {
  const tuples = o.pairs
    .get(id)!
    .map((p) => `(${pyExit(p.before)}, ${pyExit(p.after)})`)
    .join(`, `)
  return `snap=${o.snap.get(id)} pairs=[${tuples}]`
}

function checkVerdict(_p: Plan, trace: ReadonlyArray<Observation>, o: Owed) {
  const threw = threwOf(trace)
  if (threw) return threw
  const rows = rowsOf(trace)
  for (const [id, ok] of o.verdict) {
    const r = rows.find((x) => x.id === id)
    if (!r)
      return differs(`rows`, `verdict`, `no row`, ok ? `OK` : `FAIL`) ?? pass
    const v = differs(`rows`, `verdict`, r.verdict, ok ? `OK` : `FAIL`)
    if (v) return v
    const want = reasonOf(o, id)
    if (r.reason !== want)
      return differs(`rows`, `verdict`, r.reason, want) ?? pass
  }
  const counts = seen(trace, `counts`) as { ok: number } | null
  const printed = seen(trace, `rows`) as Array<string>
  const summary = `${o.bad === 0 ? `OK` : `FAIL`} ${o.ok} ok, ${o.bad} failing`
  return (
    differs(`counts`, `verdict`, counts?.ok, o.ok) ??
    differs(`summary`, `verdict`, printed[printed.length - 1], summary) ??
    differs(`returned`, `verdict`, seen(trace, `returned`), printed) ??
    pass
  )
}

function checkUnusable(_p: Plan, trace: ReadonlyArray<Observation>, o: Owed) {
  const threw = threwOf(trace)
  if (threw) return threw
  const rows = rowsOf(trace)
  for (const [id, text] of o.unusable) {
    const r = rows.find((x) => x.id === id)
    if (!r || r.verdict !== `FAIL` || !r.reason.includes(text))
      return (
        differs(
          `rows`,
          `unusable`,
          r ? `${r.verdict} ${r.reason}` : `no row`,
          `FAIL with the reason ${text}`,
        ) ?? pass
      )
  }
  for (const line of o.warned) {
    const r = rows.find((x) => x.id === line)
    if (!r || r.verdict !== `WARN`)
      return (
        differs(`rows`, `unusable`, r ? r.verdict : `no row`, `WARN`) ?? pass
      )
  }
  for (const line of o.quiet) {
    const r = rows.find((x) => x.id === line)
    if (r) return differs(`rows`, `unusable`, r.verdict, `no row`) ?? pass
  }
  const counts = seen(trace, `counts`) as { bad: number } | null
  return (
    differs(`counts`, `unusable`, counts?.bad, o.bad) ??
    // A bug whose repro is missing gets no tree: its row needs only whether its fixes have a parent.
    differs(
      `trees without a repro`,
      `unusable`,
      seen(trace, `trees without a repro`),
      [],
    ) ??
    pass
  )
}

function checkConcurrency(
  _p: Plan,
  trace: ReadonlyArray<Observation>,
  o: Owed,
) {
  const threw = threwOf(trace)
  if (threw) return threw
  const peak = seen(trace, `peak`) as number
  if (peak > o.cap) return differs(`peak`, `concurrency`, peak, o.cap) ?? pass
  const ordered = new Set(o.order)
  const got = rowsOf(trace)
    .map((r) => r.id)
    .filter((id) => ordered.has(id))
  return differs(`rows`, `concurrency`, got, o.order) ?? pass
}

// ---------- the states and the constructed histories ----------

const STATE = {
  pass: `a fix that passes`,
  fail: `a fix that fails`,
  root: `a root-only fix`,
  unknown: `an unknown sha`,
  missing: `a missing repro`,
  look: `a look-alike bug line`,
  bomLook: `a look-alike first line after a BOM`,
  over: `more runs than the knob`,
} as const

function entered(p: Plan): Array<string> {
  const out: Array<string> = []
  const fixes = p.classes.filter((c) => c.kind === `fix`)
  if (fixes.some(fixPasses)) out.push(STATE.pass)
  if (fixes.some((c) => !fixPasses(c))) out.push(STATE.fail)
  if (p.classes.some((c) => c.kind === `root`)) out.push(STATE.root)
  if (p.classes.some((c) => c.kind === `unknown`)) out.push(STATE.unknown)
  if (p.classes.some((c) => c.kind === `no repro`)) out.push(STATE.missing)
  if (p.looks.some((l) => l !== `prose`)) out.push(STATE.look)
  if (p.bom && p.looksFirst && p.looks.length > 0 && p.looks[0] !== `prose`)
    out.push(STATE.bomLook)
  if (p.procs !== null && fixes.length > p.procs) out.push(STATE.over)
  return out
}

const withClass = (g: Plan, c: Cls): Plan => ({
  ...g,
  classes: [c, ...g.classes.slice(0, 4)],
})
const PASSES: Cls = { kind: `fix`, snap: 1, pairs: [{ before: 1, after: 0 }] }

const CONSTRUCTED: Array<ConstructedHistory<Plan>> = [
  {
    name: STATE.pass,
    enters: [STATE.pass],
    build: (g) => withClass(g, PASSES),
  },
  {
    name: STATE.fail,
    enters: [STATE.fail],
    build: (g) =>
      withClass(g, { kind: `fix`, snap: 0, pairs: [{ before: 1, after: 0 }] }),
  },
  {
    name: STATE.root,
    enters: [STATE.root],
    build: (g) =>
      withClass(g, { kind: `root`, snap: 1, pairs: [{ before: 1, after: 0 }] }),
  },
  {
    name: STATE.unknown,
    enters: [STATE.unknown],
    build: (g) =>
      withClass(g, {
        kind: `unknown`,
        snap: 1,
        pairs: [{ before: 1, after: 0 }],
      }),
  },
  {
    name: STATE.missing,
    enters: [STATE.missing],
    build: (g) =>
      withClass(g, {
        kind: `no repro`,
        snap: 1,
        pairs: [{ before: 1, after: 0 }],
      }),
  },
  {
    name: STATE.look,
    enters: [STATE.look],
    build: (g) => ({ ...g, looks: [`indented bug`, ...g.looks.slice(0, 1)] }),
  },
  {
    name: STATE.bomLook,
    enters: [STATE.bomLook, STATE.look],
    build: (g) => ({
      ...g,
      bom: true,
      looksFirst: true,
      looks: [`bulleted bug`, ...g.looks.slice(0, 1)],
    }),
  },
  {
    name: STATE.over,
    enters: [STATE.over],
    build: (g) => ({
      ...g,
      procs: 1,
      classes: [PASSES, PASSES, ...g.classes.slice(0, 3)],
    }),
  },
]

// Every constructed history runs in every property, so each property declares
// every state: each one is required, and a constructed history enters it.
const histories = {
  arbitrary: plan,
  runs: 100,
  fixedSeeds: [20261124],
  states: Object.values(STATE),
  constructed: CONSTRUCTED,
}

// ---------- the laws ----------

oracleProperty({
  id: `bug-search.verify.verdict`,
  law: {
    statement: `For every bug, verify says OK exactly when its repro exits 1 on the snapshot and, for some fix, exits 1 on fix^ and 0 on fix; otherwise it says FAIL, with the exits that break the rule.`,
    authority: `${DOC} §5, steps 1 and 2: the repro must exit 1 on the snapshot, and must exit 1 on <fix>^ and 0 on <fix> for at least one of the fixes.`,
    limits: `The rule reads one run per tree and the exits the repro gives; whether the repro is a correct test of the bug is the key's question. Keys have up to five classes with up to two fixes each, and a repro's exit is taken as given by the runner.`,
  },
  owns: [`src/verify.ts#verifyKey`],
  histories,
  model: owed,
  reached: entered,
  driver: drive,
  check: checkVerdict,
  calibrations: [
    {
      name: `a fix that passes the rule printed as FAIL`,
      law: `verdict`,
      history: { constructed: STATE.pass },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `rows`
            ? {
                ...o,
                value: (o.value as Array<string>).map((r) =>
                  r.replace(/\tOK\t/, `\tFAIL\tsnap=0`),
                ),
              }
            : o,
        ),
    },
  ],
})

oracleProperty({
  id: `bug-search.verify.unusable`,
  law: {
    statement: `For every key, each unusable bug (no fix sha found in the key line, only a root commit, or a missing repro) is a FAIL with its reason, verify builds no tree for a bug whose repro is missing, and each indented or bulleted line that looks like a bug gets a warning.`,
    authority: `${DOC} §5 and §Live fixes (verify reports a key line whose sha the clone lacks as "no fix sha found in the key line"). ${DECIDED}: verify fails unusable bugs and warns about look-alike lines. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-02: verify builds no tree for a bug whose repro is missing.`,
    limits: `The key's own parse and its unusable reasons are key.ts's; this oracle judges what verify prints for the classification the key gives. A line is look-alike when it is indented or bulleted and starts with a bug id and " | ".`,
  },
  owns: [`src/verify.ts#verifyKey`],
  histories,
  model: owed,
  reached: entered,
  driver: drive,
  check: checkUnusable,
  calibrations: [
    {
      name: `a bug without its repro gets its trees built`,
      law: `unusable`,
      history: { constructed: STATE.missing },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `trees without a repro`
            ? { ...o, value: [`f1`] }
            : o,
        ),
    },
    {
      name: `a root-only bug printed without its reason`,
      law: `unusable`,
      history: { constructed: STATE.root },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `rows`
            ? {
                ...o,
                value: (o.value as Array<string>).map((r) =>
                  r.endsWith(`only a root commit`)
                    ? r.split(`\t`).slice(0, 2).join(`\t`)
                    : r,
                ),
              }
            : o,
        ),
    },
    {
      name: `a look-alike bug line with no warning`,
      law: `unusable`,
      history: { constructed: STATE.look },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `rows`
            ? {
                ...o,
                value: (o.value as Array<string>).filter(
                  (r) => !r.includes(`\tWARN\t`),
                ),
              }
            : o,
        ),
    },
  ],
})

oracleProperty({
  id: `bug-search.verify.concurrency`,
  law: {
    statement: `For every verify run, at most BUG_SEARCH_REPRO_PROCS repros run at once, and the results come back in key order.`,
    authority: `README.md, Commands (environment): "\`BUG_SEARCH_REPRO_PROCS\` (a cap on repro processes; no cap when unset)". ${DECIDED}: the cap bounds verify's repros too.`,
    limits: `"At most" is the law: a serial run meets it. The completion order is set by a runner that yields a number of turns per class, not by time.`,
  },
  owns: [`src/verify.ts#verifyKey`],
  histories,
  model: owed,
  reached: entered,
  driver: drive,
  check: checkConcurrency,
  calibrations: [
    {
      name: `repros above the knob run at once`,
      law: `concurrency`,
      history: { constructed: STATE.over },
      corrupt: (trace, p) =>
        trace.map((o) =>
          o.checkpoint === `peak` ? { ...o, value: (p.procs ?? 0) + 1 } : o,
        ),
    },
  ],
})

// ---------- S4: verify refuses a changed sealed snapshot ----------

const SNAP_FILES = [`a.txt`, `b.txt`, `c.txt`] as const
/** The sealed fixture's one fix commit. */
const FIX = `ab`.repeat(20)
const ADDED = `d.txt`
interface SnapEdit {
  edit: `none` | `change` | `add` | `remove`
  target: (typeof SNAP_FILES)[number]
}
const snapEdit = fc.record({
  edit: fc.constantFrom<SnapEdit[`edit`]>(`none`, `change`, `add`, `remove`),
  target: fc.constantFrom(...SNAP_FILES),
})
interface Named {
  changed: Array<string>
  added: Array<string>
  removed: Array<string>
}
function namedBy(e: SnapEdit): Named {
  return {
    changed: e.edit === `change` ? [e.target] : [],
    added: e.edit === `add` ? [ADDED] : [],
    removed: e.edit === `remove` ? [e.target] : [],
  }
}
const SNAP_STATE = {
  changed: `a changed file`,
  added: `an added file`,
  removed: `a removed file`,
  same: `an unchanged snapshot`,
} as const
function snapEntered(e: SnapEdit): Array<string> {
  if (e.edit === `change`) return [SNAP_STATE.changed]
  if (e.edit === `add`) return [SNAP_STATE.added]
  if (e.edit === `remove`) return [SNAP_STATE.removed]
  return [SNAP_STATE.same]
}
const SNAP_CONSTRUCTED: Array<ConstructedHistory<SnapEdit>> = [
  {
    name: SNAP_STATE.changed,
    enters: [SNAP_STATE.changed],
    build: () => ({ edit: `change`, target: `a.txt` }),
  },
  {
    name: SNAP_STATE.added,
    enters: [SNAP_STATE.added],
    build: () => ({ edit: `add`, target: `a.txt` }),
  },
  {
    name: SNAP_STATE.removed,
    enters: [SNAP_STATE.removed],
    build: () => ({ edit: `remove`, target: `b.txt` }),
  },
  {
    name: SNAP_STATE.same,
    enters: [SNAP_STATE.same],
    build: () => ({ edit: `none`, target: `a.txt` }),
  },
]

async function driveSealed(
  e: SnapEdit,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), `verify-sealed-`))
  // Any value production gives reads as its text, so a check names it rather than crashing on it.
  const here = (text: unknown) => String(text).split(dir).join(`<dir>`)
  try {
    const snap = join(dir, `snap`)
    mkdirSync(snap)
    for (const f of SNAP_FILES) writeFileSync(join(snap, f), `one\n`)
    seal(snap)
    if (e.edit === `change`) writeFileSync(join(snap, e.target), `two\n`)
    if (e.edit === `add`) writeFileSync(join(snap, ADDED), `new\n`)
    if (e.edit === `remove`) rmSync(join(snap, e.target))
    const keyDir = join(dir, `key`)
    const reproDir = join(keyDir, `repro`)
    mkdirSync(reproDir, { recursive: true })
    const keyPath = join(keyDir, `ANSWER-KEY.md`)
    // One class with its repro and its two trees: an intact snapshot runs it (snapshot, fix^, fix), a changed one
    // is refused before the first repro.
    writeFileSync(
      keyPath,
      `# Answer key\n\nB1 | behavior | example | ${FIX} | 2026-01-01\n`,
    )
    writeFileSync(join(reproDir, `B1.mjs`), `process.exit(1)\n`)
    const repo: Repo = {
      name: `fixture`,
      split: `train`,
      full: join(dir, `full`),
      snap,
      key: keyPath,
      keyReproDir: reproDir,
      tsx: false,
      kind: `fixture`,
      area: `fixture`,
      hint: `fixture`,
      weak: [],
      contaminated: [],
      treeSetup: [],
      url: ``,
      cutoff: ``,
      setup: [],
    }
    const rows: Array<string> = []
    let runs = 0
    let threw: string | undefined
    try {
      await verifyKey(repo, {
        trees: {
          tree: (_r, rev) =>
            Promise.resolve(join(dir, rev.endsWith(`^`) ? `before` : `after`)),
          has: () => Promise.resolve(true),
        },
        runRepro: () => {
          runs++
          return Promise.resolve(1)
        },
        print: (line) => rows.push(line),
        commits: () => Promise.resolve([FIX]),
      })
    } catch (x) {
      threw = here(String(x))
    }
    observe(`threw`, threw)
    observe(`runs`, runs)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function checkSealed(
  _e: SnapEdit,
  trace: ReadonlyArray<Observation>,
  named: Named,
) {
  const threw = seen(trace, `threw`) as string | undefined
  const names = [
    ...named.changed.map((n) => `changed: ${n}`),
    ...named.added.map((n) => `added: ${n}`),
    ...named.removed.map((n) => `removed: ${n}`),
  ]
  // An intact snapshot is scored: its one class runs its repro on the snapshot, fix^ and fix.
  if (names.length === 0)
    return (
      differs(`threw`, `sealed`, threw, undefined) ??
      differs(`runs`, `sealed`, seen(trace, `runs`), 3) ??
      pass
    )
  if (threw === undefined)
    return differs(`threw`, `sealed`, `scored`, `refused`) ?? pass
  if (!threw.includes(`refusing to score`))
    return differs(`threw`, `sealed`, threw, `refusing to score`) ?? pass
  for (const n of names)
    if (!threw.includes(n))
      return differs(`threw`, `sealed`, threw, `naming ${n}`) ?? pass
  return differs(`runs`, `sealed`, seen(trace, `runs`), 0) ?? pass
}

oracleProperty({
  id: `bug-search.verify.sealed`,
  law: {
    statement: `For every sealed snapshot changed after sealing, verify refuses to score and names every changed, added and removed path.`,
    authority: `packages/bug-search/README.md, Sealed snapshots and trees: "\`verify\` and \`prefix\` recompute the digest first; on a mismatch they stop and name the changed, added and removed files." This is approved law S4.`,
    limits: `Judges verify only; prefix's refusal is its own oracle's. A fixture is sealed with the real digest of its files, as the setup does. Each edit touches one file: a change, an addition, or a removal.`,
  },
  owns: [`src/verify.ts#verifyKey`],
  histories: {
    arbitrary: snapEdit,
    runs: 60,
    fixedSeeds: [20261124],
    states: Object.values(SNAP_STATE),
    constructed: SNAP_CONSTRUCTED,
  },
  model: namedBy,
  reached: snapEntered,
  driver: driveSealed,
  check: checkSealed,
  calibrations: [
    {
      name: `a refusal that names no path`,
      law: `sealed`,
      history: { constructed: SNAP_STATE.changed },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `threw` && typeof o.value === `string`
            ? { ...o, value: `refusing to score` }
            : o,
        ),
    },
  ],
})

// ---------- the integration run: the wiring only ----------

const REPRO_ABSENT_BUG = `import { existsSync } from 'node:fs'\nconst bug = existsSync(process.argv[2] + '/bug.txt')\nconsole.log(bug ? 'BUG: present' : 'OK: absent')\nprocess.exit(bug ? 1 : 0)\n`
const REPRO_NEVER = `console.log('OK: never reproduces')\nprocess.exit(0)\n`

async function driveWiring(
  _scenario: string,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), `verify-wiring-`))
  try {
    // Two tiny trees: the bug is in the snapshot and in fix^, not in fix.
    const snap = join(dir, `snap`)
    const before = join(dir, `before`)
    const after = join(dir, `after`)
    for (const d of [snap, before, after]) mkdirSync(d, { recursive: true })
    writeFileSync(join(snap, `bug.txt`), ``)
    writeFileSync(join(before, `bug.txt`), ``)
    seal(snap)
    const keyDir = join(dir, `key`)
    const reproDir = join(keyDir, `repro`)
    mkdirSync(reproDir, { recursive: true })
    writeFileSync(join(reproDir, `V1.mjs`), REPRO_ABSENT_BUG)
    writeFileSync(join(reproDir, `V2.mjs`), REPRO_NEVER)
    const fixed = hex(`wiring V1`)
    const never = hex(`wiring V2`)
    const keyPath = join(keyDir, `ANSWER-KEY.md`)
    writeFileSync(
      keyPath,
      `V1 | bug gone in the fix | call -> x | ${fixed} | family: boundary\nV2 | never reproduces | call -> x | ${never} | family: boundary\n`,
    )
    const commits = [fixed, never]
    const treeOf = (rev: string): string | null => {
      const s = rev.endsWith(`^`) ? rev.slice(0, -1) : rev
      if (!commits.includes(s)) return null
      return rev.endsWith(`^`) ? before : after
    }
    const trees: TreeSource = {
      tree: (_repo, rev) => Promise.resolve(treeOf(rev)),
      has: (_repo, rev) => Promise.resolve(treeOf(rev) !== null),
    }
    const repo: Repo = {
      name: `wiring`,
      split: `train`,
      full: join(dir, `full`),
      snap,
      key: keyPath,
      keyReproDir: reproDir,
      tsx: false,
      kind: `fixture`,
      area: `fixture`,
      hint: `fixture`,
      weak: [],
      contaminated: [],
      treeSetup: [],
      url: ``,
      cutoff: ``,
      setup: [],
    }
    const rows: Array<string> = []
    const r = await verifyKey(repo, {
      trees,
      runRepro: nodeReproRunner(20, `node`, join(dir, `tmp`)),
      print: (line) => rows.push(line),
      commits: () => Promise.resolve(commits),
    })
    observe(`rows`, rows)
    observe(`counts`, { ok: r.ok, bad: r.bad })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// The exits the two real repros return on the snapshot, fix^ and fix: V1 is
// present on the snapshot and in fix^, and gone in fix; V2 never reproduces.
const DESIGN: ReadonlyArray<{
  id: string
  snap: number
  before: number
  after: number
}> = [
  { id: `V1`, snap: 1, before: 1, after: 0 },
  { id: `V2`, snap: 0, before: 0, after: 0 },
]
const WIRED = Object.fromEntries(
  DESIGN.map((d) => [
    d.id,
    d.snap === 1 && d.before === 1 && d.after === 0 ? `OK` : `FAIL`,
  ]),
) as Record<string, string>

oracleProperty({
  id: `bug-search.verify.wiring`,
  law: {
    statement: `For every bug on two real trees, verify's verdict is the one the rule of bug-search.verify.verdict gives on the exits its real repro processes return.`,
    authority: `${DOC} §5, steps 1 and 2, run through the real runner: this is the integration run for the wiring of that rule to node processes.`,
    limits: `One scenario, two classes, real node processes for three exit codes each. The rule itself is judged by bug-search.verify.verdict.`,
  },
  owns: [`src/verify.ts#verifyKey`, `src/repro.ts#nodeReproRunner`],
  histories: { enumerated: [`two real trees`] },
  label: (s) => s,
  timeout: 60_000,
  model: () => WIRED,
  driver: driveWiring,
  check: (_s, trace, expected) => {
    const rows = (seen(trace, `rows`) as Array<string> | undefined) ?? []
    for (const [id, verdict] of Object.entries(expected)) {
      const r = rows.find((line) => String(line).split(`\t`)[0] === id)
      const got = r ? String(r).split(`\t`)[1] : `no row`
      const v = differs(`rows`, `verdict`, got, verdict)
      if (v) return v
    }
    return pass
  },
  calibrations: [
    {
      name: `a real OK printed as FAIL`,
      law: `verdict`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `rows`
            ? {
                ...o,
                value: (o.value as Array<string>).map((r) =>
                  r.replace(/^V1\tOK\t/, `V1\tFAIL\t`),
                ),
              }
            : o,
        ),
    },
  ],
})
