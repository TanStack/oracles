/**
 * The persistent self-oracle host reloads each receiving graph without
 * recompiling unchanged source. This oracle owns createSourceCompiler:
 * every requested value comes from that file's current source, and each
 * unchanged repeat spends zero transformer calls.
 *
 * ```ts
 * const compile = createSourceCompiler(transform)
 * compile('a.ts', 'old') // → transform('a.ts', 'old'), one call
 * compile('a.ts', 'old') // → the same value, zero more calls
 * compile('a.ts', 'new') // → transform('a.ts', 'new'), one more call
 * ```
 * A single shared last value saves work for adjacent imports but recompiles
 * a.ts after b.ts. The budget applies separately to each file, including
 * empty names and text and names such as __proto__.
 *
 * For every source request sequence, the value law owes the transform of
 * each requested pair. For every such sequence, the feedback budget owes
 * exactly one transformer call at each file's first request or text change,
 * and none on an unchanged request. Authority: AGENTS.md's deterministic
 * fast feedback requirement and Kyle Mathews (GitHub KyleAMathews),
 * 2026-12-22: repair the self-oracle feedback loop. The work observation
 * counts the expensive builtin directly; a runner timeout proves no budget.
 *
 * The model reads the request sequence, locating each request's previous
 * request for the same file. The driver supplies a deterministic transform,
 * records every call and returned value, and compares at completion. The
 * grammar varies repeats, changes and interleaved files. It admits any
 * string file identity or source within the stated lengths; it has no
 * path-legality filter because the compiler performs no filesystem access.
 * Limits: at most 20 requests, 12-character file names and 24-character
 * source strings; transformer exceptions and mutable return values are not
 * supplied. The real TypeScript transformer and host wiring are receiving
 * concerns, covered by the framework oracle.
 */
import fc from 'fast-check'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import { createSourceCompiler } from './oracle-property-self-oracle-source.mjs'

type Request = { file: string; text: string }
type History = Array<Request>
type Seen = { values: Array<string>; calls: Array<Request>; error?: string }
const arbitrary = fc.array(
  fc.record({
    file: fc.string({ maxLength: 12 }),
    text: fc.string({ maxLength: 24 }),
  }),
  { minLength: 0, maxLength: 20 },
)
const histories = {
  arbitrary,
  runs: 100,
  fixedSeeds: [20261222],
  states: [`repeat`, `change`, `interleaved`],
  constructed: [
    {
      name: `repeat`,
      enters: [`repeat`],
      build: (base: History): History => [
        base[0] ?? { file: ``, text: `` },
        base[0] ?? { file: ``, text: `` },
      ],
    },
    {
      name: `change`,
      enters: [`change`],
      build: (base: History): History => [
        { file: base[0]?.file ?? ``, text: `` },
        { file: base[0]?.file ?? ``, text: `x` },
      ],
    },
    {
      name: `interleaved`,
      enters: [`repeat`, `interleaved`],
      build: (base: History): History => [
        { file: `a`, text: base[0]?.text ?? `` },
        { file: `b`, text: base[0]?.text ?? `` },
        { file: `a`, text: base[0]?.text ?? `` },
      ],
    },
  ],
  fixed: [
    {
      name: `empty and prototype names`,
      history: [
        { file: ``, text: `` },
        { file: `__proto__`, text: `x` },
        { file: ``, text: `` },
        { file: `__proto__`, text: `` },
      ],
    },
  ],
}
// The transform port makes both its input and output observable, without
// importing any TypeScript compiler decision into the independent model.
const token = ({ file, text }: Request) => JSON.stringify([file, text])
const model = (history: History): Seen => ({
  values: history.map(token),
  calls: history.filter((request, index) => {
    const previous = history
      .slice(0, index)
      .reverse()
      .find(({ file }) => file === request.file)
    return previous === undefined || previous.text !== request.text
  }),
})
const reached = (history: History) => {
  const states = new Set<string>()
  for (const [index, request] of history.entries()) {
    const at = history
      .slice(0, index)
      .map(({ file }) => file)
      .lastIndexOf(request.file)
    if (at < 0) continue
    states.add(history[at]!.text === request.text ? `repeat` : `change`)
    if (at < index - 1) states.add(`interleaved`)
  }
  return [...states]
}
const driver = (
  history: History,
  observe: (checkpoint: string, value: Seen) => void,
) => {
  const calls: Array<Request> = []
  const values: Array<string> = []
  try {
    const compile = createSourceCompiler((file: string, text: string) => {
      calls.push({ file, text })
      return token({ file, text })
    })
    for (const { file, text } of history) values.push(compile(file, text))
    observe(`compiled`, { calls, values })
  } catch (error) {
    observe(`compiled`, { calls, values, error: String(error) })
  }
}
for (const field of [`values`, `calls`] as const) {
  const law = field === `calls` ? `feedback budget` : `source value`
  oracleProperty({
    id:
      field === `calls`
        ? `self-oracle.source-work`
        : `self-oracle.source-value`,
    law: {
      statement:
        field === `calls`
          ? `For every request sequence, compilation spends one transformer call per file's first request or source change, and zero on unchanged requests.`
          : `For every request sequence, each compiled value is the transform of the requested file and its current source.`,
      authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: Run every authored history and calibration exactly once, preserve required-state coverage and bound calibration selection, run the existing generated seeds/runs/base budgets once across the whole suite, and compile unchanged source once per real Vitest session.`,
      limits: `At most 20 requests with 12-character file names and 24-character source text; a total deterministic transformer returning immutable strings. This law counts calls, not elapsed time.`,
    },
    histories,
    model,
    reached,
    driver,
    check: (_history, trace, expected) => {
      const actual = trace.find(({ checkpoint }) => checkpoint === `compiled`)
        ?.value as Seen | undefined
      return actual?.error === undefined &&
        JSON.stringify(actual?.[field]) === JSON.stringify(expected[field])
        ? pass
        : violation(`compiled`, `unexpected ${field}`, law, {
            actual: actual?.[field],
            expected: expected[field],
          })
    },
    calibrations: [
      {
        name:
          field === `calls`
            ? `reject repeated compilation`
            : `reject stale source`,
        history: { constructed: `interleaved` },
        law,
        corrupt: (trace) => {
          const altered = structuredClone([...trace])
          const seen = altered.find(
            ({ checkpoint }) => checkpoint === `compiled`,
          )!.value as Seen
          if (field === `calls`) seen.calls.push(seen.calls[0]!)
          else seen.values[0] += `stale`
          return altered
        },
      },
    ],
    owns: [`tests/oracle-property-self-oracle-source.mjs#createSourceCompiler`],
  })
}
