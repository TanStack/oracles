/**
 * This oracle owns the judge's promise to two callers that share one repo
 * directory: two `judgeItems` calls on the same directory, at once or one
 * after the other, each judge reading its own request and each call's
 * verdicts kept for a rerun. It owns `src/judge.ts#judgeItems`.
 *
 * ```ts
 * const a = judgeItems('r', dir, itemsA, keyLines, judge, options)
 * const b = judgeItems('r', dir, itemsB, keyLines, judge, options) // → before a has an answer
 *   // → each judge reads the batch of its own call
 *   // → a and b each get the verdicts their judge gave
 * judgeItems('r', dir, [...itemsA, ...itemsB], keyLines, judge, options) // → asks nothing: both calls' verdicts are kept
 * ```
 *
 * What do two prefix runs on one repo (two oracle sets compared side by side)
 * share? The pair files `judge-in-<id>.json` / `judge-out-<id>.json` of the
 * repo's judge directory. A call that picks its indices from the directory as
 * it finds it picks the same index as a call that started a moment before: the
 * second call's batch file replaces the first's before the first judge reads
 * it, and the last pair written replaces the other call's verdicts.
 *
 * Two parts carry the promise. The pair id is the batch's own: no other
 * batch, of this call or another, has it, so no other call writes that
 * pair. The kept verdicts are the pairs on disk after both calls: a rerun
 * over both calls' requests finds every verdict there.
 *
 * Law. For every two judge calls in one repo directory, concurrent or not,
 * neither replaces the other's verdicts nor reads the other's request
 * (concurrent). A caller who breaks it sees a request answered for the wrong
 * entries (counted in `judge_missing`), or a rerun that asks the model again.
 *
 * How the oracle knows. A history is two calls' requests (one to four each,
 * each with the answer its judge gives), a batch size, whether the second call
 * starts before the first has an answer, how many batches each call has in
 * flight at once, and the order in which the pending batches are answered. A
 * call with more batches than lanes starts its later batches after an answer,
 * when the other call has already looked at the directory. The fake judge holds each batch until the driver
 * answers it, reads the batch file it was handed at that moment (as `claude`
 * would), and answers the entries it finds there. The model reads the plan
 * only: each call's verdicts are its requests' answers, each judge reads its
 * own entries, and the rerun asks nothing and gets every verdict. The check
 * compares each batch's entries read, each call's verdicts and its missing
 * count, and the rerun's requests and verdicts.
 *
 * Limits: one attempt per batch (the retries are bug-search.judge.batches-and-retries's),
 * one to three batches in flight per call, and the two calls' requests are
 * different repros, so no request has two verdicts (the newer pair's rule is
 * bug-search.judge.newer-pair's).
 */
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { judgeItems } from '../../src/judge.ts'
import type { ConstructedHistory, Observation } from '@tanstack/oracles'
import type { Judge, JudgeRequest } from '../../src/judge.ts'

type Value = `K1` | `K2` | `none`
type Call = `a` | `b`
interface Plan {
  /** Each call's requests, as the answers its judge gives them. */
  a: Array<Value>
  b: Array<Value>
  batchSize: number
  /** The batches a call has in flight at once: with fewer lanes than batches, a later batch starts after an answer. */
  parallel: number
  /** `together`: the second call starts before the first has an answer; `during`: while the first's first batch is held. */
  start: `together` | `after` | `during`
  /**
   * Call a's first batch fails after its judge wrote an answer file (as a `claude` call past its limit does), and call b's
   * first request is the same repro as a's first: b must take its own judge's answer, never the one a rejected.
   */
  fail: boolean
  /** The batch answered next, at each step: the oldest pending batch of call b when true, of a when false. */
  order: Array<boolean>
}

const value = fc.constantFrom<Value>(`K1`, `K2`, `none`)
const plan = fc.record({
  a: fc.array(value, { minLength: 1, maxLength: 4 }),
  b: fc.array(value, { minLength: 1, maxLength: 4 }),
  batchSize: fc.integer({ min: 1, max: 3 }),
  parallel: fc.integer({ min: 1, max: 3 }),
  start: fc.constantFrom<Plan[`start`]>(`together`, `after`, `during`),
  order: fc.array(fc.boolean(), { maxLength: 8 }),
  fail: fc.boolean(),
})

/** A request's repro, by call and position: the two calls' requests are different files, except b's first when a's first batch fails. */
const pathOf = (p: Plan, call: Call, i: number) =>
  p.fail && call === `b` && i === 0
    ? `repros/famA/a0.txt`
    : `repros/famA/${call}${i}.txt`
/** The answer each repro's judge gives: one per file, so a request b shares with a gets a's answer for it. */
const requests = (p: Plan, call: Call): Array<[string, Value]> =>
  p[call].map((v, i) => [
    pathOf(p, call, i),
    p.fail && call === `b` && i === 0 ? p.a[0]! : v,
  ])
/** The answer a's failing judge writes before it fails: one that no judge gives for that repro. */
const rejected = (v: Value): Value => (v === `K2` ? `K1` : `K2`)
/** Call a's requests in its first batch, which fails when the plan says so. */
const failed = (p: Plan) => (p.fail ? p.a.slice(0, p.batchSize).length : 0)

// ---------- the model ----------

interface Owed {
  verdict: Record<Call, Array<[string, Value]>>
  missing: Record<Call, number>
  /** Every batch reads the entries it was handed: no batch reads another's. */
  foreignReads: 0
  rerun: { asked: number; verdict: Array<[string, Value]> }
}

const sorted = <T extends [string, unknown]>(xs: Array<T>) =>
  [...xs].sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))

function owed(p: Plan): Owed {
  const a = requests(p, `a`)
  const b = requests(p, `b`)
  // A failed batch gives no answer: its requests are missing, and only an answer another batch accepted is a verdict.
  const aKept = a.slice(failed(p))
  const answered = new Map([...aKept, ...b])
  const rerunItems = [...a, ...b]
  return {
    verdict: { a: sorted(aKept), b: sorted(b) },
    missing: { a: failed(p), b: 0 },
    foreignReads: 0,
    rerun: {
      asked: rerunItems.filter(([path]) => !answered.has(path)).length,
      verdict: sorted([...answered]),
    },
  }
}

// ---------- the driver ----------

type Observe = (checkpoint: string, value: unknown) => void
interface Held {
  call: Call
  req: JudgeRequest
  answer: (a: Record<string, unknown>) => void
}

async function drive(p: Plan, observe: Observe): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), `judge-concurrent-`))
  const here = join(root, `r`)
  try {
    mkdirSync(join(here, `repros`, `famA`), { recursive: true })
    const answers = new Map<string, Value>([
      ...requests(p, `a`),
      ...requests(p, `b`),
    ])
    let firstOfA = true
    for (const path of answers.keys())
      writeFileSync(join(here, path), `the repro of ${path}\n`)
    const keyLines = new Map([
      [`K1`, `K1 | one bug`],
      [`K2`, `K2 | another bug`],
    ])
    const held: Array<Held> = []
    let foreignReads = 0
    const judgeOf = (call: Call): Judge => ({
      decide: (req) => {
        // A's failing first batch writes an answer at once, as `claude` writes its answer file, then fails when released.
        const fails = p.fail && call === `a` && firstOfA
        if (call === `a`) firstOfA = false
        if (fails)
          writeFileSync(
            req.outPath,
            JSON.stringify(
              Object.fromEntries(
                req.entries.map((e) => [
                  e.id,
                  rejected(answers.get(relative(here, e.id))!),
                ]),
              ),
            ),
          )
        return new Promise((answer, reject) =>
          held.push({
            call,
            req,
            answer: fails
              ? () => reject(new Error(`the judge passed its limit`))
              : answer,
          }),
        )
      },
    })
    // Answers one held batch: the judge reads its batch file now, as `claude` reads it when it runs.
    const release = (h: Held) => {
      const read = JSON.parse(readFileSync(h.req.inPath, `utf8`)) as Array<{
        id: string
      }>
      const handed = new Set(h.req.entries.map((e) => e.id))
      if (read.some((e) => !handed.has(e.id)) || read.length !== handed.size)
        foreignReads++
      const out: Record<string, unknown> = {}
      for (const e of read) out[e.id] = answers.get(relative(here, e.id))
      h.answer(out)
    }
    let step = 0
    const turn = () => new Promise<void>((done) => setImmediate(done))
    // Answers the held batches until the calls end, choosing the call at each step by the plan's order. A batch
    // that a lane starts after an answer is held on a later turn; a run with nothing held for many turns is stuck.
    const drain = async (calls: ReadonlyArray<Promise<unknown>>) => {
      const run = { ended: false }
      const end = () => {
        run.ended = true
      }
      void Promise.all(calls).then(end, end)
      for (let idle = 0; !run.ended;) {
        if (!held.length) {
          if (++idle > 1000)
            throw new Error(`the calls are stuck with no batch held`)
          await turn()
          continue
        }
        idle = 0
        const want: Call = p.order[step++] ? `b` : `a`
        const at = held.findIndex((h) => h.call === want)
        release(held.splice(at === -1 ? 0 : at, 1)[0]!)
        await turn()
      }
    }
    const options = {
      batchSize: p.batchSize,
      parallel: p.parallel,
      attempts: 1,
    }
    const items = (call: Call) =>
      p[call].map((_, i) => ({
        repro: join(here, pathOf(p, call, i)),
        candidates: [],
      }))
    const callOf = (call: Call) =>
      judgeItems(`r`, here, items(call), keyLines, judgeOf(call), options)
    let got: Array<Awaited<ReturnType<typeof judgeItems>>>
    if (p.start === `together`) {
      const both = [callOf(`a`), callOf(`b`)]
      await drain(both)
      got = await Promise.all(both)
    } else if (p.start === `during`) {
      // B starts once a's first batch is held: its judge has been handed the batch (and a failing one wrote its file).
      const a = callOf(`a`)
      for (let i = 0; !held.some((h) => h.call === `a`); i++) {
        if (i > 1000) throw new Error(`call a never handed a batch`)
        await turn()
      }
      const b = callOf(`b`)
      await drain([a, b])
      got = [await a, await b]
    } else {
      const a = callOf(`a`)
      await drain([a])
      const first = await a
      const b = callOf(`b`)
      await drain([b])
      got = [first, await b]
    }
    const view = (v: Record<string, unknown>) =>
      sorted(
        Object.entries(v).map(
          ([id, x]) => [relative(here, id), x] as [string, unknown],
        ),
      )
    observe(`verdict`, { a: view(got[0]!.verdict), b: view(got[1]!.verdict) })
    observe(`missing`, { a: got[0]!.missing, b: got[1]!.missing })
    observe(`foreign reads`, foreignReads)
    // The rerun: both calls' requests, with a judge that answers nothing and counts what it is asked.
    let asked = 0
    const counting: Judge = {
      decide: (req) => {
        asked += req.entries.length
        return Promise.resolve({})
      },
    }
    const again = await judgeItems(
      `r`,
      here,
      [...items(`a`), ...items(`b`)],
      keyLines,
      counting,
      options,
    )
    observe(`rerun`, { asked, verdict: view(again.verdict) })
  } catch (e) {
    observe(`threw`, e instanceof Error ? e.message : String(e))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

// ---------- the check ----------

const seen = (trace: ReadonlyArray<Observation>, c: string): unknown =>
  trace.find((o) => o.checkpoint === c)?.value

function check(_p: Plan, trace: ReadonlyArray<Observation>, o: Owed) {
  return (
    differs(`threw`, `concurrent`, seen(trace, `threw`), undefined) ??
    differs(
      `foreign reads`,
      `concurrent`,
      seen(trace, `foreign reads`),
      o.foreignReads,
    ) ??
    differs(`verdict`, `concurrent`, seen(trace, `verdict`), o.verdict) ??
    differs(`missing`, `concurrent`, seen(trace, `missing`), o.missing) ??
    differs(`rerun`, `concurrent`, seen(trace, `rerun`), o.rerun) ??
    pass
  )
}

// ---------- the states and the constructed histories ----------

const STATE = {
  together: `two calls at once`,
  after: `one call after the other`,
  manyBatches: `two calls at once, each with more batches than lanes`,
  failedDuring: `a call that starts while another's failing batch has written its answer`,
} as const

function entered(p: Plan): Array<string> {
  const out: Array<string> = []
  if (p.start === `together`) out.push(STATE.together)
  if (p.start === `after`) out.push(STATE.after)
  if (
    p.start === `together` &&
    p.a.length > p.batchSize * p.parallel &&
    p.b.length > p.batchSize * p.parallel
  )
    out.push(STATE.manyBatches)
  if (p.start === `during` && p.fail) out.push(STATE.failedDuring)
  return out
}

const CONSTRUCTED: Array<ConstructedHistory<Plan>> = [
  {
    name: STATE.together,
    enters: [STATE.together],
    build: (g): Plan => ({ ...g, start: `together` }),
  },
  {
    name: STATE.after,
    enters: [STATE.after],
    build: (g): Plan => ({ ...g, start: `after` }),
  },
  {
    name: STATE.failedDuring,
    enters: [STATE.failedDuring],
    build: (g): Plan => ({ ...g, start: `during`, fail: true }),
  },
  {
    name: STATE.manyBatches,
    enters: [STATE.manyBatches, STATE.together],
    build: (g): Plan => ({
      ...g,
      start: `together`,
      batchSize: 1,
      parallel: 1,
      a: [`K1`, `none`, ...g.a.slice(0, 2)],
      b: [`K2`, `K1`, ...g.b.slice(0, 2)],
    }),
  },
]

oracleProperty({
  id: `bug-search.judge.concurrent`,
  law: {
    statement: `For every two judge calls in one repo directory, concurrent or not, neither replaces the other's verdicts nor reads the other's request.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-30: two prefix runs on one repo at once are supported: for every two judge calls, concurrent or not, neither replaces the other's verdicts nor reads the other's request. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-30: each batch names its pair by an id no other batch has (the time, its process and a counter), not by a claimed index.`,
    limits: `One attempt per batch, one to three batches in flight per call, up to four requests per call, in one process; the two calls' requests are different repros.`,
  },
  owns: [`src/judge.ts#judgeItems`],
  histories: {
    arbitrary: plan,
    runs: 40,
    fixedSeeds: [20261130],
    states: Object.values(STATE),
    constructed: CONSTRUCTED,
  },
  model: owed,
  reached: entered,
  driver: drive,
  check,
  calibrations: [
    {
      name: `a rerun that asks for verdicts a concurrent call wrote`,
      law: `concurrent`,
      history: { constructed: STATE.together },
      corrupt: (trace) =>
        trace.map((x) =>
          x.checkpoint === `rerun`
            ? { ...x, value: { ...(x.value as object), asked: 1 } }
            : x,
        ),
    },
    {
      name: `a judge that read the other call's batch`,
      law: `concurrent`,
      history: { constructed: STATE.manyBatches },
      corrupt: (trace) =>
        trace.map((x) =>
          x.checkpoint === `foreign reads` ? { ...x, value: 1 } : x,
        ),
    },
  ],
})
