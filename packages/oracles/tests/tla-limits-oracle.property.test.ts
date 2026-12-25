/**
 * The TLA loader validates explicit budgets before starting model work, and
 * ends preparation when its deadline expires. It owns tlaModel's validation
 * and worker lifetime, judged independently of a specification's answers.
 *
 * ```ts
 * tlaModel({ limits: { ...limits, maxStates: 0 }, ...options }) // → rejects maxStates
 * tlaModel({ limits: { ...limits, timeoutMs: Infinity }, ...options }) // → rejects timeoutMs
 * tlaModel({ limits: shortDeadline, file: endlessModel, ...options }) // → rejects timeoutMs
 * ```
 *
 * For every nonpositive, fractional, nonfinite or unsafe budget, preparation
 * rejects that budget before reading the model; Node's overflowing timeout
 * delay is also invalid. A deadline delivered before completion ends
 * preparation instead of publishing a partial graph. The authority is
 * the explicit-budget contract adopted by Kyle Mathews (GitHub KyleAMathews),
 * 2026-12-23, and Node's maximum supported timer delay.
 *
 * Histories vary the budget name and invalid number. A missing model file
 * distinguishes validation from a later rejection in the checker. The
 * deadline history delivers a controlled timer before the worker completes.
 * Worker error, exit and completion histories use small real workers. Their
 * clocks advance by events, so broken handlers give wrong answers promptly.
 * The driver checks the remaining worker IDs and timer count, then releases
 * its directory. A calibration replaces rejection with success.
 *
 * Limits: representative invalid numbers and worker protocol controls; the
 * compiler's real timer is exercised by the native-model integration check.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import fc from 'fast-check'
import { vi } from 'vitest'
import { differs, oracleProperty, pass } from '../src/index.js'
import { tlaModel } from '../src/tla.js'
import { tlaWorkerUrl } from '../src/oracle-tla-prepare.js'
import type { TlaPreparationLimits } from '../src/tla.js'

type History = { budget: keyof TlaPreparationLimits; value: number }
const grammar = fc.oneof(
  fc.record({
    budget: fc.constantFrom<History[`budget`]>(
      `timeoutMs`,
      `maxStates`,
      `maxTransitions`,
    ),
    value: fc.constantFrom(
      0,
      -0,
      -1,
      0.5,
      NaN,
      Infinity,
      -Infinity,
      Number.MAX_SAFE_INTEGER + 1,
    ),
  }),
  fc.record({
    budget: fc.constant(`timeoutMs` as const),
    value: fc.constant(2147483648),
  }),
)

const mapping = {
  actions: (plan: ReadonlyArray<string>) => plan,
  checkpoint: (_action: string, at: number) => `step ${at}`,
  project: (state: Readonly<Record<string, string>>) => state.count,
  law: `counter`,
}

async function driveInvalid(
  history: History,
  observe: (checkpoint: string, value: unknown) => void,
) {
  try {
    await tlaModel({
      ...mapping,
      file: new URL(`./fixtures/tla-model/Missing.tla`, import.meta.url),
      limits: {
        timeoutMs: 5000,
        maxStates: 3,
        maxTransitions: 6,
        [history.budget]: history.value,
      },
    })
    observe(`budget`, `prepared`)
  } catch (error) {
    const message = String(error)
    observe(
      `budget`,
      message.includes(history.budget) &&
        (message.includes(`positive safe integer`) ||
          message.includes(`maximum timer delay`))
        ? history.budget
        : message,
    )
  }
}

oracleProperty({
  id: `tla-model.invalid-budgets`,
  owns: [`src/tla.ts#tlaModel`],
  law: {
    statement: `For every invalid explicit preparation budget, tlaModel rejects the named budget before reading the specification.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: native model preparation has enforced explicit budgets; Node setTimeout accepts delays up to 2147483647.`,
    limits: `Representative nonpositive, fractional, nonfinite and unsafe numbers, plus timeout overflow.`,
  },
  histories: {
    arbitrary: grammar,
    runs: 100,
    fixedSeeds: [20261223],
    states: [`zero budget`],
    constructed: [
      {
        name: `zero budget`,
        enters: [`zero budget`],
        build: (base): History => ({ ...base, value: 0 }),
      },
    ],
    fixed: [
      {
        name: `Node timer overflow`,
        history: { budget: `timeoutMs`, value: 2147483648 },
      },
    ],
  },
  timeout: 5000,
  model: (history) => history.budget,
  reached: (history) => (history.value === 0 ? [`zero budget`] : []),
  driver: driveInvalid,
  check: (_history, trace, expected) =>
    differs(`budget`, `TLA budget`, trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: `invalid budget accepted`,
      law: `TLA budget`,
      history: { constructed: `zero budget` },
      corrupt: () => [{ checkpoint: `budget`, value: `prepared` }],
    },
  ],
})

oracleProperty({
  id: `tla-model.preparation-deadline`,
  owns: [`src/tla.ts#tlaModel`],
  law: {
    statement: `For every preparation, tlaModel reports completion or worker failure, rejects a deadline exhaustion, and releases its worker and deadline timer before settling.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: enforce the preparation time budget even when evaluation never yields.`,
    limits: `Controlled parent timers and small real worker protocol controls; the runner's ten-second backstop reports a defect rather than a passing rejection.`,
  },
  histories: [`deadline`, `error`, `exit`, `prepared`] as const,
  timeout: 10_000,
  model: (status) => ({ status, workers: 0, timers: 0 }),
  driver: async (history, observe) => {
    const workerIds = () =>
      (
        process.report.getReport() as {
          workers: Array<{ header: { threadId: number } }>
        }
      ).workers.map((worker) => worker.header.threadId)
    const workersBefore = new Set(workerIds())
    const directory = mkdtempSync(join(tmpdir(), `oracle-tla-deadline-`))
    const file = join(directory, `Endless.tla`)
    const workerUrl = tlaWorkerUrl.href
    const worker = join(directory, `worker.mjs`)
    const completes = `import { parentPort } from 'node:worker_threads'; parentPort.postMessage({result:{graph:{initial:['0'],states:[{id:'0',value:{count:'0'}}],transitions:[]},statistics:{states:1,transitions:0}}})`
    writeFileSync(
      worker,
      {
        error: `throw new Error('fixture worker failed')`,
        exit: `process.exit(0)`,
        prepared: completes,
        deadline: completes,
      }[history],
    )
    tlaWorkerUrl.href = pathToFileURL(worker).href
    vi.useFakeTimers({ toFake: [`setTimeout`, `clearTimeout`] })
    const emit = Worker.prototype.emit
    // After a real worker exits, exhaust the synthetic deadline too. A missing
    // exit handler then gives the wrong answer promptly instead of hanging.
    const emissions = vi
      .spyOn(Worker.prototype, `emit`)
      .mockImplementation(function (this: Worker, event, ...args) {
        const emitted = emit.call(this, event, ...args)
        if (event === `exit` && history === `exit`)
          queueMicrotask(() => {
            if (vi.isFakeTimers()) vi.runOnlyPendingTimers()
          })
        return emitted
      })
    let status: string
    let timers = 0
    try {
      const pending = tlaModel({
        ...mapping,
        file,
        limits: {
          timeoutMs: history === `deadline` ? 1 : 5000,
          maxStates: Number.MAX_SAFE_INTEGER,
          maxTransitions: Number.MAX_SAFE_INTEGER,
        },
      })
      if (history === `deadline`) vi.runOnlyPendingTimers()
      await pending
      status = `prepared`
    } catch (error) {
      const message = String(error)
      status = message.includes(`exceeded timeoutMs`)
        ? `deadline`
        : message.includes(`fixture worker failed`)
          ? `error`
          : message.includes(`worker exited (0)`)
            ? `exit`
            : message
    } finally {
      timers = vi.getTimerCount()
      emissions.mockRestore()
      vi.useRealTimers()
      tlaWorkerUrl.href = workerUrl
      rmSync(directory, { recursive: true, force: true })
    }
    observe(`deadline`, {
      status,
      workers: workerIds().filter((id) => !workersBefore.has(id)).length,
      timers,
    })
  },
  check: (_history, trace, expected) =>
    differs(
      `deadline`,
      `TLA deadline`,
      trace[0]?.value,
      expected,
      `worker lifetime: ${JSON.stringify(trace[0]?.value)}`,
    ) ?? pass,
  calibrations: [
    {
      name: `a partial graph accepted`,
      law: `TLA deadline`,
      history: { enumerated: 0 },
      corrupt: () => [{ checkpoint: `deadline`, value: `prepared` }],
    },
  ],
})
