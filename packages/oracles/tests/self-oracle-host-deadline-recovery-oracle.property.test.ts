/**
 * A blocked real Vitest fixture cannot prevent later receiving work. This
 * oracle owns deadline retirement and cached-host recovery in the client,
 * checked on failure diagnostics and the next real receiving registration.
 *
 * ```ts
 * runPersistentProcess(withBlockedSetup) // → contextual deadline failure, then a clean request succeeds
 * runPersistentProcess(withBlockedTeardown) // → contextual deadline failure, then a clean request succeeds
 * stopPersistentRunner() // → contextual deadline failure when server close is blocked
 * ```
 * For every unanswered receiving run or close, 240 seconds produces a
 * diagnostic, retires the old host and permits a subsequent request to run.
 * Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: bounded failure
 * with diagnostics, worker retirement and recovery; retain 240 seconds.
 * Closing diagnostics retain all known candidate configuration and test paths.
 *
 * Real setup, teardown and Vite close hooks acknowledge entry over a socket.
 * Only the client request timer is controlled. The next clean receiving call
 * starts immediately after expiry, before waiting for old-worker cleanup.
 * The model predicts warm and recovered registrations from the authored files.
 * A driver-only release makes broken guards cleanable; that distinct cleanup
 * outcome cannot satisfy the expected deadline diagnostic. A missing recovery
 * calibrates the law. Limits: Node, installed Vitest, sequential requests and
 * two warm configurations; native-timer duration has a separate receiving probe.
 */
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizePath } from 'vite'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import { captureRequestClock } from './oracle-property-self-oracle-deadline-clock.js'
import {
  runPersistentProcess,
  stopPersistentRunner,
} from './oracle-property-self-oracle-runtime-client.js'
import type { Socket } from 'node:net'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`
type Seen = {
  status: number | null
  tests: Array<{ name: string; state: string }>
  errors: number
}
const report = (status: number | null, file: string): Seen => {
  const value = JSON.parse(readFileSync(file, `utf8`)) as {
    unhandled: Array<unknown>
    files: Array<{
      errors: Array<unknown>
      tests: Array<{ name: string; state: string; errors: Array<unknown> }>
    }>
  }
  return {
    status,
    tests: value.files.flatMap((entry) =>
      entry.tests.map(({ name, state }) => ({ name, state })),
    ),
    errors:
      value.unhandled.length +
      value.files.reduce(
        (sum, entry) =>
          sum +
          entry.errors.length +
          entry.tests.reduce((count, test) => count + test.errors.length, 0),
        0,
      ),
  }
}
const clean = (name: string): Seen => ({
  status: 0,
  tests: [{ name, state: `passed` }],
  errors: 0,
})
oracleProperty({
  id: `self-oracle.host-deadline-recovery`,
  law: {
    statement: `For every nonresponsive real receiving setup, teardown or close, the 240-second guard preserves contextual failure evidence, retires the old host and lets subsequent receiving work complete.`,
    authority: `Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: fail with diagnostics, retire the worker and allow recovery; retain 240 seconds for every run or close. The earlier diagnostic promise includes relevant configuration and test paths.`,
    limits: `Installed Vitest on Node, sequential requests, two warm configurations and controlled client deadline registration; real Vitest clocks remain native. A separate real-time probe supplies the native timer witness.`,
  },
  histories: {
    enumerated: [`setup`, `teardown`, `close`],
    states: [`setup`, `teardown`, `close`],
  },
  reached: (phase) => [phase],
  label: (phase) => `blocked real ${phase}`,
  model: () => [
    { checkpoint: `warm`, value: clean(`warm alpha`) },
    { checkpoint: `warm`, value: clean(`warm beta`) },
    { checkpoint: `before deadline`, value: true },
    {
      checkpoint: `deadline`,
      value: { failed: true, context: true, deadline: true, missing: true },
    },
    { checkpoint: `recovery`, value: clean(`recovered`) },
  ],
  driver: async (phase, observe) => {
    const directory = mkdtempSync(join(root, `tests`, `self-oracle-deadline-`))
    const files = [`alpha`, `beta`, `recovered`].map((name) =>
      join(directory, `${name}.test.ts`),
    )
    const betaConfig = join(directory, `beta.config.mjs`)
    const blockedConfig = join(directory, `blocked.config.mjs`)
    const hook = join(directory, `block.mjs`)
    const output = join(directory, `report.json`)
    const recoveredOutput = join(directory, `recovered.json`)
    const server = createServer()
    let socket: Socket | undefined
    const sockets: Array<Socket> = []
    const pending: Array<Promise<unknown>> = []
    const clock = captureRequestClock()
    let ready: (value: Socket) => void
    const entered = new Promise<Socket>((resolve) => {
      ready = resolve
    })
    server.on(`connection`, (connection) => {
      sockets.push(connection)
      // Forced retirement may close the control channel during cleanup.
      connection.on(`error`, () => {})
      connection.once(`data`, () => ready(connection))
    })
    const run = (file: string, config?: string, path = output) =>
      runPersistentProcess({
        files: [file],
        env: { ...process.env, SELF_ORACLE_REPORT: path },
        report: path,
        shellTail: config ? `--config ${quote(config)}` : ``,
        oneProcess: false,
        context: null,
      })
    try {
      server.listen(0, `127.0.0.1`)
      await once(server, `listening`)
      const port = (server.address() as { port: number }).port
      writeFileSync(
        hook,
        `import{connect}from'node:net';export default()=>new Promise((_,reject)=>{const socket=connect(${port},'127.0.0.1',()=>socket.write('entered'));socket.on('error',reject);socket.once('data',()=>{reject(new Error('driver cleanup released the fixture'));setImmediate(()=>process.exit(0))})})`,
      )
      writeFileSync(
        betaConfig,
        phase === `close`
          ? `import block from ${JSON.stringify(hook)};export default{test:{dir:${JSON.stringify(directory)}},plugins:[{name:'blocked-close',apply:'serve',closeBundle:block}]}`
          : `export default{test:{dir:${JSON.stringify(directory)}}}`,
      )
      writeFileSync(
        blockedConfig,
        `export default{test:{dir:${JSON.stringify(directory)},globalSetup:[${JSON.stringify(join(directory, `setup.mjs`))}]}}`,
      )
      writeFileSync(
        join(directory, `setup.mjs`),
        `import block from './block.mjs';export default ${phase === `setup` ? `block` : `()=>block`}`,
      )
      for (const [index, file] of files.entries())
        writeFileSync(
          file,
          `import{test}from'vitest';test(${JSON.stringify(index < 2 ? `warm ${index === 0 ? `alpha` : `beta`}` : `recovered`)},()=>{})`,
        )
      observe(`warm`, report((await run(files[0]!)).status, output))
      observe(`warm`, report((await run(files[1]!, betaConfig)).status, output))
      const requiredFiles = phase === `close` ? files.slice(0, 2) : [files[1]!]
      const requiredConfigs =
        phase === `close`
          ? [join(root, `vite.config.ts`), betaConfig]
          : [blockedConfig]
      let settled = false
      let failure: unknown
      let failed = false
      const action = clock
        .capture(() =>
          phase === `close`
            ? stopPersistentRunner()
            : run(files[1]!, blockedConfig),
        )
        .then(
          () => {
            settled = true
          },
          (error: unknown) => {
            settled = true
            failed = true
            failure = error
          },
        )
      pending.push(action)
      const arrival = await Promise.race([
        entered,
        action.then(() => undefined),
      ])
      if (!arrival) {
        observe(`early settlement`, String(failure))
        return
      }
      socket = arrival
      await clock.advance(239_999)
      observe(`before deadline`, !settled)
      const expiry = clock.advance(1)
      // Start recovery before yielding to old-worker exit delivery. Clearing
      // only after that exit would leave a race with this caller.
      const recovery = run(files[2]!, undefined, recoveredOutput).then(
        (result) => ({ result }),
        (error: unknown) => ({ error: String(error) }),
      )
      pending.push(recovery)
      await expiry
      // A missing guard still reaches cleanup. Its distinct fixture-release
      // error (or successful close) cannot masquerade as deadline evidence.
      if (!socket.destroyed) socket.end(`release`)
      await action
      const text = String(failure)
      const containsPath = (path: string) =>
        text.includes(path) || text.includes(normalizePath(path))
      observe(`deadline`, {
        failed,
        context:
          text.includes(
            phase === `close`
              ? `close persistent runner`
              : `run receiving tests`,
          ) &&
          requiredFiles.every(containsPath) &&
          requiredConfigs.every(containsPath),
        deadline: /240(?:000| seconds)/.test(text),
        missing: /(?:source|stack).*unavailable/i.test(text),
      })
      const recovered = await recovery
      if (`result` in recovered)
        observe(`recovery`, report(recovered.result.status, recoveredOutput))
      else
        observe(
          `recovery failure`,
          recovered.error
            .replaceAll(directory, `<case>`)
            .replaceAll(normalizePath(directory), `<case>`),
        )
    } catch (error) {
      observe(
        `driver failure`,
        String(error)
          .replaceAll(directory, `<case>`)
          .replaceAll(normalizePath(directory), `<case>`),
      )
    } finally {
      if (socket && !socket.destroyed) socket.end(`release`)
      await Promise.allSettled(pending)
      try {
        await stopPersistentRunner()
      } catch (error) {
        observe(`cleanup error`, String(error))
      }
      for (const connection of sockets) connection.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      clock.restore()
      rmSync(directory, { recursive: true, force: true })
    }
  },
  check: (_history, trace, expected) =>
    JSON.stringify(trace) === JSON.stringify(expected)
      ? pass
      : violation(
          `recovery`,
          `a blocked host lost its deadline diagnostic or replacement`,
          `host deadline recovery`,
          { actual: trace, expected },
        ),
  calibrations: [
    {
      name: `reject a missing recovered registration`,
      history: { enumerated: 0 },
      law: `host deadline recovery`,
      corrupt: (trace) =>
        trace.filter((entry) => entry.checkpoint !== `recovery`),
    },
  ],
  owns: [
    `tests/oracle-property-self-oracle-runtime-client.ts`,
    `tests/oracle-property-self-oracle-host-failure.mjs#hostFailureContext`,
  ],
  timeout: 30_000,
})
