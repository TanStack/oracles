/**
 * A mutant's fast judges must not wait behind every chunk of a slower
 * owner. This oracle owns judgeSchedule's merge of the files' copy sequences.
 *
 * ```js
 * judgeSchedule([slowOwner, fastOwner]) // → fast ready chunks run first
 * judgeSchedule([ownerWithSlowHeadAndFastTail]) // → the head still runs first
 * judgeSchedule([equalCostOwner, equalCostOwner]) // → owner order breaks ties
 * ```
 *
 * For every set of ordered owner chunks, the next copy is the ready chunk
 * with least summed coarse baseline test time, with ties in owner order.
 * Each file retains its existing sequence. Decision by Kyle Mathews (GitHub
 * KyleAMathews), 2026-12-21: address cross-file scheduling so fast checks run
 * before the existing ten-second budget expires. Coarse time steps and each
 * file's sequence are the existing L3/order rules in plan.mjs.
 *
 * The model describes predecessor and cost constraints, not a merge queue.
 * The check verifies every copy exactly once, every predecessor before its
 * successor, and no cheaper ready copy postponed. Whole-file selections
 * include all their tests; unselected test costs do not affect a chunk.
 * Empty files, late cheap owners, ties, cheap tails and whole-file loads are
 * constructed. Times span zero and step boundaries. The grammar supplies
 * valid precomputed chunks; judgeSequence owns how they are formed.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import { judgeSchedule } from './plan.mjs'

const file = fc.record({
  whole: fc.boolean(),
  times: fc.array(
    fc.array(fc.integer({ min: 0, max: 3000 }), { minLength: 1, maxLength: 3 }),
    { maxLength: 3 },
  ),
  decoy: fc.integer({ min: 0, max: 10000 }),
})
const arbitrary = fc.array(file, { maxLength: 3 })
const input = (history) =>
  history.map((h, owner) => {
    let next = 0
    const chunks = h.times.map((times) =>
      times.map(() => `f${owner} > ${next++}`),
    )
    return {
      file: `f${owner}`,
      chunks: h.whole ? [null] : chunks,
      tests: [
        ...h.times.flatMap((times, i) =>
          times.map((ms, j) => ({ key: chunks[i][j], ms })),
        ),
        { key: `f${owner} > decoy`, ms: h.decoy },
      ],
    }
  })
const id = ({ file, select }) => JSON.stringify([file, select])
// A formula for the specified coarse powers of two, independent of the
// production loop that finds a step.
const coarse = (ms) =>
  ms < 100 ? 0 : 100 * 2 ** Math.floor(Math.log2(ms / 100))
const model = (h) =>
  input(h).flatMap((f, owner) =>
    f.chunks.map((select, index) => ({
      id: id({ file: f.file, select }),
      prior: index ? id({ file: f.file, select: f.chunks[index - 1] }) : null,
      owner,
      cost: f.tests
        .filter((t) => select === null || select.includes(t.key))
        .reduce((sum, t) => sum + coarse(t.ms), 0),
    })),
  )
const sample = (times, whole = false, decoy = 0) => ({ times, whole, decoy })

oracleProperty({
  id: 'oracle-gaps.plan.judge-schedule',
  owns: ['oracle-gaps/plan.mjs#judgeSchedule'],
  law: {
    statement:
      'For every set of ordered owner-file chunks, run each chunk once after its predecessor, always choosing a ready chunk with least summed coarse baseline test time and breaking ties in original owner order.',
    authority:
      'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21: address cross-file scheduling so fast checks run before the existing ten-second budget expires; existing L3/order coarse steps and per-file sequences.',
    limits:
      'Up to three owners and three chunks each, with up to three tests per chunk, integer times 0..3000 ms and one unselected decoy. Receiving execution, kill confirmation and charging stored copies are separate boundaries.',
  },
  histories: {
    arbitrary,
    runs: 100,
    fixedSeeds: [20261221],
    bases: 1,
    states: [
      'empty',
      'late cheap owner',
      'cheap tail',
      'ties',
      'whole file',
      'unselected time',
    ],
    constructed: [
      { name: 'empty', enters: ['empty'], build: () => [] },
      {
        name: 'late cheap owner',
        enters: ['late cheap owner'],
        build: () => [sample([[2000], [1000]]), sample([[0]])],
      },
      {
        name: 'cheap tail',
        enters: ['cheap tail'],
        build: () => [sample([[2000], [0]]), sample([[1000]])],
      },
      {
        name: 'ties',
        enters: ['ties'],
        build: () => [sample([[100], [199]]), sample([[199], [100]])],
      },
      {
        name: 'whole file',
        enters: ['whole file'],
        build: () => [sample([[0]], true, 3000), sample([[200]])],
      },
      {
        name: 'unselected time',
        enters: ['unselected time'],
        build: () => [sample([[0]], false, 10000), sample([[100]])],
      },
    ],
  },
  reached: (h) => [
    ...(h.length === 0 ? ['empty'] : []),
    ...(h.length > 1 && h[0].times[0]?.[0] === 2000 && h[1].times[0]?.[0] === 0
      ? ['late cheap owner']
      : []),
    ...(h.some((f) => f.times[0]?.[0] === 2000 && f.times[1]?.[0] === 0)
      ? ['cheap tail']
      : []),
    ...(h.length > 1 && h[0].times[0]?.[0] === 100 && h[1].times[0]?.[0] === 199
      ? ['ties']
      : []),
    ...(h.some((f) => f.whole) ? ['whole file'] : []),
    ...(h.some((f) => !f.whole && f.decoy === 10000)
      ? ['unselected time']
      : []),
  ],
  model,
  driver(h, observe) {
    try {
      observe('schedule', judgeSchedule(input(h)))
    } catch (error) {
      observe('schedule', { error: error.message })
    }
  },
  check(_, trace, expected) {
    const actual = trace[0]?.value
    const law = 'fast ready owners'
    const count = differs('schedule', law, actual?.length, expected.length)
    if (count) return count
    const seen = new Set()
    for (const step of actual) {
      const key = id(step),
        chosen = expected.find((n) => n.id === key)
      const ready = (n) =>
        !seen.has(n.id) && (n.prior === null || seen.has(n.prior))
      const valid =
        chosen &&
        !seen.has(key) &&
        ready(chosen) &&
        !expected.some(
          (n) =>
            ready(n) &&
            (n.cost < chosen.cost ||
              (n.cost === chosen.cost && n.owner < chosen.owner)),
        )
      const failure = differs('schedule', law, !!valid, true)
      if (failure) return failure
      seen.add(key)
    }
    return pass
  },
  calibrations: [
    {
      name: 'slow owner first',
      history: { constructed: 'late cheap owner' },
      law: 'fast ready owners',
      corrupt: () => [
        {
          checkpoint: 'schedule',
          value: input([sample([[2000], [1000]]), sample([[0]])]).flatMap((f) =>
            f.chunks.map((select) => ({ file: f.file, select })),
          ),
        },
      ],
    },
  ],
})
