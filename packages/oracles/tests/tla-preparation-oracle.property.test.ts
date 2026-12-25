/**
 * Preparation publishes only a complete finite TLA graph. A violated model,
 * an empty initial set, or a search beyond its caller's bounds cannot become
 * an expected answer. This oracle owns the graph preparation and public loader.
 *
 * ```ts
 * tlaModel({ file, limits, ...mapping }) // → a reusable model after a complete search
 * tlaModel({ file, limits: tooSmall, ...mapping }) // → rejects the incomplete search
 * tlaModel({ file: brokenSpec, limits, ...mapping }) // → rejects the model violation
 * tlaModel({ ...options, configFile, checkDeadlock: false }) // → uses the selected configuration and explicit terminal-state policy
 * ```
 *
 * For every finite counter modulus and explicit preparation budget, the
 * adapter returns exactly the counter's reachable values and labeled steps
 * when the search fits, and rejects a violated invariant or exceeded budget.
 * An explicitly selected configuration determines that graph; a deadlock
 * override changes only the caller's terminal-state check. Omitting either
 * option preserves the specification's normal configuration and policy.
 * For every deadline, compilation and exploration are confined to a worker
 * that the loader terminates when the deadline expires. The contract is the
 * native-model adapter approved by Kyle Mathews (GitHub KyleAMathews),
 * 2026-12-23. A normal preparation has a five-second budget here; the test
 * runner's ten-second backstop is a defect signal, not a successful rejection.
 *
 * The independent model is modular arithmetic. The driver writes a small
 * specification, calls the real entry, then records the result of replaying
 * one cycle. It also directly observes graph preparation, so its decisions
 * are judged without a worker startup per mutant. Each invocation has a
 * private directory, released after the worker has settled.
 *
 * Limits: the small specifications use integers and named actions; import,
 * compiler and worker-entry histories exercise the real wiring as well.
 * Wall-clock timing itself is not compared for an on-time result.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { differs, oracleProperty, pass } from '../src/index.js'
import { prepareTlaGraph, tlaWorkerUrl } from '../src/oracle-tla-prepare.js'
import { tlaModel } from '../src/tla.js'

type History = {
  modulus: number
  stateBudget: number
  stepBudget: number
  invalid: boolean
  worker: boolean
  format?:
    `ts` | `module` | `view` | `symmetry` | `other` | `directory` | `entry`
  timeBudget?: number
  asUrl?: boolean
  configFile?: `path` | `url` | `missing`
  terminal?: boolean
  configDeadlock?: boolean
  checkDeadlock?: boolean
}

const histories: Array<History> = [
  { modulus: 1, stateBudget: 1, stepBudget: 2, invalid: false, worker: false },
  { modulus: 3, stateBudget: 3, stepBudget: 6, invalid: false, worker: false },
  { modulus: 3, stateBudget: 2, stepBudget: 6, invalid: false, worker: false },
  { modulus: 3, stateBudget: 3, stepBudget: 5, invalid: false, worker: false },
  { modulus: 3, stateBudget: 3, stepBudget: 6, invalid: true, worker: false },
  { modulus: 3, stateBudget: 3, stepBudget: 6, invalid: false, worker: true },
  { modulus: 3, stateBudget: 3, stepBudget: 6, invalid: true, worker: true },
  {
    modulus: 3,
    stateBudget: 3,
    stepBudget: 6,
    invalid: false,
    worker: false,
    format: `entry`,
  },
  {
    modulus: 3,
    stateBudget: 3,
    stepBudget: 6,
    invalid: false,
    worker: true,
    format: `ts`,
  },
  ...([`ts`, `module`, `view`, `symmetry`, `directory`] as const).map(
    (format) => ({
      modulus: 3,
      stateBudget: 3,
      stepBudget: 6,
      invalid: false,
      worker: false,
      format,
    }),
  ),
  {
    modulus: 3,
    stateBudget: 3,
    stepBudget: 6,
    invalid: false,
    worker: true,
    format: `other`,
  },
  {
    modulus: 3,
    stateBudget: Number.MAX_SAFE_INTEGER,
    stepBudget: Number.MAX_SAFE_INTEGER,
    invalid: false,
    worker: true,
    timeBudget: 2147483647,
    asUrl: true,
  },
  {
    modulus: 3,
    stateBudget: 3,
    stepBudget: 6,
    invalid: false,
    worker: true,
    configFile: `path`,
  },
  {
    modulus: 3,
    stateBudget: 3,
    stepBudget: 6,
    invalid: false,
    worker: true,
    configFile: `url`,
  },
  {
    modulus: 3,
    stateBudget: 3,
    stepBudget: 6,
    invalid: false,
    worker: true,
    configFile: `missing`,
  },
  {
    modulus: 3,
    stateBudget: 3,
    stepBudget: 6,
    invalid: false,
    worker: true,
    terminal: true,
    configDeadlock: true,
    checkDeadlock: false,
  },
  {
    modulus: 3,
    stateBudget: 3,
    stepBudget: 6,
    invalid: false,
    worker: true,
    terminal: true,
    configDeadlock: false,
    checkDeadlock: true,
  },
  {
    modulus: 3,
    stateBudget: 3,
    stepBudget: 6,
    invalid: false,
    worker: true,
    terminal: true,
    configDeadlock: true,
  },
  {
    modulus: 3,
    stateBudget: 3,
    stepBudget: 6,
    invalid: false,
    worker: true,
    terminal: true,
    configDeadlock: false,
  },
]

function expectedPreparation(history: History) {
  if (history.format === `entry`)
    return { status: `imported`, code: 0, output: `` }
  return history.invalid ||
    history.configFile === `missing` ||
    (history.terminal && (history.checkDeadlock ?? history.configDeadlock)) ||
    [`view`, `symmetry`, `other`, `directory`].includes(history.format ?? ``) ||
    history.stateBudget < history.modulus ||
    history.stepBudget < history.modulus * 2
    ? {
        status: `rejected`,
        ...(history.format === `directory` ? { ioError: true } : {}),
        ...(history.invalid ? { obligation: `Bounded` } : {}),
      }
    : {
        status: `prepared`,
        states: history.modulus,
        transitions: history.terminal
          ? history.modulus - 1
          : history.modulus * 2,
        values: Array.from(
          {
            length: history.terminal
              ? history.modulus - 1
              : history.modulus + 1,
          },
          (_, i) => (i + 1) % history.modulus,
        ),
      }
}

async function drivePreparation(
  history: History,
  observe: (checkpoint: string, value: unknown) => void,
) {
  if (history.format === `entry`) {
    const child = spawnSync(
      process.execPath,
      [
        `--input-type=module`,
        `-e`,
        `await import(${JSON.stringify(tlaWorkerUrl.href)})`,
      ],
      { encoding: `utf8`, timeout: 5000 },
    )
    observe(`preparation`, {
      status: `imported`,
      code: child.status,
      output: child.stdout,
    })
    return
  }
  const directory = mkdtempSync(join(tmpdir(), `oracle-tla-`))
  const file = join(
    directory,
    history.format === `ts`
      ? `counter.tla.ts`
      : history.format === `other`
        ? `Counter.txt`
        : `Counter.tla`,
  )
  writeFileSync(
    file,
    String.raw`---- MODULE Counter ----
EXTENDS Integers${history.format === `module` || history.format === `directory` ? `, CounterLimit` : ``}
VARIABLE count
CONSTANT Modulus
Init == count = 0
Increment == ${history.terminal ? `/\\ count < Modulus - 1 /\\ ` : ``}count' = (count + 1) % ${history.format === `module` || history.format === `directory` ? `Limit` : `Modulus`}
Reset == ${history.terminal ? `FALSE` : `count' = 0`}
Next == Increment \/ Reset
Bounded == count < ${history.invalid ? 0 : history.modulus}
CountView == count
====`,
  )
  writeFileSync(
    join(directory, `Counter.cfg`),
    `INIT Init\nNEXT Next\nCONSTANT Modulus = ${history.configFile && history.configFile !== `missing` ? 1 : history.modulus}\nINVARIANT Bounded\nCHECK_DEADLOCK ${history.configDeadlock ? `TRUE` : `FALSE`}${history.format === `view` ? `\nVIEW CountView` : history.format === `symmetry` ? `\nSYMMETRY CountView` : ``}`,
  )
  const configFile = join(directory, `selected.cfg`)
  if (history.configFile && history.configFile !== `missing`)
    writeFileSync(
      configFile,
      `INIT Init\nNEXT Next\nCONSTANT Modulus = ${history.modulus}\nINVARIANT Bounded\nCHECK_DEADLOCK FALSE`,
    )
  if (history.format === `module`)
    writeFileSync(
      join(directory, `CounterLimit.tla`),
      `---- MODULE CounterLimit ----\nLimit == ${history.modulus}\n====`,
    )
  if (history.format === `directory`)
    mkdirSync(join(directory, `CounterLimit.tla`))
  if (history.format === `ts`) {
    writeFileSync(
      join(directory, `limit.ts`),
      `export const modulus = ${history.modulus}`,
    )
    writeFileSync(
      file,
      `import { modulus } from './limit.ts'; let count = 0; export const Increment = () => { count = (count + 1) % modulus }; export const Reset = () => { count = 0 }; export const Bounded = () => count < modulus;`,
    )
  }
  try {
    const limits = {
      timeoutMs: history.timeBudget ?? 5000,
      maxStates: history.stateBudget,
      maxTransitions: history.stepBudget,
    }
    if (history.worker) {
      const model = await tlaModel({
        file: history.asUrl ? pathToFileURL(file) : file,
        ...(history.configFile
          ? {
              configFile:
                history.configFile === `url`
                  ? pathToFileURL(configFile)
                  : configFile,
            }
          : {}),
        ...(history.checkDeadlock === undefined
          ? {}
          : { checkDeadlock: history.checkDeadlock }),
        limits,
        actions: (plan: Array<string>) => plan,
        checkpoint: (_action, at) => `step ${at}`,
        project: (state) => Number(state.count),
        law: `counter`,
      })
      const plan = Array.from(
        {
          length: history.terminal ? history.modulus - 1 : history.modulus + 1,
        },
        () => `Increment`,
      )
      const expected = model.predict(plan)
      const values = expected.steps.map(
        ({ transitions }) => transitions[0]!.value,
      )
      observe(`preparation`, {
        status: `prepared`,
        ...model.statistics,
        values,
      })
    } else {
      const prepared = await prepareTlaGraph({ file, ...limits })
      const { graph } = prepared
      const byId = new Map(graph.states.map((state) => [state.id, state.value]))
      let id = graph.initial[0]
      const values: Array<number> = []
      for (
        let at = 0;
        at < (history.terminal ? history.modulus - 1 : history.modulus + 1);
        at++
      ) {
        id = graph.transitions.find(
          (step) => step.from === id && step.action === `Increment`,
        )!.to
        values.push(Number(byId.get(id)!.count))
      }
      observe(`preparation`, {
        status: `prepared`,
        ...prepared.statistics,
        values,
      })
    }
  } catch (error) {
    observe(`preparation`, {
      status: `rejected`,
      ...(history.format === `directory`
        ? { ioError: String(error).includes(`EISDIR`) }
        : {}),
      ...(history.invalid
        ? {
            obligation: String(error).includes(`Bounded`)
              ? `Bounded`
              : String(error),
          }
        : {}),
    })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

oracleProperty({
  id: `tla-model.preparation`,
  owns: [
    `src/tla.ts`,
    `src/oracle-tla-worker.js`,
    `src/oracle-tla-prepare.js#prepareTlaGraph`,
  ],
  law: {
    statement: `For every finite counter specification, selected configuration, deadlock policy and explicit budget, preparation returns its complete reachable graph when it fits, and rejects violated invariants and searches that exceed their bounds; omitted overrides preserve the specification's configuration.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: adopt the native TLA model adapter, then add configuration selection to exercise the existing InitialReadiness model with its recorded deadlock policy.`,
    limits: `Counter moduli 1 and 3; the ten-second property backstop enforces the file's feedback budget.`,
  },
  histories,
  timeout: 10_000,
  model: expectedPreparation,
  driver: drivePreparation,
  check: (_plan, trace, expected) =>
    differs(`preparation`, `TLA preparation`, trace[0]?.value, expected) ??
    pass,
  calibrations: [
    {
      name: `an incomplete search accepted`,
      law: `TLA preparation`,
      history: { enumerated: 2 },
      corrupt: () => [
        { checkpoint: `preparation`, value: { status: `prepared` } },
      ],
    },
  ],
})
