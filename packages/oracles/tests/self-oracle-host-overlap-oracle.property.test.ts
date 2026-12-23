/**
 * Overlapping receiving requests retain their own reports, output and failure
 * states. This oracle owns the persistent worker's request handoff, checked
 * after both callers have received their replies.
 *
 * ```ts
 * Promise.all([runPersistentProcess(first), runPersistentProcess(second)]) // → each request's own report
 * ```
 * For every overlapping request pair, each caller receives only its own
 * registered test, console and status, including after a failing first test.
 * Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent real
 * Vitest preserves registration, errors and output. Scheduling is free.
 *
 * The second configuration is warmed before the pair. A real first receiving
 * test writes direct output, then waits on a socket. Configuration acknowledges
 * arrival of the second worker request over another socket before the driver
 * releases the first test. Thus overlap is causal rather than a timed guess.
 * The model predicts each report from the authored names, messages and failure.
 * A missing report calibrates the law. Limits: two requests, one host scope,
 * installed Vitest and Node; isolated passing-first and shared failing-first
 * histories. Different owning scopes have separate lifecycle owners.
 */
import { once } from 'node:events'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import {
  runPersistentProcess,
  stopPersistentRunner,
} from './oracle-property-self-oracle-runtime-client.js'
import type { Socket } from 'node:net'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const beforeReply = <T>(handshake: Promise<T>, request: Promise<unknown>) =>
  Promise.race([
    handshake,
    request.then(() => {
      throw new Error(`receiving request completed before its handshake`)
    }),
  ])
type Seen = {
  status: number | null
  errors: number
  direct: Array<string>
  tests: Array<{
    name: string
    state: string
    console: string
    errors: Array<string>
  }>
}
oracleProperty({
  id: `self-oracle.host-overlap`,
  law: {
    statement: `For every overlapping receiving request pair, each caller retains its own test registration, console, errors and status, including after a failing first test.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent real Vitest preserves registration, errors and output.`,
    limits: `Two requests in one host scope, installed Vitest and Node; isolated passing-first and shared failing-first histories. Scheduling is free.`,
  },
  histories: [
    { oneProcess: false, failFirst: false },
    { oneProcess: true, failFirst: true },
  ],
  label: ({ oneProcess, failFirst }) =>
    `shared ${oneProcess}, first fails ${failFirst}`,
  model: ({ failFirst }): Array<Seen> =>
    [false, true].map((second) => ({
      status: !second && failFirst ? 1 : 0,
      errors: 0,
      direct: second
        ? [`HOST_DIRECT_second`]
        : [`HOST_DIRECT_first_start`, `HOST_DIRECT_first_end`],
      tests: [
        {
          name: second ? `second` : `first`,
          state: !second && failFirst ? `failed` : `passed`,
          console: `${second ? `second` : `first`} output\n`,
          errors: !second && failFirst ? [`first failure`] : [],
        },
      ],
    })),
  driver: async (history, observe) => {
    const directory = mkdtempSync(join(root, `tests`, `self-oracle-overlap-`))
    const gate = createServer()
    const receipt = createServer()
    let firstSocket: Socket | undefined
    let receiptSocket: Socket | undefined
    let released = false
    const requests: Array<Promise<unknown>> = []
    try {
      gate.listen(0, `127.0.0.1`)
      receipt.listen(0, `127.0.0.1`)
      await Promise.all([once(gate, `listening`), once(receipt, `listening`)])
      const gatePort = (gate.address() as { port: number }).port
      const receiptPort = (receipt.address() as { port: number }).port
      const setup = join(directory, `setup.mjs`)
      const config = join(directory, `config.mjs`)
      const files = [
        join(directory, `first.test.ts`),
        join(directory, `second.test.ts`),
      ]
      const reports = [
        join(directory, `first.json`),
        join(directory, `second.json`),
      ]
      // Closing diagnostics also carry file paths; only a receiving run owes
      // this arrival receipt, while the receipt server is still listening.
      writeFileSync(
        setup,
        `import {parentPort} from 'node:worker_threads';import {connect} from 'node:net';export default()=>{parentPort.on('message',message=>{if(!message.close&&message.files?.some(file=>file.endsWith('second.test.ts'))){const socket=connect(${receiptPort},'127.0.0.1',()=>socket.end('received'))}})}`,
      )
      writeFileSync(
        config,
        `import install from ${JSON.stringify(setup)};install();export default {test:{}}`,
      )
      writeFileSync(
        files[0]!,
        `import {test} from 'vitest';import {connect} from 'node:net';test('first',async()=>{await new Promise(resolve=>process.stdout.write('HOST_DIRECT_first_start\\n',resolve));const socket=connect(${gatePort},'127.0.0.1');await new Promise(resolve=>socket.once('data',resolve));socket.destroy();process.stdout.write('HOST_DIRECT_first_end\\n');console.log('first output');${history.failFirst ? `throw new Error('first failure')` : ``}})`,
      )
      writeFileSync(
        files[1]!,
        `import {test} from 'vitest';test('second',()=>{process.stdout.write('HOST_DIRECT_second\\n');console.log('second output')})`,
      )
      const run = (index: number) =>
        runPersistentProcess({
          files: [files[index]!],
          env: { ...process.env, SELF_ORACLE_REPORT: reports[index] },
          report: reports[index]!,
          shellTail: `--config '${config.replace(/'/g, `'\\''`)}'`,
          oneProcess: history.oneProcess,
          context: null,
        })
      // A custom config includes the report path in its identity. Warm the
      // second session so an unqueued handler reaches the shared output sink
      // before acknowledging arrival, instead of awaiting server creation.
      await run(1)
      const ready = once(gate, `connection`)
      const first = run(0)
      requests.push(first)
      ;[firstSocket] = (await beforeReply(ready, first)) as [Socket]
      const arrived = once(receipt, `connection`)
      const second = run(1)
      requests.push(second)
      ;[receiptSocket] = (await beforeReply(arrived, second)) as [Socket]
      firstSocket.end(`release`)
      released = true
      const results = await Promise.all([first, second])
      for (const [index, result] of results.entries()) {
        if (!existsSync(reports[index]!)) {
          observe(`report`, null)
          continue
        }
        const report = JSON.parse(readFileSync(reports[index]!, `utf8`)) as {
          files: Array<{
            errors: Array<unknown>
            tests: Array<{
              name: string
              state: string
              console: string
              errors: Array<{ message: string }>
            }>
          }>
          unhandled: Array<unknown>
        }
        observe(`report`, {
          status: result.status,
          errors:
            report.unhandled.length +
            report.files.reduce((count, file) => count + file.errors.length, 0),
          direct: result.stdout.match(/HOST_DIRECT_[a-z_]+/g) ?? [],
          tests: report.files.flatMap((file) =>
            file.tests.map(({ name, state, console, errors }) => ({
              name,
              state,
              console,
              errors: errors.map((error) => error.message),
            })),
          ),
        })
      }
    } catch (error) {
      observe(`error`, String(error).replaceAll(directory, `<request>`))
    } finally {
      if (!released) firstSocket?.end(`release`)
      await Promise.allSettled(requests)
      firstSocket?.destroy()
      receiptSocket?.destroy()
      gate.close()
      receipt.close()
      try {
        await stopPersistentRunner()
      } catch (error) {
        observe(`cleanup error`, String(error))
      }
      rmSync(directory, { recursive: true, force: true })
    }
  },
  check: (_history, trace, expected) =>
    trace.length === expected.length &&
    trace.every(
      (entry, index) =>
        entry.checkpoint === `report` &&
        JSON.stringify(entry.value) === JSON.stringify(expected[index]),
    )
      ? pass
      : violation(
          `reports`,
          `overlapping requests lost their own receiving results`,
          `request isolation`,
          { actual: trace, expected },
        ),
  calibrations: [
    {
      name: `reject a missing first report`,
      history: { enumerated: 0 },
      law: `request isolation`,
      corrupt: (trace) =>
        trace.map((entry, index) =>
          index === 0 ? { ...entry, value: null } : entry,
        ),
    },
  ],
  owns: [
    `tests/oracle-property-self-oracle-runtime-client.ts`,
    `tests/oracle-property-self-oracle-runtime-worker.mjs`,
    `tests/oracle-property-self-oracle-runtime.mjs`,
  ],
  timeout: 30_000,
})
