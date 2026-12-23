/**
 * A previous host can fail while closing after its replacement is already
 * active. This oracle owns the replacement's source isolation and compilation
 * budget across that old failure, checked on actual receiving results.
 *
 * ```ts
 * stopPersistentRunner() // → closing the old host
 * runPersistentProcess(currentRequest) // → the new host reads version 0, one transform
 * runPersistentProcess(changedRequest) // → the new host reads version 1, two transforms, even if old close failed
 * ```
 * The old global teardown announces that it is closing over a real loopback
 * socket. The replacement runs before that teardown is released to throw or
 * exit. A failure belonging to the old host cannot discard the current host.
 *
 * For every receiving version sequence below, the active replacement retains
 * its receiving results and once-per-source-version compilation budget when a
 * previous host fails while closing. Decisions by Kyle Mathews (GitHub
 * KyleAMathews), 2026-12-22: persistent real Vitest preserves source isolation
 * and compiles unchanged source once per real session.
 *
 * The model counts source transitions from authored versions. The driver uses
 * real Node workers, real Vitest teardown and socket receipts, with no timing
 * delay or patched native metadata. It records each receiving name/state and
 * transform count, and whether old close rejected. An extra transform calibrates
 * the check. Limits: two receiving versions and old teardown error/exit, Node
 * and installed Vitest; closing-error diagnostics are covered by other owners.
 */
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizePath } from 'vite'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import {
  runPersistentProcess,
  stopPersistentRunner,
} from './oracle-property-self-oracle-runtime-client.js'
import type { Socket } from 'node:net'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
type Result = {
  status: number | null
  tests: Array<{ name: string; state: string }>
  errors: number
  transforms: number | undefined
}
oracleProperty({
  id: `self-oracle.closing-host-isolation`,
  law: {
    statement: `For every authored version sequence, an already active replacement preserves receiving results and its once-per-source-version compilation budget when the previous host fails while closing.`,
    authority: `Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent real Vitest preserves source isolation and compiles unchanged source once per real session.`,
    limits: `Two receiving versions after a warm old host; old global teardown throws or exits with code 7; installed Vitest, Node and loopback socket receipts. Original error diagnostics are judged by other owners.`,
  },
  histories: ([`error`, `exit`] as const).map((fault) => ({
    fault,
    versions: [0, 1],
  })),
  label: ({ fault }) => `previous close ${fault}`,
  model: ({ versions }) => {
    const result = (version: number, transforms: number): Result => ({
      status: 0,
      tests: [{ name: `version ${version}`, state: `passed` }],
      errors: 0,
      transforms,
    })
    return [
      { checkpoint: `old warm`, value: result(versions[0]!, 1) },
      ...versions.flatMap((version, at) => [
        ...(at === 1
          ? [{ checkpoint: `old closed`, value: { failed: true } }]
          : []),
        {
          checkpoint: `current`,
          value: result(
            version,
            1 +
              versions
                .slice(1, at + 1)
                .filter((value, index) => value !== versions[index]).length,
          ),
        },
      ]),
    ]
  },
  driver: async ({ fault, versions }, observe) => {
    const directory = mkdtempSync(join(root, `tests`, `self-oracle-closing-`))
    const file = join(directory, `receiving.test.ts`)
    const config = join(directory, `old.config.mjs`)
    const setup = join(directory, `setup.mjs`)
    const report = join(directory, `report.json`)
    let accepted: (socket: Socket) => void
    const connected = new Promise<Socket>((resolve) => {
      accepted = resolve
    })
    const server = createServer((socket) => {
      socket.once(`error`, (error) => observe(`socket error`, String(error)))
      socket.once(`data`, () => accepted(socket))
    })
    let socket: Socket | undefined
    let closing: Promise<{ failed: boolean }> | undefined
    try {
      const listening = once(server, `listening`)
      server.listen(0, `127.0.0.1`)
      await listening
      const port = (server.address() as { port: number }).port
      writeFileSync(
        setup,
        `import{connect}from'node:net';import{once}from'node:events';export default()=>async()=>{const socket=connect({host:'127.0.0.1',port:${port}});await once(socket,'connect');const release=once(socket,'data');socket.write('closing');await release;socket.destroy();${fault === `exit` ? `process.exit(7)` : `process.nextTick(()=>{throw new Error('closing old host')});await new Promise(()=>{})`}}`,
      )
      writeFileSync(
        config,
        `import teardown from ${JSON.stringify(setup)};export default {plugins:[{name:'closing-host-witness',apply:'serve',closeBundle:teardown()}]}`,
      )
      const request = {
        files: [file],
        env: { ...process.env, SELF_ORACLE_REPORT: report },
        report,
        oneProcess: false,
        context: null,
      }
      const version = (value: number) =>
        writeFileSync(
          file,
          `import{test}from'vitest';test('version ${value}',()=>{})`,
        )
      const receiving = (result: {
        status: number | null
        transforms: Record<string, number>
      }): Result => {
        const value = JSON.parse(readFileSync(report, `utf8`)) as {
          files: Array<{
            errors: Array<unknown>
            tests: Array<{
              name: string
              state: string
              errors: Array<unknown>
            }>
          }>
          unhandled: Array<unknown>
        }
        return {
          status: result.status,
          tests: value.files.flatMap((module) =>
            module.tests.map(({ name, state }) => ({ name, state })),
          ),
          errors:
            value.unhandled.length +
            value.files.reduce(
              (sum, module) =>
                sum +
                module.errors.length +
                module.tests.reduce((n, test) => n + test.errors.length, 0),
              0,
            ),
          transforms: result.transforms[normalizePath(file)],
        }
      }
      version(versions[0]!)
      observe(
        `old warm`,
        receiving(
          await runPersistentProcess({
            ...request,
            shellTail: `--config '${config}'`,
          }),
        ),
      )
      closing = stopPersistentRunner().then(
        () => ({ failed: false }),
        () => ({ failed: true }),
      )
      const arrival = await Promise.race([
        connected.then((value) => ({ socket: value })),
        closing.then((value) => ({ closed: value })),
      ])
      if (!(`socket` in arrival)) {
        observe(`premature close`, arrival.closed)
        return
      }
      socket = arrival.socket
      for (const [at, value] of versions.entries()) {
        if (at === 1) {
          socket.write(`release`)
          observe(`old closed`, await closing)
        }
        version(value)
        observe(`current`, receiving(await runPersistentProcess(request)))
      }
    } catch (error) {
      observe(`driver error`, String(error))
    } finally {
      // Releasing the old teardown before awaiting it also cleans up when an
      // earlier receiving operation fails. Every owned host/socket is awaited.
      if (socket && !socket.destroyed) socket.end(`release`)
      await closing
      socket?.destroy()
      try {
        await stopPersistentRunner()
      } catch (error) {
        observe(`cleanup error`, String(error))
      }
      await new Promise<void>((resolve) => server.close(() => resolve()))
      rmSync(directory, { recursive: true, force: true })
    }
  },
  check: (_history, trace, expected) =>
    JSON.stringify(trace) === JSON.stringify(expected)
      ? pass
      : violation(
          `current`,
          `old closing host changed the current receiving source or compilation budget`,
          `closing isolation`,
          { actual: trace, expected },
        ),
  calibrations: [
    {
      name: `reject an extra current-source transform`,
      history: { enumerated: 0 },
      law: `closing isolation`,
      corrupt: (trace) => {
        const altered = structuredClone([...trace])
        const last = altered[altered.length - 1]!
        ;(last.value as Result).transforms! += 1
        return altered
      },
    },
  ],
  owns: [
    `tests/oracle-property-self-oracle-runtime-client.ts`,
    `tests/oracle-property-self-oracle-runtime-worker.mjs`,
    `tests/oracle-property-self-oracle-runtime.mjs`,
  ],
  timeout: 30_000,
})
