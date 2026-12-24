/**
 * The persistent receiving host preserves every quoted command word and the
 * last environment assignment to each name. This oracle owns receivingCommand,
 * including empty words, shell metacharacters and prototype-shaped names.
 *
 * ```ts
 * receivingCommand({ A: 'old' }, "A='new value'", "-t 'a;b'") // → A=new value, ['-t', 'a;b']
 * receivingCommand({}, "A=''", "''") // → A='', ['']
 * receivingCommand({}, 'echo hello', '') // → rejects a non-assignment prefix
 * ```
 * For every generated receiving command, assignments retain the last value
 * per name and quoted CLI words retain their order. Operators and prefixes
 * containing non-assignments report an error. Authority: Decision by Kyle
 * Mathews (GitHub KyleAMathews), 2026-12-22: use a persistent real Vitest host
 * preserving filtering and environments.
 *
 * The model reads the values before shell quoting. The driver quotes them
 * and records the actual parser's result or error. Constructed histories
 * supply overwritten and prototype names, empty words and invalid commands.
 * Dropping an empty word calibrates the check. Limits: three names, strings
 * up to 20 UTF-16 units, eight assignments and arguments; general shell
 * programs are outside this generated assignment-and-argument port.
 */
import fc from 'fast-check'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import { receivingCommand } from './oracle-property-self-oracle-runtime-client.js'

type History = {
  base: Array<[string, string]>
  assignments: Array<[string, string]>
  args: Array<string>
  invalid: `none` | `operator` | `assignment` | `tail operator` | `empty name`
}
const text = fc
  .array(fc.integer({ min: 0, max: 65535 }), { maxLength: 20 })
  .map(
    (units) => String.fromCharCode(...units),
    (value) => {
      if (typeof value !== `string`) throw new Error(`not a string`)
      return value.split(``).map((unit) => unit.charCodeAt(0))
    },
  )
const pairs = fc.array(fc.tuple(fc.constantFrom(`A`, `B`, `__proto__`), text), {
  maxLength: 8,
})
const arbitrary = fc.record({
  base: pairs,
  assignments: pairs,
  args: fc.array(text, { maxLength: 8 }),
  invalid: fc.constantFrom(
    `none`,
    `operator`,
    `assignment`,
    `tail operator`,
    `empty name`,
  ),
})
const quote = (word: string) => `'${word.replace(/'/g, `'\\''`)}'`
const example = (changes: Partial<History>): History => ({
  base: [],
  assignments: [],
  args: [],
  invalid: `none`,
  ...changes,
})
type Seen = {
  env?: Record<string, string | undefined>
  args?: Array<string>
  error?: boolean
}
const model = (history: History): Seen =>
  history.invalid !== `none`
    ? { error: true }
    : {
        env: Object.fromEntries([...history.base, ...history.assignments]),
        args: history.args,
      }
const reached = (history: History) => [
  ...(history.assignments.some(([key]) => key === `__proto__`)
    ? [`prototype name`]
    : []),
  ...(new Set(history.assignments.map(([key]) => key)).size <
  history.assignments.length
    ? [`overwrite`]
    : []),
  ...(history.args.includes(``) ? [`empty word`] : []),
  ...(history.invalid === `none` ? [] : [`invalid command`]),
]
oracleProperty({
  id: `self-oracle.command`,
  law: {
    statement: `For every receiving command, assignments preserve the last value per name and every quoted CLI word in order; operators and non-assignment prefixes report an error.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: use a persistent real Vitest host preserving filtering and environments.`,
    limits: `Only generated assignment prefixes and quoted argument words, up to eight per list; three names and 20 UTF-16-unit values.`,
  },
  histories: {
    arbitrary,
    runs: 100,
    fixedSeeds: [20261222],
    states: [`prototype name`, `overwrite`, `empty word`, `invalid command`],
    constructed: [
      {
        name: `prototype name`,
        enters: [`prototype name`],
        build: (): History =>
          example({ assignments: [[`__proto__`, `value`]] }),
      },
      {
        name: `overwrite`,
        enters: [`overwrite`],
        build: (): History =>
          example({
            assignments: [
              [`A`, `old`],
              [`A`, `new`],
            ],
          }),
      },
      {
        name: `empty word`,
        enters: [`empty word`],
        build: (): History => example({ args: [``] }),
      },
      {
        name: `operator`,
        enters: [`invalid command`],
        build: (): History => example({ invalid: `operator` }),
      },
      {
        name: `tail operator`,
        enters: [`invalid command`],
        build: (): History => example({ invalid: `tail operator` }),
      },
      {
        name: `empty name`,
        enters: [`invalid command`],
        build: (): History => example({ invalid: `empty name` }),
      },
      {
        name: `assignment`,
        enters: [`invalid command`],
        build: (): History => example({ invalid: `assignment` }),
      },
    ],
    fixed: [
      {
        name: `quotes remain literal`,
        history: example({
          assignments: [[`A`, `';$HOME\n`]],
          args: [`-t`, `a'b; #$HOME\n`],
        }),
      },
    ],
  },
  model,
  reached,
  driver: (history, observe) => {
    const head =
      history.invalid === `operator`
        ? `A=x; echo bad`
        : history.invalid === `assignment`
          ? `echo bad`
          : history.invalid === `empty name`
            ? `=value`
            : history.assignments
                .map(([key, value]) => `${key}=${quote(value)}`)
                .join(` `)
    try {
      observe(
        `parsed`,
        receivingCommand(
          Object.fromEntries(history.base),
          head,
          history.invalid === `tail operator`
            ? `one ; two`
            : history.args.map(quote).join(` `),
        ),
      )
    } catch {
      observe(`parsed`, { error: true })
    }
  },
  check: (_history, trace, expected) => {
    const actual = trace.find(
      ({ checkpoint }) => checkpoint === `parsed`,
    )?.value
    return JSON.stringify(actual) === JSON.stringify(expected)
      ? pass
      : violation(
          `parsed`,
          `receiving command changed its words or environment`,
          `command`,
          { actual, expected },
        )
  },
  calibrations: [
    {
      name: `reject a lost empty argument`,
      history: { constructed: `empty word` },
      law: `command`,
      corrupt: (trace) => {
        const altered = structuredClone([...trace])
        ;(altered[0]!.value as Seen).args = []
        return altered
      },
    },
  ],
  owns: [
    `tests/oracle-property-self-oracle-runtime-client.ts#receivingCommand`,
  ],
})
