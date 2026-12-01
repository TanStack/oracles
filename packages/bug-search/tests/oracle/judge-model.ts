/**
 * The judge oracles' histories, plans, and expected observations. Test-free
 * and free of I/O: `judge-driver.ts` runs production against these plans.
 *
 * A batch history (J1) gives each request one reply per attempt and each
 * attempt one fate for its calls: every call answers, throws, or returns a
 * non-object. Faults are per attempt, not per call, so the expected answers do
 * not depend on how production groups the requests into batches.
 *
 * A cache history (J2) is a sequence of runs in one directory. Each run
 * writes the repro files and the findings table, then judges the requests it
 * includes: a request is answered on the first try or on the retry, or not at
 * all. The plan gives every request's files after the run's edits, so the
 * model only applies the cache rule and the view of the judge to them.
 */
import fc from 'fast-check'

export const range = (n: number): Array<number> =>
  Array.from({ length: n }, (_, i) => i)

/** A total order on data, by its JSON text, for sorting observations and expectations alike. */
export const byJson = (a: unknown, b: unknown): number => {
  const x = JSON.stringify(a)
  const y = JSON.stringify(b)
  return x < y ? -1 : x > y ? 1 : 0
}

export type Value = 'K1' | 'K2' | 'none'
type Key = 'K1' | 'K2'

// ---------- J1: batches and retries ----------

export type Reply = { kind: 'answer' | 'omit' | 'undefined'; value: Value }
export type Mode = 'ok' | 'throw' | 'array' | 'string' | 'null'
export interface BatchH {
  requests: number
  batchSize: number
  parallel: number
  attempts: number
  modes: Array<Mode>
  replies: Array<Array<Reply>>
  /** The requests are named by relative paths (`0`, `1`, ...), which judgeItems reads from the working directory. */
  relative: boolean
}

const MAX_REQUESTS = 7
const ATTEMPTS = 3

const replyArb: fc.Arbitrary<Reply> = fc.record({
  kind: fc.constantFrom<Reply['kind']>(`answer`, `answer`, `omit`, `undefined`),
  value: fc.constantFrom<Value>(`K1`, `K2`, `none`),
})
export const batchArb: fc.Arbitrary<BatchH> = fc.record({
  requests: fc.integer({ min: 0, max: MAX_REQUESTS }),
  // A batch size need not be a whole number: 1.5 and 2.5 too.
  batchSize: fc.constantFrom(1, 1.5, 2, 2.5, 3, 5, 12, 30),
  parallel: fc.constantFrom(1, 2, 6),
  attempts: fc.constantFrom(0, 1, 2, 3),
  modes: fc.array(
    fc.constantFrom<Mode>(`ok`, `ok`, `throw`, `array`, `string`, `null`),
    { minLength: ATTEMPTS, maxLength: ATTEMPTS },
  ),
  replies: fc.array(
    fc.array(replyArb, { minLength: MAX_REQUESTS, maxLength: MAX_REQUESTS }),
    { minLength: ATTEMPTS, maxLength: ATTEMPTS },
  ),
  relative: fc.boolean(),
})

export interface BatchExpect {
  /** For each attempt that owes calls, the requests it asks, in order. */
  asked: Array<Array<number>>
  /** The first answer of each answered request, by request index. */
  verdict: Array<[number, Value]>
  missing: number
}

/**
 * The expected behavior of `judgeItems` for a batch history. An attempt asks
 * every request still unanswered, and stops once all are answered. A request
 * gets the answer of the first attempt that answers it, and only an attempt
 * whose calls return an object can answer: a throw or a non-object is no answer.
 */
export function predictBatches(h: BatchH): BatchExpect {
  const answered = new Map<number, Value>()
  const asked: Array<Array<number>> = []
  for (let a = 0; a < h.attempts; a++) {
    const todo = range(h.requests).filter((i) => !answered.has(i))
    if (todo.length === 0) break
    asked.push(todo)
    if (h.modes[a] !== `ok`) continue
    for (const i of todo) {
      const r = h.replies[a]![i]!
      if (r.kind === `answer`) answered.set(i, r.value)
    }
  }
  return {
    asked,
    verdict: [...answered].sort((x, y) => x[0] - y[0]),
    missing: h.requests - answered.size,
  }
}

export function reachedBatches(h: BatchH, x: BatchExpect): Array<string> {
  const states: Array<string> = []
  if (h.relative && h.requests > 0)
    states.push(`a request named by a relative path`)
  if (h.requests > h.batchSize && (x.asked[0]?.length ?? 0) > 0)
    states.push(`several batches in one attempt`)
  if (x.asked.some((ids, a) => h.modes[a] !== `ok` && ids.length > 0))
    states.push(`a throw or a non-object answer`)
  if (x.asked.length > 1 && x.asked[1]!.length > 0)
    if (x.verdict.some(([i]) => !x.asked[1]!.includes(i)))
      states.push(`a retry keeps earlier answers`)
  if (x.missing > 0) states.push(`judge_missing after every attempt`)
  if (!Number.isInteger(h.batchSize) && h.requests > h.batchSize)
    states.push(`a batch size that is not a whole number`)
  return states
}

const reply = (value: Value): Reply => ({ kind: `answer`, value })
const omitted: Reply = { kind: `omit`, value: `none` }
/** Seven replies: the given ones, then omitted. */
const row = (given: Array<Reply>): Array<Reply> =>
  range(MAX_REQUESTS).map((i) => given[i] ?? { ...omitted })
const none = (): Array<Array<Reply>> => [row([]), row([]), row([])]

export interface Constructed<THistory> {
  name: string
  enters: Array<string>
  build: (generated: THistory) => THistory
}

export const batchConstructed: Array<Constructed<BatchH>> = [
  {
    name: `a request named by a relative path`,
    enters: [
      `a request named by a relative path`,
      `a throw or a non-object answer`,
    ],
    build: (g) => ({
      ...g,
      relative: true,
      requests: 2,
      batchSize: 2,
      attempts: 1,
      modes: [`array`, `ok`, `ok`],
      replies: [row([reply(`K1`), reply(`K2`)]), row([]), row([])],
    }),
  },
  {
    // Three requests under a batch size of 1.5: no batch may hold two.
    name: `a batch size that is not a whole number`,
    enters: [
      `a batch size that is not a whole number`,
      `several batches in one attempt`,
    ],
    build: (g) => ({
      ...g,
      requests: 3,
      batchSize: 1.5,
      attempts: 1,
      modes: [`ok`, `ok`, `ok`],
      replies: [row(range(3).map(() => reply(`K1`))), row([]), row([])],
    }),
  },
  {
    name: `several batches in one attempt`,
    enters: [`several batches in one attempt`],
    build: (g) => ({
      ...g,
      requests: 5,
      batchSize: 2,
      attempts: 1,
      modes: [`ok`, `ok`, `ok`],
      replies: [row(range(5).map(() => reply(`K1`))), row([]), row([])],
    }),
  },
  {
    name: `a throw is no answer`,
    enters: [`a throw or a non-object answer`],
    build: (g) => ({
      ...g,
      requests: 3,
      batchSize: 3,
      attempts: 2,
      modes: [`throw`, `ok`, `ok`],
      replies: [
        row(range(3).map(() => reply(`K2`))),
        row(range(3).map(() => reply(`K1`))),
        row([]),
      ],
    }),
  },
  {
    name: `a retry keeps earlier answers`,
    enters: [`a retry keeps earlier answers`],
    build: (g) => ({
      ...g,
      requests: 4,
      batchSize: 5,
      attempts: 2,
      modes: [`ok`, `ok`, `ok`],
      replies: [
        row([reply(`K2`), reply(`K2`), { ...omitted }, { ...omitted }]),
        row([{ ...omitted }, { ...omitted }, reply(`K1`), reply(`K1`)]),
        row([]),
      ],
    }),
  },
  {
    name: `judge_missing after every attempt`,
    enters: [`judge_missing after every attempt`],
    build: (g) => ({
      ...g,
      requests: 2,
      batchSize: 2,
      attempts: 2,
      modes: [`throw`, `array`, `ok`],
      replies: none(),
    }),
  },
]

// ---------- J2: the cache ----------

// \uFFFF: the last code point of one UTF-16 unit, beside the astral one of two.
export type Unit = `a` | `b` | `\uFFFF` | `\u{1F600}`
export type Cands = 'K1' | 'K2' | 'both' | 'none'
export interface ItemH {
  text: Array<Unit>
  finding: Array<Unit>
  /** The candidates the differential check names; `none` names none, so the judge sees every key class. */
  cands: Cands
  /** The file name's stem: a plain number, or a number in parentheses (regex characters). */
  stem: 'plain' | 'paren'
  /** The file name's extension, or none. */
  ext: '.txt' | '.mjs' | ''
  /** Whether the run's findings table has a row for the request. */
  row: boolean
}
export interface EditH {
  target: 'text' | 'finding' | 'K1' | 'K2'
  item: number
  at: number
  unit: Unit
}
export interface RunH {
  present: Array<boolean>
  answers: Array<Value>
  /** Whether the first try answers the request, and the retry when the first try does not. */
  firstTry: Array<boolean>
  retry: Array<boolean>
  edits: Array<EditH>
  move: boolean
  /** Whether the run's findings table is written at all. */
  table: boolean
}
export interface CacheH {
  items: Array<ItemH>
  keys: { K1: Array<Unit>; K2: Array<Unit> }
  runs: Array<RunH>
  batchSize: number
}

const MAX_ITEMS = 4
const MAX_RUNS = 3
const MAX_TEXT = 1700
const MAX_FINDING = 450
const unit: fc.Arbitrary<Unit> = fc.constantFrom<Unit>(
  `a`,
  `b`,
  `\uFFFF`,
  `\u{1F600}`,
)
const units = (max: number) => fc.array(unit, { maxLength: max })
const itemArb: fc.Arbitrary<ItemH> = fc.record({
  text: units(MAX_TEXT),
  finding: units(MAX_FINDING),
  cands: fc.constantFrom<Cands>(`K1`, `K2`, `both`, `none`),
  stem: fc.constantFrom<ItemH['stem']>(`plain`, `paren`),
  ext: fc.constantFrom<ItemH['ext']>(`.txt`, `.mjs`, ``),
  row: fc.boolean(),
})
const editArb: fc.Arbitrary<EditH> = fc.record({
  target: fc.constantFrom<EditH['target']>(`text`, `finding`, `K1`, `K2`),
  item: fc.nat({ max: MAX_ITEMS - 1 }),
  at: fc.nat({ max: MAX_TEXT - 1 }),
  unit,
})
const flags = () =>
  fc.array(fc.boolean(), { minLength: MAX_ITEMS, maxLength: MAX_ITEMS })
const runArb: fc.Arbitrary<RunH> = fc.record({
  present: flags(),
  answers: fc.array(fc.constantFrom<Value>(`none`, `K1`, `K2`), {
    minLength: MAX_ITEMS,
    maxLength: MAX_ITEMS,
  }),
  firstTry: flags(),
  retry: flags(),
  edits: fc.array(editArb, { maxLength: 2 }),
  move: fc.boolean(),
  table: fc.boolean(),
})
export const cacheArb: fc.Arbitrary<CacheH> = fc.record({
  items: fc.array(itemArb, { minLength: 1, maxLength: MAX_ITEMS }),
  keys: fc.record({ K1: units(40), K2: units(40) }),
  runs: fc.array(runArb, { minLength: 1, maxLength: MAX_RUNS }),
  batchSize: fc.constantFrom(1, 2, 3, 12),
})

/** A request as one run sees it, after that run's edits. */
export interface ItemP {
  path: string
  /** The file name without its extension: the findings table's cell. */
  cell: string
  text: string
  /** The findings table's row for the request, or '' when the table has none. */
  finding: string
  /** The candidates the batch names, which `judgeItems` is given. */
  passed: Array<Key>
  /** The candidates the judge sees: the named ones, or every key class when none is named. */
  judged: Array<Key>
  present: boolean
  answer: Value
  firstTry: boolean
  retry: boolean
}
export interface RunP {
  items: Array<ItemP>
  keyLines: Record<Key, string>
  move: boolean
  table: boolean
}
export interface CachePlan {
  batchSize: number
  runs: Array<RunP>
}

function setUnit(xs: ReadonlyArray<Unit>, at: number, u: Unit): Array<Unit> {
  const out = [...xs]
  while (out.length <= at) out.push(`a`)
  out[at] = u
  return out
}

/** The plan of a cache history: each run's files after its edits, in run order. */
export function resolveCache(h: CacheH): CachePlan {
  const n = h.items.length
  const text = h.items.map((it) => [...it.text])
  const finding = h.items.map((it) => [...it.finding])
  const keys = { K1: [...h.keys.K1], K2: [...h.keys.K2] }
  const runs = h.runs.map((run) => {
    for (const e of run.edits) {
      if (e.target === `K1` || e.target === `K2`)
        keys[e.target] = setUnit(keys[e.target], e.at, e.unit)
      else if (e.item < n) {
        if (e.target === `text`)
          text[e.item] = setUnit(text[e.item]!, e.at, e.unit)
        else finding[e.item] = setUnit(finding[e.item]!, e.at, e.unit)
      }
    }
    const keyLines: Record<Key, string> = {
      K1: keys.K1.join(``),
      K2: keys.K2.join(``),
    }
    return {
      move: run.move,
      table: run.table,
      keyLines,
      items: h.items.map((it, i): ItemP => {
        const cell = it.stem === `paren` ? `(${i + 1})` : `${i + 1}`
        const passed: Array<Key> =
          it.cands === `both`
            ? [`K1`, `K2`]
            : it.cands === `none`
              ? []
              : [it.cands]
        const judged: Array<Key> = passed.length ? passed : [`K1`, `K2`]
        const choice = run.answers[i]!
        return {
          path: `repros/famA/${cell}${it.ext}`,
          cell,
          text: text[i]!.join(``),
          finding:
            run.table && it.row
              ? `00:00:00 | ${cell} | oracle | ${finding[i]!.join(``)} |`
              : ``,
          passed,
          judged,
          present: run.present[i] === true,
          answer:
            choice === `none` || (judged as Array<Value>).includes(choice)
              ? choice
              : `none`,
          firstTry: run.firstTry[i] === true,
          retry: run.retry[i] === true,
        }
      }),
    }
  })
  return { batchSize: h.batchSize, runs }
}

const firstCodePoints = (s: string, n: number) => [...s].slice(0, n).join(``)

/**
 * What the judge sees of a request: its path within the run, the first 400
 * code points of its finding line, the first 1,500 code points of its repro,
 * and the text of each candidate it sees, by name.
 */
export interface View {
  path: string
  finding: string
  repro: string
  candidates: Array<[string, string]>
}
export function viewOf(it: ItemP, keyLines: Record<Key, string>): View {
  return {
    path: it.path,
    finding: firstCodePoints(it.finding, 400),
    repro: firstCodePoints(it.text, 1500),
    candidates: it.judged.map((c): [string, string] => [c, keyLines[c]]),
  }
}

export interface RunExpect {
  /** The judge's asks, as [path within the run, attempt], sorted. */
  asked: Array<[string, number]>
  /** What the judge sees of each ask, one per ask, sorted. */
  views: Array<View>
  /** Each answered request's verdict, sorted by path. */
  verdict: Array<[string, Value]>
  /** Requests that no attempt answered, so the judge did not give a verdict. */
  missing: number
  /** The cache hits, each with the earlier run that first judged it. */
  hits: Array<{ path: string; learnedIn: number }>
  /** Requests asked again after an earlier run left them unanswered. */
  again: Array<string>
  /** The judge pairs the run writes: one per batch (batchSize present requests, in order) that asks. */
  pairs: number
}

const byPath = (a: [string, unknown], b: [string, unknown]) =>
  a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0

/**
 * The expected runs of a cache plan. A request whose view was answered by an
 * earlier run is a cache hit: its verdict is that run's. Any other request is
 * asked on the first try, and again on the retry unless the first try answered
 * it. A request that no attempt answers is not cached, so a later run asks it
 * again. The cache key is the view of what the judge sees.
 */
export function predictCache(plan: CachePlan): Array<RunExpect> {
  const cache = new Map<string, { value: Value; run: number }>()
  const open = new Set<string>()
  return plan.runs.map((run, r) => {
    const out: RunExpect = {
      asked: [],
      views: [],
      verdict: [],
      missing: 0,
      hits: [],
      again: [],
      pairs: 0,
    }
    const learned: Array<[string, Value]> = []
    const left: Array<string> = []
    for (const it of run.items) {
      if (!it.present) continue
      const view = viewOf(it, run.keyLines)
      const key = JSON.stringify(view)
      const seen = cache.get(key)
      if (seen) {
        out.verdict.push([it.path, seen.value])
        out.hits.push({ path: it.path, learnedIn: seen.run })
        continue
      }
      if (open.has(key)) out.again.push(it.path)
      out.asked.push([it.path, 0])
      out.views.push(view)
      if (!it.firstTry) {
        out.asked.push([it.path, 1])
        out.views.push(view)
      }
      if (it.firstTry || it.retry) {
        out.verdict.push([it.path, it.answer])
        learned.push([key, it.answer])
      } else {
        out.missing++
        left.push(key)
      }
    }
    for (const [k, v] of learned) {
      cache.set(k, { value: v, run: r })
      open.delete(k)
    }
    for (const k of left) open.add(k)
    out.asked.sort(byJson)
    // A batch asks when one of its requests is not a hit; a batch whose requests are all hits writes nothing.
    const present = run.items.filter((it) => it.present).map((it) => it.path)
    const hit = new Set(out.hits.map((h) => h.path))
    for (let b = 0; b < present.length; b += plan.batchSize)
      if (present.slice(b, b + plan.batchSize).some((p) => !hit.has(p)))
        out.pairs++
    out.views.sort(byJson)
    out.verdict.sort(byPath)
    out.again.sort()
    return out
  })
}

/** The states a cache plan enters, read from the plan and the expected runs. */
export function reachedCache(
  plan: CachePlan,
  x: Array<RunExpect>,
): Array<string> {
  const states = new Set<string>()
  x.forEach((run, r) => {
    for (const hit of run.hits) {
      if (x.slice(hit.learnedIn + 1, r).some((b) => b.asked.length > 0))
        states.add(`a cache hit after an intervening asking run`)
      if (plan.runs[r]!.move) states.add(`a moved run`)
    }
    if (run.again.length > 0)
      states.add(`a request left unanswered is judged again`)
    if (
      r > 0 &&
      run.asked.length === 0 &&
      plan.runs[r]!.items.some((it) => it.present)
    )
      states.add(`a rerun that asks nothing`)
    const now = plan.runs[r]!
    const present = now.items.filter((it) => it.present)
    if (!now.table && present.length > 0)
      states.add(`a findings table is missing`)
    for (const a of present) {
      if (a.finding === ``) states.add(`a request with no finding row`)
      if (a.passed.length === 0) states.add(`a request with no candidates`)
      if (a.cell.startsWith(`(`))
        states.add(`a file name with regex characters`)
      if (!a.path.includes(`.`)) states.add(`a file name with no extension`)
      // \uFFFF is one UTF-16 unit: the 1,500th code point, with more after it, ends what the judge sees (counted in
      // code points, as the judge's cut counts them).
      const points = Array.from(a.text)
      if (points.length > 1500 && points[1499] === `\uFFFF`)
        states.add(`a one-unit code point that ends the judged text`)
      for (const b of present) {
        if (a === b || a.path === b.path) continue
        const sameView =
          JSON.stringify({ ...viewOf(a, now.keyLines), path: `` }) ===
          JSON.stringify({ ...viewOf(b, now.keyLines), path: `` })
        if (sameView) states.add(`two requests with the same content`)
      }
    }
    if (r === 0) return
    const before = plan.runs[r - 1]!
    for (const it of present) {
      const prev = before.items.find((p) => p.path === it.path)!
      if (firstCodePoints(prev.text, 1500) !== firstCodePoints(it.text, 1500))
        states.add(`an edit inside the judged text`)
      else if (prev.text !== it.text)
        states.add(`an edit beyond the judged text`)
      if (it.judged.some((c) => before.keyLines[c] !== now.keyLines[c]))
        states.add(`a candidate text edit`)
    }
  })
  return [...states]
}

const T = true
const F = false
const DEFAULT_ITEM: ItemH = {
  text: [`a`],
  finding: [`a`],
  cands: `both`,
  stem: `plain`,
  ext: `.txt`,
  row: true,
}
const four = (g: CacheH): Array<ItemH> =>
  range(MAX_ITEMS).map((i) => ({ ...(g.items[i] ?? DEFAULT_ITEM) }))
const plain = (
  present: Array<boolean>,
  o: Partial<Omit<RunH, 'present'>> = {},
): RunH => ({
  present,
  answers: o.answers ?? [`K1`, `K1`, `K1`, `K1`],
  firstTry: o.firstTry ?? [T, T, T, T],
  retry: o.retry ?? [T, T, T, T],
  edits: o.edits ?? [],
  move: o.move ?? false,
  table: o.table ?? true,
})

export const cacheConstructed: Array<Constructed<CacheH>> = [
  {
    // Every request judged by the first run: the reruns' batches ask nothing, and write nothing.
    name: `a rerun that asks nothing`,
    enters: [`a rerun that asks nothing`],
    build: (g) => ({
      ...g,
      batchSize: 1,
      items: four(g),
      runs: [plain([T, T, T, T]), plain([T, T, T, T]), plain([T, T, T, T])],
    }),
  },
  {
    name: `a findings table is missing`,
    enters: [`a findings table is missing`],
    build: (g) => ({
      ...g,
      items: four(g),
      runs: [plain([T, F, F, F], { table: false })],
    }),
  },
  {
    name: `a cache hit after an intervening asking run`,
    enters: [`a cache hit after an intervening asking run`],
    build: (g) => ({
      ...g,
      items: four(g),
      runs: [plain([T, T, T, F]), plain([F, F, F, T]), plain([T, T, T, F])],
    }),
  },
  {
    name: `an edit inside the judged text`,
    enters: [`an edit inside the judged text`],
    build: (g) => ({
      ...g,
      // Item 0 has a finding row, so a view that drops its finding line differs from the true one.
      items: four(g).map((it, i) =>
        i === 0
          ? {
              ...it,
              text: [`a`, `a`, `a`, `a`, `a`],
              finding: [`a`],
              row: true,
            }
          : it,
      ),
      runs: [
        plain([T, F, F, F]),
        plain([T, F, F, F], {
          answers: [`K1`, `none`, `none`, `none`],
          edits: [{ target: `text`, item: 0, at: 3, unit: `b` }],
        }),
      ],
    }),
  },
  {
    name: `an edit beyond the judged text`,
    enters: [`an edit beyond the judged text`],
    build: (g) => ({
      ...g,
      items: four(g).map((it, i) =>
        i === 0 ? { ...it, text: range(1600).map((): Unit => `a`) } : it,
      ),
      runs: [
        plain([T, F, F, F]),
        plain([T, F, F, F], {
          answers: [`K1`, `none`, `none`, `none`],
          edits: [{ target: `text`, item: 0, at: 1650, unit: `b` }],
        }),
      ],
    }),
  },
  {
    name: `a one-unit code point that ends the judged text`,
    enters: [`a one-unit code point that ends the judged text`],
    build: (g) => ({
      ...g,
      items: four(g).map((it, i) =>
        i === 0
          ? {
              ...it,
              text: [...range(1499).map((): Unit => `a`), `\uFFFF`, `b`, `b`],
            }
          : it,
      ),
      runs: [plain([T, F, F, F])],
    }),
  },
  {
    name: `a moved run`,
    enters: [`a moved run`],
    build: (g) => ({
      ...g,
      items: four(g),
      runs: [
        plain([T, F, F, F]),
        plain([T, F, F, F], {
          answers: [`K1`, `none`, `none`, `none`],
          move: true,
        }),
      ],
    }),
  },
  {
    name: `a candidate text edit`,
    enters: [`a candidate text edit`],
    build: (g) => ({
      ...g,
      items: four(g).map((it, i) => (i === 0 ? { ...it, cands: `K1` } : it)),
      keys: { K1: [`a`, `a`], K2: [`a`, `a`] },
      runs: [
        plain([T, F, F, F]),
        plain([T, F, F, F], {
          answers: [`K1`, `none`, `none`, `none`],
          edits: [{ target: `K1`, item: 0, at: 0, unit: `b` }],
        }),
      ],
    }),
  },
  {
    name: `a request left unanswered is judged again`,
    enters: [`a request left unanswered is judged again`],
    build: (g) => ({
      ...g,
      items: four(g),
      runs: [
        plain([T, F, F, F], { firstTry: [F, F, F, F], retry: [F, F, F, F] }),
        plain([T, F, F, F]),
      ],
    }),
  },
  {
    name: `two requests with the same content`,
    enters: [`two requests with the same content`],
    build: (g) => ({
      ...g,
      items: four(g).map((it, i) =>
        i <= 1
          ? {
              text: [`a`],
              finding: [`a`],
              cands: `both`,
              stem: `plain`,
              ext: `.txt`,
              row: false,
            }
          : it,
      ),
      runs: [
        plain([T, T, F, F], { answers: [`K1`, `K2`, `none`, `none`] }),
        plain([T, T, F, F], { answers: [`K2`, `K1`, `none`, `none`] }),
      ],
    }),
  },
  {
    name: `a request with no finding row`,
    enters: [`a request with no finding row`],
    build: (g) => ({
      ...g,
      items: four(g).map((it, i) => (i === 0 ? { ...it, row: false } : it)),
      runs: [plain([T, F, F, F])],
    }),
  },
  {
    name: `a request with no candidates`,
    enters: [`a request with no candidates`],
    build: (g) => ({
      ...g,
      items: four(g).map((it, i) => (i === 0 ? { ...it, cands: `none` } : it)),
      runs: [plain([T, F, F, F], { answers: [`K2`, `none`, `none`, `none`] })],
    }),
  },
  {
    name: `a file name with no extension`,
    enters: [`a file name with no extension`],
    build: (g) => ({
      ...g,
      items: four(g).map((it, i) => (i === 0 ? { ...it, ext: `` } : it)),
      runs: [plain([T, F, F, F])],
    }),
  },
  {
    name: `a file name with regex characters`,
    enters: [`a file name with regex characters`],
    build: (g) => ({
      ...g,
      items: four(g).map((it, i) => (i === 0 ? { ...it, stem: `paren` } : it)),
      runs: [plain([T, F, F, F])],
    }),
  },
]

// ---------- J3a: the cache-only judge ----------

export interface OnlyH {
  entries: number
}
export const onlyArb: fc.Arbitrary<OnlyH> = fc.record({
  entries: fc.integer({ min: 1, max: 3 }),
})

// ---------- J3b: the Claude judge ----------

export type ClaudeMode =
  | `answer`
  | `answer-exit1`
  | `array`
  | `json-null`
  | `json-string`
  | `json-number`
  | `invalid`
  | `silent`
  | `stale`
  | `hang`
export interface ClaudeH {
  entries: number
  mode: ClaudeMode
  /** The answer for each entry, or null to leave it out of the file. */
  answers: Array<Value | null>
}
/**
 * One run of the Claude judge per case: each mode the fake process can take,
 * with the answers it writes. A process is a real spawn, so the cases are a
 * fixed list (every one runs), not a generated campaign.
 */
export const claudeCases: Array<ClaudeH> = [
  { entries: 2, mode: `answer`, answers: [`K1`, null, null] },
  { entries: 1, mode: `answer`, answers: [null, null, null] },
  { entries: 2, mode: `answer-exit1`, answers: [`K2`, `none`, null] },
  { entries: 1, mode: `array`, answers: [`K1`, null, null] },
  { entries: 1, mode: `invalid`, answers: [`K1`, null, null] },
  { entries: 2, mode: `silent`, answers: [`K1`, `K2`, null] },
  { entries: 2, mode: `stale`, answers: [`K1`, `K2`, null] },
  { entries: 1, mode: `json-null`, answers: [`K1`, null, null] },
  { entries: 1, mode: `json-string`, answers: [`K1`, null, null] },
  { entries: 1, mode: `json-number`, answers: [`K1`, null, null] },
  // Writes its answer, then hangs past the limit: stopped, and no answer.
  { entries: 1, mode: `hang`, answers: [`K1`, null, null] },
]

/**
 * The object the judge process writes for the batch, keyed by each entry's
 * path within the run: the answers it gives, when it writes an object. A
 * process that writes nothing, an array, a scalar, or invalid JSON leaves no
 * object.
 */
export type ClaudeOwed = {
  answer: Record<string, string> | null
  stopped?: true
}
export function predictClaude(h: ClaudeH): ClaudeOwed {
  // A call past its limit is stopped: no answer, whatever it wrote.
  if (h.mode === `hang`) return { answer: null, stopped: true }
  if (h.mode !== `answer` && h.mode !== `answer-exit1`) return { answer: null }
  const out: Record<string, string> = {}
  range(h.entries).forEach((i) => {
    const a = h.answers[i]
    if (a !== null && a !== undefined) out[`repros/famA/${i + 1}.txt`] = a
  })
  return { answer: out }
}

export function reachedClaude(h: ClaudeH): Array<string> {
  const states: Array<string> = []
  if (h.mode === `answer`) states.push(`an answer is written`)
  if (h.mode === `answer-exit1`) states.push(`an answer exits with an error`)
  if (h.mode === `array` || h.mode.startsWith(`json-`) || h.mode === `invalid`)
    states.push(`a non-object answer`)
  if (h.mode === `stale`) states.push(`a stale answer file`)
  if (h.mode === `hang`) states.push(`a call past its limit`)
  return states
}

// ---------- the cache pairs: a malformed pair gives no verdicts; the newer pair wins ----------

export type PairKind =
  | `valid`
  | `badJson`
  | `noOut`
  | `entriesNotArray`
  | `junkEntry`
  | `junkField`
  | `outArray`
  | `outNull`
  | `outScalar`
export interface PairH {
  kind: PairKind
  /** Whether the pair has an entry for each request. */
  covers: Array<boolean>
  /** The answer the pair records for each request; `absent` records none. */
  answers: Array<Value | `absent`>
  /** The pair's place in time: a higher rank is newer. */
  rank: number
  /** The field a `junkField` pair spoils in its first entry. */
  badField?: `id` | `finding` | `repro` | `candidates`
}
export interface PairsH {
  requests: number
  pairs: Array<PairH>
  /** Requests named by a path relative to the run (`0`, `1`): an array answer file has own keys `0`, `1`, … */
  relative: boolean
}
const pairArb: fc.Arbitrary<PairH> = fc.record({
  kind: fc.constantFrom<PairKind>(
    `valid`,
    `valid`,
    `valid`,
    `badJson`,
    `noOut`,
    `entriesNotArray`,
    `junkEntry`,
    `junkField`,
    `outArray`,
    `outNull`,
    `outScalar`,
  ),
  covers: fc.array(fc.boolean(), { minLength: 3, maxLength: 3 }),
  answers: fc.array(fc.constantFrom<Value | `absent`>(`K1`, `none`, `absent`), {
    minLength: 3,
    maxLength: 3,
  }),
  rank: fc.integer({ min: 0, max: 9 }),
  badField: fc.constantFrom<`id` | `finding` | `repro` | `candidates`>(
    `id`,
    `finding`,
    `repro`,
    `candidates`,
  ),
})
export const pairsArb: fc.Arbitrary<PairsH> = fc.record({
  requests: fc.integer({ min: 1, max: 3 }),
  pairs: fc.array(pairArb, { maxLength: 3 }),
  relative: fc.boolean(),
})

/** A pair's time: distinct for every pair, and ordered by its rank first. */
export const pairTime = (p: PairH, k: number): number => p.rank * 3 + k

export const pairPath = (h: PairsH, i: number): string =>
  h.relative ? `${i}` : `repros/famA/${i + 1}.txt`
const givers = (h: PairsH, i: number) =>
  h.pairs
    .map((p, k) => ({ p, k }))
    .filter(
      ({ p }) => p.kind === `valid` && p.covers[i] && p.answers[i] !== `absent`,
    )

export interface PairsExpect {
  /** The requests the judge is asked, by path within the run, sorted. */
  asked: Array<string>
  /** Each request's verdict, sorted by path. */
  verdict: Array<[string, Value]>
  /** The verdicts that come from a valid pair, sorted by path. */
  newest: Array<[string, Value]>
}

/**
 * A request takes the answer of the newest valid pair that records one for it.
 * A malformed pair gives no verdict, and a request no valid pair answers is
 * asked, and the judge answers K2.
 */
export function predictPairs(h: PairsH): PairsExpect {
  const asked: Array<string> = []
  const verdict: Array<[string, Value]> = []
  const newest: Array<[string, Value]> = []
  for (let i = 0; i < h.requests; i++) {
    const gs = givers(h, i)
    if (gs.length === 0) {
      asked.push(pairPath(h, i))
      verdict.push([pairPath(h, i), `K2`])
      continue
    }
    const best = gs.reduce((a, b) =>
      pairTime(b.p, b.k) > pairTime(a.p, a.k) ? b : a,
    )
    verdict.push([pairPath(h, i), best.p.answers[i] as Value])
    newest.push([pairPath(h, i), best.p.answers[i] as Value])
  }
  asked.sort()
  verdict.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  return { asked, verdict, newest }
}

export function reachedPairs(h: PairsH): Array<string> {
  const states = new Set<string>()
  for (let i = 0; i < h.requests; i++) {
    if (h.pairs.some((p) => p.kind !== `valid` && p.covers[i]))
      states.add(`a malformed pair covers a request`)
    if (new Set(givers(h, i).map((g) => g.p.answers[i])).size > 1)
      states.add(`two valid pairs answer one request differently`)
    if (h.relative && h.pairs.some((p) => p.kind === `outArray` && p.covers[i]))
      states.add(
        `an array answer file covers a request named by a relative path`,
      )
  }
  return [...states]
}

export const pairsConstructed: Array<Constructed<PairsH>> = [
  {
    name: `a pair with a bad id in its first entry`,
    enters: [`a malformed pair covers a request`],
    build: () => ({
      relative: false,
      requests: 2,
      pairs: [
        {
          kind: `junkField`,
          covers: [true, true, false],
          answers: [`K1`, `K1`, `absent`],
          rank: 0,
          badField: `id`,
        },
      ],
    }),
  },
  {
    name: `a pair with a bad finding in its first entry`,
    enters: [`a malformed pair covers a request`],
    build: () => ({
      relative: false,
      requests: 2,
      pairs: [
        {
          kind: `junkField`,
          covers: [true, true, false],
          answers: [`K1`, `K1`, `absent`],
          rank: 0,
          badField: `finding`,
        },
      ],
    }),
  },
  {
    name: `a pair with a bad repro in its first entry`,
    enters: [`a malformed pair covers a request`],
    build: () => ({
      relative: false,
      requests: 2,
      pairs: [
        {
          kind: `junkField`,
          covers: [true, true, false],
          answers: [`K1`, `K1`, `absent`],
          rank: 0,
          badField: `repro`,
        },
      ],
    }),
  },
  {
    name: `a pair with a bad candidates in its first entry`,
    enters: [`a malformed pair covers a request`],
    build: () => ({
      relative: false,
      requests: 2,
      pairs: [
        {
          kind: `junkField`,
          covers: [true, true, false],
          answers: [`K1`, `K1`, `absent`],
          rank: 0,
          badField: `candidates`,
        },
      ],
    }),
  },
  {
    name: `a pair whose output is null`,
    enters: [`a malformed pair covers a request`],
    build: () => ({
      relative: false,
      requests: 1,
      pairs: [
        {
          kind: `outNull`,
          covers: [true, false, false],
          answers: [`K1`, `absent`, `absent`],
          rank: 0,
          badField: `id`,
        },
      ],
    }),
  },
  {
    name: `a malformed pair covers a request`,
    enters: [`a malformed pair covers a request`],
    build: () => ({
      relative: false,
      requests: 2,
      pairs: [
        {
          kind: `junkEntry`,
          covers: [true, true, false],
          answers: [`K1`, `K1`, `absent`],
          rank: 0,
          badField: `id`,
        },
      ],
    }),
  },
  {
    name: `two valid pairs answer one request differently`,
    enters: [`two valid pairs answer one request differently`],
    build: () => ({
      relative: false,
      requests: 1,
      pairs: [
        {
          kind: `valid`,
          covers: [true, false, false],
          answers: [`none`, `absent`, `absent`],
          rank: 5,
          badField: `id`,
        },
        {
          kind: `valid`,
          covers: [true, false, false],
          answers: [`K1`, `absent`, `absent`],
          rank: 1,
          badField: `id`,
        },
      ],
    }),
  },
  {
    // An array answer file has own keys 0, 1, …: for a request named `0` it would pose as a verdict.
    name: `an array answer file covers a request named by a relative path`,
    enters: [
      `a malformed pair covers a request`,
      `an array answer file covers a request named by a relative path`,
    ],
    build: () => ({
      relative: true,
      requests: 1,
      pairs: [
        {
          kind: `outArray`,
          covers: [true, false, false],
          answers: [`K1`, `absent`, `absent`],
          rank: 0,
          badField: `id`,
        },
      ],
    }),
  },
]

// ---------- the batch size ----------

/** Batch sizes below 1, and 1 as a control. */
export const batchSizeCases: Array<number> = [0, -1, 0.5, 1]
/** A batch size below 1 is named by judgeItems's error; any other returns. */
export const predictBatchSize = (
  bs: number,
): { named: boolean; returned: boolean } => ({
  named: bs < 1,
  returned: bs >= 1,
})
