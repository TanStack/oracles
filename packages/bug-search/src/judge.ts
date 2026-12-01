/**
 * The judge settles the repros that the differential check cannot attribute
 * alone: one that matches several classes, and one that crashes at HEAD (API
 * drift may hide a real match). Entries go out in batches; a batch whose
 * answer is missing or incomplete is asked again once, about its unanswered
 * entries only (the first answers are kept). An entry that is never
 * answered is counted in `judge_missing`, never silently dropped.
 *
 * The judge is an interface, so a test or an oracle can answer
 * deterministically. A judge cache reuses the verdicts in a repo directory's
 * existing `judge-in-<id>.json` / `judge-out-<id>.json` pairs when an entry's
 * inputs (repro path within the run, finding line, repro source, candidates)
 * are the same, so a rescore asks only about entries it has not seen. Each
 * batch that asks names its pair by an id no other batch has (`pairId`), so no
 * call, earlier or running at the same time, replaces the verdicts another
 * wrote or reads its request.
 */
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { mapPool, runCapture } from './proc.ts'
import {
  PY_WS,
  codePointSlice,
  pyStrip,
  readTextLossy,
  textLines,
} from './text.ts'

export interface JudgeEntry {
  id: string
  finding: string
  repro: string
  candidates: Record<string, string>
}

export interface JudgeRequest {
  repo: string
  /** The batch's pair id (the file names use it): `judge-in-<batch>.json`, `judge-out-<batch>.json`. */
  batch: string
  /** 0 for the first try, 1 for the retry. */
  attempt: number
  /** The batch file, already written, holding `entries`. */
  inPath: string
  /** Where the judge writes its `{id: class or "none"}` object. */
  outPath: string
  entries: Array<JudgeEntry>
}

export interface Judge {
  /**
   * The verdicts for a batch: an object from entry id to a class id or
   * "none". It may answer only some entries; a throw counts as no answer.
   */
  decide: (req: JudgeRequest) => Promise<Record<string, unknown>>
}

export function judgePrompt(inPath: string, outPath: string): string {
  return (
    `Read ${inPath}. For each entry decide which single candidate key class its repro and finding demonstrate ` +
    `(the same caller-visible behavior, same root cause), or "none". Write ${outPath} as a JSON object ` +
    `{"<id>": "<class or none>"} with one key per entry. Run nothing. Reply with one line: the number of entries.`
  )
}

/**
 * The Claude judge: `claude -p` with a low-cost, fast model (the `haiku`
 * alias; Haiku, Luna or similar would do) reads the batch file and writes the verdict
 * file, whose object is the answer. A missing or non-object file throws, and
 * so does a call past its time limit, whatever it wrote: `judgeItems` counts
 * both as no answer.
 */
export class ClaudeJudge implements Judge {
  private readonly timeoutSec: number

  constructor(o: { timeoutSec: number }) {
    this.timeoutSec = o.timeoutSec
  }

  async decide(req: JudgeRequest): Promise<Record<string, unknown>> {
    if (existsSync(req.outPath)) rmSync(req.outPath)
    const r = await runCapture(
      `claude`,
      [
        `-p`,
        judgePrompt(req.inPath, req.outPath),
        `--model`,
        `haiku`,
        `--output-format`,
        `json`,
        // The tools that exist in the session (`--allowedTools` only grants permission): read the batch, write the answer.
        `--tools`,
        `Read,Write`,
        `--allowedTools`,
        `Read`,
        `Write`,
        `--add-dir`,
        dirname(req.inPath),
        `--max-budget-usd`,
        `0.50`,
      ],
      { timeoutMs: this.timeoutSec * 1000 },
    )
    if (r.timedOut)
      throw new Error(`the judge passed its ${this.timeoutSec} s limit`)
    const got: unknown = JSON.parse(readFileSync(req.outPath, `utf8`))
    if (!got || typeof got !== `object` || Array.isArray(got))
      throw new Error(`judge output is not an object`)
    return got as Record<string, unknown>
  }
}

/** Answers nothing: with the cache, a rescore that never calls a model. */
export class CacheOnlyJudge implements Judge {
  decide(): Promise<Record<string, unknown>> {
    return Promise.reject(
      new Error(`cache-only judge: no verdict for this entry`),
    )
  }
}

// ---------- inputs ----------

/** The findings line a repro belongs to: `| <n> |` in `out/<family>.md`. */
export function findingLine(repro: string): string {
  const fam = basename(dirname(repro))
  const file = basename(repro)
  const ext = extname(file)
  const n = ext && ext !== file ? file.slice(0, -ext.length) : file
  const out = join(dirname(dirname(dirname(repro))), `out`, `${fam}.md`)
  if (!existsSync(out) || !statSync(out).isFile()) return ``
  const re = new RegExp(`\\|[${PY_WS}]*${escapeRegExp(n)}[${PY_WS}]*\\|`, `u`)
  for (const line of textLines(readTextLossy(out)))
    if (re.test(line)) return codePointSlice(pyStrip(line), 400)
  return ``
}

function escapeRegExp(s: string): string {
  // Only syntax characters: a `u` regex rejects any other identity escape.
  return s.replace(/[.*+?^${}()|[\]\\/]/g, `\\$&`)
}

export interface PendingItem {
  repro: string
  /** Classes the differential check matched; empty means every key class. */
  candidates: Array<string>
}

export function judgeEntry(
  item: PendingItem,
  keyLines: Map<string, string>,
): JudgeEntry {
  const src = codePointSlice(readTextLossy(item.repro), 1500)
  const cands = item.candidates.length ? item.candidates : [...keyLines.keys()]
  const candidates: Record<string, string> = {}
  for (const c of cands) candidates[c] = keyLines.get(c) ?? ``
  return {
    id: item.repro,
    finding: findingLine(item.repro),
    repro: src,
    candidates,
  }
}

// ---------- cache ----------

/** A repro id within its run: `<repo>/repros/<family>/<file>`. */
export function relativeId(id: string): string {
  const m = /([^/\\]+[/\\]repros[/\\][^/\\]+[/\\][^/\\]+)$/.exec(id)
  return m ? m[1]!.replace(/\\/g, `/`) : id
}

/** The cache key of an entry: its inputs, with the run directory left out. */
export function entryKey(e: JudgeEntry): string {
  // Candidate names are distinct, so sorting names orders the pairs.
  const cands = Object.keys(e.candidates)
    .sort()
    .map((c) => [c, e.candidates[c]])
  return createHash(`sha256`)
    .update(JSON.stringify([relativeId(e.id), e.finding, e.repro, cands]))
    .digest(`hex`)
}

export type JudgeCache = Map<string, unknown>

/** A plain object: not null, and not an array (an array's indices would pose as entry ids `0`, `1`, …). */
function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === `object` && v !== null && !Array.isArray(v)
}

/** An entry of a judge input file, with the fields the cache key reads. */
function isEntry(e: unknown): e is JudgeEntry {
  return (
    isObject(e) &&
    typeof e.id === `string` &&
    typeof e.finding === `string` &&
    typeof e.repro === `string` &&
    isObject(e.candidates)
  )
}

/**
 * Verdicts from the judge files already in a repo directory. A pair that
 * cannot be read, or whose input is not a list of entries or whose output is
 * not an object, gives no verdicts. The newer pair's answer wins: pairs are
 * read oldest first, so a later pair overwrites an earlier one.
 */
export function loadJudgeCache(repoDir: string): JudgeCache {
  const cache: JudgeCache = new Map()
  const pairs: Array<{
    mtime: number
    entries: Array<JudgeEntry>
    out: Record<string, unknown>
  }> = []
  for (const f of readdirSync(repoDir)) {
    const m = /^judge-in-(.+)\.json$/.exec(f)
    if (!m) continue
    const outPath = join(repoDir, `judge-out-${m[1]}.json`)
    try {
      const entries: unknown = JSON.parse(
        readFileSync(join(repoDir, f), `utf8`),
      )
      const out: unknown = JSON.parse(readFileSync(outPath, `utf8`))
      if (!Array.isArray(entries) || !entries.every(isEntry) || !isObject(out))
        continue
      pairs.push({ mtime: statSync(outPath).mtimeMs, entries, out })
    } catch {
      // An unreadable pair gives no verdicts.
    }
  }
  pairs.sort((a, b) => a.mtime - b.mtime)
  for (const p of pairs)
    for (const e of p.entries)
      if (Object.hasOwn(p.out, e.id)) cache.set(entryKey(e), p.out[e.id])
  return cache
}

// ---------- batching ----------

export interface JudgeOutcome {
  /** id -> the judge's answer, for the entries that were answered. */
  verdict: Record<string, unknown>
  missing: number
}

export interface JudgeRunOptions {
  batchSize: number
  parallel: number
  attempts: number
}

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value, null, 1))
}

/**
 * A pair id that no other batch has: a random UUID. Two batches of one call,
 * two prefix runs at once, and a later run all draw their own, so no call
 * writes or reads another's pair.
 */
const pairId = () => randomUUID()

export async function judgeItems(
  repo: string,
  repoDir: string,
  items: ReadonlyArray<PendingItem>,
  keyLines: Map<string, string>,
  judge: Judge,
  o: JudgeRunOptions,
): Promise<JudgeOutcome> {
  if (!(o.batchSize >= 1))
    throw new RangeError(
      `judgeItems: batch size must be at least 1, got ${o.batchSize}`,
    )
  if (!items.length) return { verdict: {}, missing: 0 }
  const cache = loadJudgeCache(repoDir)
  // A batch holds at most the batch size's whole part, so no batch is larger than the batch size.
  const size = Math.floor(o.batchSize)
  const chunks = Array.from(
    { length: Math.ceil(items.length / size) },
    (_, i) => items.slice(i * size, (i + 1) * size),
  )
  const parts = await mapPool(chunks, o.parallel, async (chunk) => {
    const payload = chunk.map((it) => judgeEntry(it, keyLines))
    const got: Record<string, unknown> = {}
    for (const e of payload) {
      const key = entryKey(e)
      if (cache.has(key)) {
        got[e.id] = cache.get(key)
      }
    }
    const unanswered = () => payload.filter((e) => !Object.hasOwn(got, e.id))
    // A batch that asks nothing writes no pair: its verdicts are in the earlier pairs.
    if (!unanswered().length) return got
    // A batch that asks claims a pair of its own: no other call, earlier or at the same time, writes it.
    const k = pairId()
    const inPath = join(repoDir, `judge-in-${k}.json`)
    const outPath = join(repoDir, `judge-out-${k}.json`)
    // The judge writes its answer to a file of its own, which is no cache pair: an answer becomes a verdict only when
    // this call accepts it and writes the pair, so a call that fails after its judge wrote leaves nothing to read.
    const answerPath = join(repoDir, `judge-answer-${k}.json`)
    for (let attempt = 0; attempt < o.attempts; attempt++) {
      // Only the entries still unanswered: a retry keeps the earlier answers.
      const todo = unanswered()
      if (!todo.length) break
      writeJson(inPath, todo)
      let answer: Record<string, unknown> = {}
      try {
        const a: unknown = await judge.decide({
          repo,
          batch: k,
          attempt,
          inPath,
          outPath: answerPath,
          entries: todo,
        })
        if (isObject(a)) answer = a
      } catch {
        answer = {}
      }
      rmSync(answerPath, { force: true })
      for (const e of todo)
        // undefined is no answer (JSON drops it, so counting it would break rescore idempotence).
        if (Object.hasOwn(answer, e.id) && answer[e.id] !== undefined)
          got[e.id] = answer[e.id]
    }
    const out: Record<string, unknown> = {}
    for (const e of payload) if (Object.hasOwn(got, e.id)) out[e.id] = got[e.id]
    // The pair on disk records the whole batch and the verdicts used.
    writeJson(inPath, payload)
    writeJson(outPath, out)
    return out
  })
  const verdict: Record<string, unknown> = {}
  for (const p of parts) Object.assign(verdict, p)
  const missing = items.filter((it) => !Object.hasOwn(verdict, it.repro)).length
  return { verdict, missing }
}
