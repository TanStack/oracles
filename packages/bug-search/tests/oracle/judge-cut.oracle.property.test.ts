/**
 * This oracle owns the cut of what the judge is shown: the first 1,500 code
 * points of a repro and the first 400 of its finding row, as
 * `codePointSlice(text, n)` returns them. It owns `src/text.ts#codePointSlice`.
 *
 * ```ts
 * codePointSlice(`${'a'.repeat(1499)}\uFFFFbb`, 1500) // → the 1,499 a's and \uFFFF
 * codePointSlice(`${'a'.repeat(1499)}😀bb`, 1500) // → the 1,499 a's and the whole emoji
 * ```
 *
 * A cut by UTF-16 units splits an astral code point in two; a cut that counts
 * \uFFFF, the last code point of one unit, as two units takes one code point
 * too many. Both are wrong only at the cut, where the judge's view of a request
 * (and so its cache key) changes.
 *
 * Laws. For every text, the judge is shown its first 1,500 code points of a
 * repro and 400 of a finding row: whole code points, whether they take one
 * UTF-16 unit or two (cut).
 *
 * How the oracle knows. The histories are enumerated texts with an edge code
 * point at the cut, an astral text, and a text shorter than the cut, at both
 * lengths. The model is `Array.from(text).slice(0, n)`: code points, as a
 * JavaScript string iterates them. The cut is judged here on its own, so a
 * wrong cut is found without the judge cache law's long texts (whose failures
 * shrink slowly).
 *
 * Limits: texts of one code point repeated, with one edge code point at the cut.
 */
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { codePointSlice } from '../../src/text.ts'
import type { Observation } from '@tanstack/oracles'

const seen = (trace: ReadonlyArray<Observation>, c: string): unknown =>
  trace.find((o) => o.checkpoint === c)?.value

/** A text and how many code points of it the judge is shown (1,500 of a repro, 400 of a finding row). */
type Cut = { name: string; text: string; n: number }
const A = (k: number) => `a`.repeat(k)
const cuts: Array<Cut> = [
  // ￿ is one UTF-16 unit, the astral emoji two: the cut counts code points, never units.
  ...[1500, 400].flatMap((n) => [
    { name: `\\uFFFF ends the cut at ${n}`, text: `${A(n - 1)}￿bb`, n },
    {
      name: `an astral code point ends the cut at ${n}`,
      text: `${A(n - 1)}\u{1F600}bb`,
      n,
    },
    {
      name: `astral code points only, at ${n}`,
      text: `\u{1F600}`.repeat(n + 2),
      n,
    },
    { name: `a text shorter than ${n}`, text: A(n - 1), n },
  ]),
]

oracleProperty({
  id: `bug-search.judge.cut`,
  law: {
    statement: `For every text, the judge is shown its first 1,500 code points of a repro and 400 of a finding row: whole code points, whether they take one UTF-16 unit or two.`,
    authority: `The judge cache law (bug-search.judge.cache), its limits: the judge sees the first 1,500 code points of a repro and the first 400 of its finding line. packages/bug-search/src/text.ts \`codePointSlice\`: Python's \`s[:n]\` on a str.`,
    limits: `Texts of one code point repeated, with one of the edge code points at the cut.`,
  },
  owns: [`src/text.ts#codePointSlice`],
  histories: { enumerated: cuts },
  label: (c) => c.name,
  model: (c: Cut) => Array.from(c.text).slice(0, c.n).join(``),
  driver: (c, observe) => observe(`shown`, codePointSlice(c.text, c.n)),
  check: (_c, trace, owed) =>
    differs(`shown`, `cut`, seen(trace, `shown`), owed) ?? pass,
  calibrations: [
    {
      name: `a cut that splits the astral code point's units`,
      law: `cut`,
      history: { enumerated: 1 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `shown` ? { ...o, value: `${A(1499)}\uD83D` } : o,
        ),
    },
  ],
})
