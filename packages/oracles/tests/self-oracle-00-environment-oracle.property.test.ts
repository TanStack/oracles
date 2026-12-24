/**
 * A receiving worker sees exactly the requested environment, including real
 * absence of omitted or undefined names. This oracle owns receivingEnvironment,
 * which prepares the isolated real Vitest host before its workers start.
 *
 * ```ts
 * receivingEnvironment({ A: 'outer' }, {}) // → A is absent
 * receivingEnvironment({ A: 'outer' }, { A: undefined }) // → A is absent
 * receivingEnvironment({ A: 'outer' }, { A: 'child' }) // → A is 'child'
 * ```
 * For every receiving environment, requested string values replace the
 * parent's values and every other name is absent. The returned Vitest env
 * contains only those strings, since assigning undefined to process.env
 * produces the string 'undefined'. Authority: Decision by Kyle Mathews
 * (GitHub KyleAMathews), 2026-12-22: use a persistent real Vitest host
 * preserving environments. The real API oracle supplies the receiving
 * witness for parent-present/child-absent and explicitly supplied values.
 *
 * The model maintains the requested name/value dictionary from authored
 * assignments. The driver uses a target that stringifies assignments as
 * Node's process.env does, then records both the target and returned env.
 * Constructed histories distinguish deletion from undefined assignment,
 * replacement from inheritance, and prototype-shaped environment names.
 * Keeping a stale parent value calibrates the comparison. Limits: up to
 * eight assignments per input, five names and 12-character string values;
 * this law does not judge arbitrary JavaScript property setters.
 */
import fc from 'fast-check'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import { receivingEnvironment } from './oracle-property-self-oracle-environment.mjs'

type Entry = [string, string | undefined]
type History = { current: Array<Entry>; requested: Array<Entry> }
type Seen = {
  target: Array<[string, unknown]>
  returned: Array<[string, unknown]>
}
const entries = fc.array(
  fc.tuple(
    fc.constantFrom(`A`, `B`, `__proto__`, `toString`, `constructor`),
    fc.option(fc.string({ maxLength: 12 }), { nil: undefined }),
  ),
  { maxLength: 8 },
)
const rows = (object: Record<string, unknown>) =>
  Object.entries(object)
    .map(([key, value]): [string, unknown] => [
      key,
      value === undefined ? null : value,
    ])
    .sort(([a], [b]) => a.localeCompare(b))
const model = ({ requested }: History) => {
  const values = new Map<string, string>()
  for (const [key, value] of requested) {
    if (value === undefined) values.delete(key)
    else values.set(key, value)
  }
  return [...values].sort(([a], [b]) => a.localeCompare(b))
}
oracleProperty({
  id: `self-oracle.environment`,
  law: {
    statement: `For every receiving environment, the isolated host and returned Vitest env contain exactly the requested string values, with omitted and undefined names absent.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: use a persistent real Vitest host preserving environments.`,
    limits: `Eight assignments per input, five names including prototype-shaped names, 12-character values, Node-like stringifying target; the real API oracle supplies the actual receiving witness.`,
  },
  histories: {
    arbitrary: fc.record({ current: entries, requested: entries }),
    runs: 100,
    fixedSeeds: [20261222],
    states: [`absent parent`, `undefined parent`, `overridden parent`],
    constructed: [
      {
        name: `absent parent`,
        enters: [`absent parent`],
        build: (): History => ({ current: [[`A`, `outer`]], requested: [] }),
      },
      {
        name: `undefined parent`,
        enters: [`undefined parent`],
        build: (): History => ({
          current: [[`A`, `outer`]],
          requested: [[`A`, undefined]],
        }),
      },
      {
        name: `overridden parent`,
        enters: [`overridden parent`],
        build: (): History => ({
          current: [[`__proto__`, `outer`]],
          requested: [[`__proto__`, `child`]],
        }),
      },
    ],
  },
  model,
  reached: ({ current, requested }) => {
    const next = new Map(requested)
    return [
      ...(current.some(([key]) => !next.has(key)) ? [`absent parent`] : []),
      ...(current.some(([key]) => next.has(key) && next.get(key) === undefined)
        ? [`undefined parent`]
        : []),
      ...(current.some(
        ([key, value]) =>
          next.has(key) &&
          next.get(key) !== undefined &&
          next.get(key) !== String(value),
      )
        ? [`overridden parent`]
        : []),
    ]
  },
  driver: (history, observe) => {
    const target: Record<string, string> = new Proxy(
      Object.create(null) as Record<string, string>,
      {
        set: (object, key, value) => Reflect.set(object, key, String(value)),
      },
    )
    Object.assign(target, Object.fromEntries(history.current))
    try {
      const returned = receivingEnvironment(
        target,
        Object.fromEntries(history.requested),
      )
      observe(`environment`, { target: rows(target), returned: rows(returned) })
    } catch (error) {
      observe(`error`, String(error))
    }
  },
  check: (_history, trace, expected) => {
    const seen = trace[0]?.value as Seen | undefined
    return trace.length === 1 &&
      trace[0]!.checkpoint === `environment` &&
      JSON.stringify(seen?.target) === JSON.stringify(expected) &&
      JSON.stringify(seen?.returned) === JSON.stringify(expected)
      ? pass
      : violation(
          `environment`,
          `receiving environment retained or changed a name`,
          `receiving environment`,
          { actual: trace, expected },
        )
  },
  calibrations: [
    {
      name: `reject a retained parent name`,
      history: { constructed: `absent parent` },
      law: `receiving environment`,
      corrupt: (trace) => {
        const altered = structuredClone([...trace])
        ;(altered[0]!.value as Seen).target.push([`A`, `outer`])
        return altered
      },
    },
  ],
  owns: [`tests/oracle-property-self-oracle-environment.mjs`],
})
