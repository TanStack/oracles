/**
 * The judge oracles' driver: runs production's `judgeItems`, `CacheOnlyJudge`
 * and `ClaudeJudge` on the plans of `judge-model.ts`. Each history works in a
 * temporary directory removed when its driver returns. No model is called:
 * `judgeItems` gets a fake judge object that reads the batch file it is
 * handed, and the Claude judge gets a `claude` script put first on PATH.
 */
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, relative } from 'node:path'
import { CacheOnlyJudge, ClaudeJudge, judgeItems } from '../../src/judge.ts'
import { byJson, pairTime, range } from './judge-model.ts'
import type {
  BatchH,
  CachePlan,
  ClaudeH,
  ClaudeMode,
  OnlyH,
  PairsH,
  RunP,
  Value,
  View,
} from './judge-model.ts'
import type { Judge, JudgeRequest, PendingItem } from '../../src/judge.ts'

type Observe = (checkpoint: string, value: unknown) => void

/** One entry of a batch file, as the judge reads it. */
interface BatchEntry {
  id: string
  finding: string
  repro: string
  candidates: Record<string, string>
}

const reportError = (observe: Observe, e: unknown) =>
  observe(`threw`, e instanceof Error ? e.message : String(e))

/** The entries of a batch file, read the way a judge reads them. */
function readBatch(inPath: string): Array<BatchEntry> {
  return JSON.parse(readFileSync(inPath, `utf8`)) as Array<BatchEntry>
}

const byPathPair = (
  a: readonly [string, unknown],
  b: readonly [string, unknown],
) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)

// ---------- J1: batches and retries ----------

export async function driveBatches(h: BatchH, observe: Observe): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), `judge-batches-`))
  const dir = join(root, `r`)
  const home = process.cwd()
  try {
    const sub = join(dir, `repros`, `famA`)
    // A call with no requests may come before its judge folder exists (prefix makes it only for a request).
    if (h.requests > 0) mkdirSync(sub, { recursive: true })
    // A relative request is named from the working directory, the run directory.
    if (h.relative && h.requests > 0) process.chdir(dir)
    const paths = range(h.requests).map((i) =>
      h.relative ? `${i}` : join(sub, `${i + 1}.txt`),
    )
    paths.forEach((p, i) =>
      writeFileSync(h.relative ? join(dir, p) : p, `flip ${i + 1}\n`),
    )
    const index = new Map(paths.map((p, i) => [p, i]))
    // A pair id holds the time and the process, so the trace names each id by its order of first appearance, in the
    // batch and in the file names alike: the check still sees whether the files are named by the batch's own id.
    const labels = new Map<string, string>()
    const label = (id: string) => {
      if (!labels.has(id)) labels.set(id, `p${labels.size}`)
      return labels.get(id)!
    }
    const named = (req: JudgeRequest, path: string) =>
      relative(dir, path).split(req.batch).join(label(req.batch))
    const judge: Judge = {
      decide(req: JudgeRequest): Promise<Record<string, unknown>> {
        // What the judge is given: the request's fields, and the batch file it reads.
        observe(`call`, {
          attempt: req.attempt,
          batch: label(req.batch),
          repo: req.repo,
          inPath: named(req, req.inPath),
          outPath: named(req, req.outPath),
          size: req.entries.length,
          ids: req.entries.map((e) => index.get(e.id)!),
          file: readBatch(req.inPath).map((e) => index.get(e.id)!),
        })
        const mode = h.modes[req.attempt]!
        if (mode === `throw`)
          return Promise.reject(new Error(`the judge failed`))
        // A non-object answer of each kind, as a judge may write it.
        if (mode === `array`)
          return Promise.resolve([`K1`] as unknown as Record<string, unknown>)
        if (mode === `string`)
          return Promise.resolve(`K1` as unknown as Record<string, unknown>)
        if (mode === `null`)
          return Promise.resolve(null as unknown as Record<string, unknown>)
        const out: Record<string, unknown> = {}
        for (const e of req.entries) {
          const r = h.replies[req.attempt]![index.get(e.id)!]!
          if (r.kind === `answer`) out[e.id] = r.value
          else if (r.kind === `undefined`) out[e.id] = undefined
        }
        return Promise.resolve(out)
      },
    }
    const items: Array<PendingItem> = paths.map((p) => ({
      repro: p,
      candidates: [`K1`, `K2`],
    }))
    const keyLines = new Map([
      [`K1`, `K1 | behavior one`],
      [`K2`, `K2 | behavior two`],
    ])
    const got = await judgeItems(`r`, dir, items, keyLines, judge, {
      batchSize: h.batchSize,
      parallel: h.parallel,
      attempts: h.attempts,
    })
    observe(
      `verdict`,
      Object.entries(got.verdict)
        .map(([p, v]) => [index.get(p)!, v] as const)
        .sort((a, b) => a[0] - b[0]),
    )
    observe(`missing`, got.missing)
  } catch (e) {
    reportError(observe, e)
  } finally {
    if (h.relative) process.chdir(home)
    rmSync(root, { recursive: true, force: true })
  }
}

// ---------- J2: the cache ----------

/** Writes a run's repro files and findings table, as the scoring run leaves them. */
function writeRun(dir: string, run: RunP): void {
  mkdirSync(join(dir, `repros`, `famA`), { recursive: true })
  mkdirSync(join(dir, `out`), { recursive: true })
  for (const it of run.items) writeFileSync(join(dir, it.path), it.text)
  const rows = run.items
    .filter((it) => it.finding !== ``)
    .map((it) => it.finding)
  // A run without a findings table leaves none: an earlier run's table is removed.
  const table = join(dir, `out`, `famA.md`)
  if (run.table) writeFileSync(table, rows.join(`\n`) + `\n`)
  else rmSync(table, { force: true })
}

/** What the judge reads of one entry of its batch file. */
function viewOfEntry(path: string, e: BatchEntry): View {
  return {
    path,
    finding: e.finding,
    repro: e.repro,
    candidates: Object.entries(e.candidates).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    ),
  }
}

export async function driveCache(
  plan: CachePlan,
  observe: Observe,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), `judge-cache-`))
  // The run directory holds the repo directory `r`; a move copies the run directory.
  let runRoot = join(root, `run-0`)
  try {
    for (const [r, run] of plan.runs.entries()) {
      if (r > 0 && run.move) {
        const next = join(root, `run-${r}`)
        cpSync(runRoot, next, { recursive: true })
        runRoot = next
      }
      const here = join(runRoot, `r`)
      writeRun(here, run)
      const planned = new Map(run.items.map((it) => [it.path, it]))
      const asked: Array<[string, number]> = []
      const views: Array<View> = []
      const judge: Judge = {
        decide(req: JudgeRequest): Promise<Record<string, unknown>> {
          const out: Record<string, unknown> = {}
          for (const e of readBatch(req.inPath)) {
            const path = relative(here, e.id)
            const it = planned.get(path)!
            asked.push([path, req.attempt])
            views.push(viewOfEntry(path, e))
            if (req.attempt === 0 ? it.firstTry : it.retry)
              out[e.id] = it.answer
          }
          // As `claude` does: the answer is written to the file the request names, then returned.
          writeFileSync(req.outPath, JSON.stringify(out))
          return Promise.resolve(out)
        },
      }
      const items: Array<PendingItem> = run.items
        .filter((it) => it.present)
        .map((it) => ({ repro: join(here, it.path), candidates: it.passed }))
      const keyLines = new Map<string, string>([
        [`K1`, run.keyLines.K1],
        [`K2`, run.keyLines.K2],
      ])
      const pairsIn = () =>
        readdirSync(here).filter((f) => f.startsWith(`judge-in-`)).length
      // Every judge file in the folder: a pair is two, and nothing else of a call (its judge's answer file) is left.
      const judgeFiles = () =>
        readdirSync(here).filter((f) => f.startsWith(`judge-`)).length
      const before = pairsIn()
      const filesBefore = judgeFiles()
      const got = await judgeItems(`r`, here, items, keyLines, judge, {
        batchSize: plan.batchSize,
        parallel: 2,
        attempts: 2,
      })
      // The pairs this run wrote: a batch that asks nothing writes none.
      observe(`pairs:${r}`, pairsIn() - before)
      observe(`files:${r}`, judgeFiles() - filesBefore)
      observe(`asked:${r}`, [...asked].sort(byJson))
      observe(`view:${r}`, [...views].sort(byJson))
      observe(
        `verdict:${r}`,
        Object.entries(got.verdict)
          .map(([p, v]) => [relative(here, p), v as Value] as const)
          .sort(byPathPair),
      )
      observe(`missing:${r}`, got.missing)
    }
  } catch (e) {
    reportError(observe, e)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

// ---------- the fake `claude` on PATH ----------

/**
 * The fake `claude`: one script for the whole process, configured per history
 * by the directory in JUDGE_FAKE_CLAUDE. Its `mode` file says what it does, its
 * `answer` file is the object it writes, and it logs its arguments to `log`,
 * one per line and then a `---` line. It writes the batch's out file itself,
 * without reading the batch, so no model is involved. A new executable costs
 * a macOS first-run check on every spawn, so one script is written once.
 */
const CLAUDE_SCRIPT = `#!/bin/sh
D="$JUDGE_FAKE_CLAUDE"
for a in "$@"; do printf '%s\\n' "$a" >> "$D/log"; done
printf '%s\\n' '---' >> "$D/log"
read -r MODE < "$D/mode"
OUT=\${2#*Write }
OUT=\${OUT%% as a JSON object*}
case "$MODE" in
  answer) read -r ANS < "$D/answer"; printf '%s' "$ANS" > "$OUT" ;;
  answer-exit1) read -r ANS < "$D/answer"; printf '%s' "$ANS" > "$OUT"; exit 1 ;;
  array) printf '%s' '["K1"]' > "$OUT" ;;
  json-null) printf '%s' 'null' > "$OUT" ;;
  json-string) printf '%s' '"K1"' > "$OUT" ;;
  json-number) printf '%s' '7' > "$OUT" ;;
  invalid) printf '%s' '{not json' > "$OUT" ;;
  hang) read -r ANS < "$D/answer"; printf '%s' "$ANS" > "$OUT"; echo $$ > "$D/pid"; sleep 30 ;;
esac
printf '%s\\n' '{"total_cost_usd": 0}'
`

let fakeBin: string | undefined

/** The directory holding the one fake `claude`, written on first use. */
function fakeClaudeBin(): string {
  if (fakeBin === undefined) {
    fakeBin = mkdtempSync(join(tmpdir(), `judge-fake-claude-`))
    writeFileSync(join(fakeBin, `claude`), CLAUDE_SCRIPT)
    chmodSync(join(fakeBin, `claude`), 0o755)
    const dir = fakeBin
    process.once(`exit`, () => rmSync(dir, { recursive: true, force: true }))
  }
  return fakeBin
}

/**
 * Configures the fake `claude` for one history in `config`, then runs `fn`
 * with it first on PATH; PATH and the variable are put back afterwards.
 */
async function withFakeClaude<T>(
  config: string,
  mode: ClaudeMode,
  answer: Record<string, string>,
  fn: () => Promise<T>,
): Promise<T> {
  mkdirSync(config, { recursive: true })
  writeFileSync(join(config, `mode`), `${mode}\n`)
  writeFileSync(join(config, `answer`), `${JSON.stringify(answer)}\n`)
  writeFileSync(join(config, `log`), ``)
  const saved = {
    path: process.env.PATH,
    config: process.env.JUDGE_FAKE_CLAUDE,
  }
  process.env.PATH = `${fakeClaudeBin()}${delimiter}${saved.path ?? ``}`
  process.env.JUDGE_FAKE_CLAUDE = config
  try {
    return await fn()
  } finally {
    if (saved.path === undefined) delete process.env.PATH
    else process.env.PATH = saved.path
    if (saved.config === undefined) delete process.env.JUDGE_FAKE_CLAUDE
    else process.env.JUDGE_FAKE_CLAUDE = saved.config
  }
}

/** The number of calls the fake `claude` logged. */
function spawnCount(log: string): number {
  return argLines(log).filter((l) => l === `---`).length
}
function argLines(log: string): Array<string> {
  return readFileSync(log, `utf8`).split(`\n`)
}
/** The arguments of the first call the fake `claude` logged. */
function argsOf(log: string): Array<string> {
  const lines = argLines(log)
  return lines.slice(0, lines.indexOf(`---`))
}

// ---------- J3a: the cache-only judge ----------

export async function driveOnly(h: OnlyH, observe: Observe): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), `judge-only-`))
  const config = join(root, `config`)
  try {
    await withFakeClaude(config, `silent`, {}, async () => {
      const ids = range(h.entries).map((i) => join(root, `${i + 1}.txt`))
      const entries = ids.map((id) => ({
        id,
        finding: `00:00:00 | 1 | oracle | law |`,
        repro: `flip`,
        candidates: { K1: `K1 | behavior one` },
      }))
      const judge: Judge = new CacheOnlyJudge()
      // The result's form before it is awaited: an untyped caller that chains `.then` sees a bare value as a crash.
      const result: unknown = judge.decide({
        repo: `r`,
        batch: `0`,
        attempt: 0,
        inPath: join(root, `judge-in-0.json`),
        outPath: join(root, `judge-out-0.json`),
        entries,
      })
      let got: unknown
      if (typeof (result as { then?: unknown } | null)?.then !== `function`)
        observe(`result`, { form: `bare` })
      else
        try {
          got = await result
          observe(`result`, {
            form: `resolved`,
            object: !!got && typeof got === `object` && !Array.isArray(got),
          })
        } catch {
          observe(`result`, { form: `rejected` })
        }
      const answered =
        got && typeof got === `object` && !Array.isArray(got)
          ? range(ids.length).filter(
              (i) =>
                Object.hasOwn(got, ids[i]!) &&
                (got as Record<string, unknown>)[ids[i]!] !== undefined,
            )
          : []
      observe(`answered`, answered)
    })
    observe(`spawns`, spawnCount(join(config, `log`)))
  } catch (e) {
    reportError(observe, e)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

// ---------- J3b: the Claude judge ----------

export async function driveClaude(h: ClaudeH, observe: Observe): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), `judge-claude-`))
  const dir = join(root, `r`)
  const config = join(root, `config`)
  const log = join(config, `log`)
  const normalize = (s: string) => s.split(root).join(`<root>`)
  try {
    mkdirSync(join(dir, `repros`, `famA`), { recursive: true })
    const entries = range(h.entries).map((i) => ({
      id: join(dir, `repros`, `famA`, `${i + 1}.txt`),
      finding: `00:00:00 | ${i + 1} | oracle | law |`,
      repro: `flip ${i + 1}`,
      candidates: { K1: `K1 | behavior one`, K2: `K2 | behavior two` },
    }))
    // The object the process writes for these entries, as the plan says.
    const written: Record<string, string> = {}
    entries.forEach((e, i) => {
      const a = h.answers[i]
      if (a !== null && a !== undefined) written[e.id] = a
    })
    const inPath = join(dir, `judge-in-0.json`)
    const outPath = join(dir, `judge-out-0.json`)
    writeFileSync(inPath, JSON.stringify(entries))
    // A stale verdict file that a silent judge must not be read through.
    if (h.mode === `stale`)
      writeFileSync(outPath, JSON.stringify({ [entries[0]!.id]: `K2` }))
    await withFakeClaude(config, h.mode, written, async () => {
      // A call that hangs passes its limit in a fraction of a second; every other call has a minute.
      const judge = new ClaudeJudge({
        timeoutSec: h.mode === `hang` ? 0.3 : 60,
      })
      let outcome: { answer: Record<string, unknown> | null; threw: boolean }
      try {
        // The driver's own bound: a call its limit does not stop is an error the check rejects.
        const got = await Promise.race([
          judge.decide({
            repo: `r`,
            batch: `0`,
            attempt: 0,
            inPath,
            outPath,
            entries,
          }),
          new Promise<never>((_, reject) =>
            AbortSignal.timeout(10_000).addEventListener(`abort`, () =>
              reject(new Error(`the call passed the driver's 10 s bound`)),
            ),
          ),
        ])
        outcome = {
          answer: Object.fromEntries(
            Object.entries(got).map(([id, v]) => [relative(dir, id), v]),
          ),
          threw: false,
        }
      } catch {
        outcome = { answer: null, threw: true }
      }
      observe(`outcome`, outcome)
      if (h.mode === `hang`) {
        // The process the limit stopped: gone, by the pid it recorded.
        const pid = Number(readFileSync(join(config, `pid`), `utf8`))
        let gone = false
        for (let i = 0; i < 50 && !gone; i++) {
          try {
            process.kill(pid, 0)
            await new Promise((r) => setTimeout(r, 10))
          } catch {
            gone = true
          }
        }
        observe(`stopped`, gone)
      }
    })
    observe(`argv`, argsOf(log).map(normalize))
  } catch (e) {
    reportError(observe, e)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

// ---------- the cache pairs: malformed pairs, and the newer pair ----------

const PAIR_BASE_SECONDS = 1_700_000_000

/** The pair files a history names, then one judgeItems call over its requests (each judged `K2` when asked). */
export async function drivePairs(h: PairsH, observe: Observe): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), `judge-pairs-`))
  const dir = join(root, `r`)
  const sub = join(dir, `repros`, `famA`)
  const home = process.cwd()
  // A relative request is named from the working directory, the run directory: `0`, `1`, …
  const fileOf = (i: number) =>
    h.relative ? join(dir, `${i}`) : join(sub, `${i + 1}.txt`)
  const idOf = (i: number) => (h.relative ? `${i}` : join(sub, `${i + 1}.txt`))
  // A relative id is already the request's name within the run (the working folder's real path can differ from dir's).
  const nameOf = (id: string) => (h.relative ? id : relative(dir, id))
  try {
    mkdirSync(sub, { recursive: true })
    mkdirSync(join(dir, `out`), { recursive: true })
    const rows = range(h.requests).map(
      (i) => `00:00:00 | ${i + 1} | oracle | law |`,
    )
    range(h.requests).forEach((i) => writeFileSync(fileOf(i), `flip ${i + 1}`))
    writeFileSync(join(dir, `out`, `famA.md`), rows.join(`\n`) + `\n`)
    // A relative request has no findings table: its finding line is empty.
    const entry = (i: number) => ({
      id: idOf(i),
      finding: h.relative ? `` : rows[i]!,
      repro: `flip ${i + 1}`,
      candidates: { K1: `K1 | behavior one`, K2: `K2 | behavior two` },
    })
    h.pairs.forEach((p, k) => {
      const covered = range(h.requests).filter((i) => p.covers[i])
      const entries = covered.map(entry)
      const out: Record<string, string> = {}
      for (const i of covered) {
        const a = p.answers[i]!
        if (a !== `absent`) out[entry(i).id] = a
      }
      const inPath = join(dir, `judge-in-${k}.json`)
      const outPath = join(dir, `judge-out-${k}.json`)
      const outText = JSON.stringify(out)
      if (p.kind === `valid`) {
        writeFileSync(inPath, JSON.stringify(entries))
        writeFileSync(outPath, outText)
      } else if (p.kind === `badJson`) {
        writeFileSync(inPath, `{not json`)
        writeFileSync(outPath, outText)
      } else if (p.kind === `noOut`) {
        writeFileSync(inPath, JSON.stringify(entries))
      } else if (p.kind === `entriesNotArray`) {
        writeFileSync(inPath, JSON.stringify({ entries }))
        writeFileSync(outPath, outText)
      } else if (p.kind === `junkEntry`) {
        writeFileSync(inPath, JSON.stringify([...entries, null]))
        writeFileSync(outPath, outText)
      } else if (p.kind === `junkField`) {
        const field = p.badField ?? `id`
        const bad = { id: 5, finding: null, repro: 7, candidates: `x` }[field]
        writeFileSync(
          inPath,
          JSON.stringify(
            entries.map((e, n) => (n === 0 ? { ...e, [field]: bad } : e)),
          ),
        )
        writeFileSync(outPath, outText)
      } else if (p.kind === `outNull`) {
        writeFileSync(inPath, JSON.stringify(entries))
        writeFileSync(outPath, `null`)
      } else if (p.kind === `outScalar`) {
        writeFileSync(inPath, JSON.stringify(entries))
        writeFileSync(outPath, JSON.stringify(`K1`))
      } else {
        writeFileSync(inPath, JSON.stringify(entries))
        writeFileSync(outPath, JSON.stringify([`K1`]))
      }
      if (existsSync(outPath)) {
        const t = PAIR_BASE_SECONDS + pairTime(p, k)
        utimesSync(outPath, t, t)
      }
    })
    const asked: Array<string> = []
    const judge: Judge = {
      decide(req: JudgeRequest): Promise<Record<string, unknown>> {
        for (const e of req.entries) asked.push(nameOf(e.id))
        return Promise.resolve(
          Object.fromEntries(req.entries.map((e) => [e.id, `K2`])),
        )
      },
    }
    const items: Array<PendingItem> = range(h.requests).map((i) => ({
      repro: idOf(i),
      candidates: [`K1`, `K2`],
    }))
    if (h.relative) process.chdir(dir)
    const keyLines = new Map([
      [`K1`, `K1 | behavior one`],
      [`K2`, `K2 | behavior two`],
    ])
    const got = await judgeItems(`r`, dir, items, keyLines, judge, {
      batchSize: 12,
      parallel: 2,
      attempts: 2,
    })
    observe(`asked`, [...asked].sort())
    observe(
      `verdict`,
      Object.entries(got.verdict)
        .map(([p, v]) => [nameOf(p), v as Value] as const)
        .sort(byPathPair),
    )
  } catch (e) {
    reportError(observe, e)
  } finally {
    process.chdir(home)
    rmSync(root, { recursive: true, force: true })
  }
}

// ---------- the batch size ----------

/** Runs judgeItems with a batch size, and observes whether it throws, naming the batch size. */
export async function driveBatchSize(
  bs: number,
  observe: Observe,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), `judge-size-`))
  const dir = join(root, `r`)
  try {
    mkdirSync(join(dir, `repros`, `famA`), { recursive: true })
    const repro = join(dir, `repros`, `famA`, `1.txt`)
    writeFileSync(repro, `flip 1`)
    const judge: Judge = { decide: () => Promise.resolve({}) }
    await judgeItems(
      `r`,
      dir,
      [{ repro, candidates: [`K1`] }],
      new Map([[`K1`, `K1 | one`]]),
      judge,
      {
        batchSize: bs,
        parallel: 1,
        attempts: 1,
      },
    )
    observe(`outcome`, { hung: false, returned: true })
  } catch (e) {
    observe(`outcome`, {
      hung: false,
      threw: e instanceof Error ? e.message : String(e),
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
