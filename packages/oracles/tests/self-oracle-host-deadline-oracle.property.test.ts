/**
 * A receiving run or close cannot wait forever for its worker. This oracle
 * owns the request deadline and retirement handoff in the persistent client,
 * checked immediately before and at its 240-second boundary.
 *
 * ```ts
 * request(nonresponsiveWorker, run) // → diagnostic and worker retirement after 240 seconds
 * request(nonresponsiveWorker, close) // → close diagnostic and worker retirement after 240 seconds
 * request(replyingWorker, run) // → its reply, with no later deadline retirement
 * ```
 * For every receiving run or close, no reply for 240 seconds produces a
 * diagnostic with operation and available paths, retires that worker and
 * leaves later exchanges usable. A reply before the boundary cancels its
 * deadline. Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-23:
 * fail with diagnostics and allow recovery; retain the 240-second guard.
 *
 * Real Node workers acknowledge receipt and wait for a release message. Only
 * timer registration during request() is controlled; the outer framework and
 * workers keep native clocks. Timer handles are genuine Node handles, and
 * cancellation still calls the real clearTimeout. The model predicts pending,
 * failure or reply from the authored release and the approved boundary.
 * Retirement observes a forwarded real Worker.terminate call and its native
 * completion. An absent deadline diagnostic calibrates the check. Limits:
 * one pending exchange at a time, Node and the schedule/cancel timer contract;
 * the real 240-second host probe supplies the default-timer receiving witness.
 */
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { vi } from 'vitest'
import { pass } from '../dist/esm/index.js'
import { differs, oracleProperty } from '../dist/esm/oracle-property.js'
import { request } from './oracle-property-self-oracle-runtime-client.js'
import { captureRequestClock } from './oracle-property-self-oracle-deadline-clock.js'

const reply = {
  status: 0,
  signal: null,
  stdout: `recovered receiving output`,
  stderr: ``,
  transforms: {},
}
const file = `/receiving/deadline.test.ts`
const config = `/receiving/deadline.config.mjs`
type Outcome =
  | { kind: `pending` }
  | { kind: `result`; value: unknown }
  | { kind: `failure`; context: boolean; deadline: boolean; missing: boolean }
const body = `const{parentPort}=require('node:worker_threads');let pending;parentPort.on('message',message=>{if(message.release){pending.postMessage({result:${JSON.stringify(reply)}});pending.close()}else{pending=message.port;parentPort.postMessage('accepted')}})`

oracleProperty({
  id: `self-oracle.host-deadline`,
  law: {
    statement: `For every run or close, an unanswered request fails with contextual diagnostics and retires its worker at 240 seconds, while a preceding reply cancels retirement and later exchanges remain usable.`,
    authority: `Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: fail nonresponsive global setup or teardown with diagnostics, retire the worker and allow recovery; use 240 seconds for each run or close.`,
    limits: `Real Node workers, one exchange at a time, controlled registration/cancellation of the request timer. A separate real-host probe checks the native 240-second timer; source ownership and concurrent host replacement keep their existing owners.`,
  },
  histories: {
    enumerated: [
      { close: false, released: false },
      { close: true, released: false },
      { close: false, released: true },
      { close: true, released: true },
    ],
    states: [`run`, `close`, `unanswered`, `reply before deadline`],
  },
  reached: ({ close, released }) => [
    close ? `close` : `run`,
    released ? `reply before deadline` : `unanswered`,
  ],
  label: ({ close, released }) =>
    `${close ? `close` : `run`}, ${released ? `reply` : `unanswered`}`,
  model: ({ released }) => [
    { checkpoint: `before deadline`, value: { kind: `pending` } },
    {
      checkpoint: `at deadline`,
      value: released
        ? { kind: `result`, value: reply }
        : { kind: `failure`, context: true, deadline: true, missing: true },
    },
    { checkpoint: `retired`, value: !released },
    { checkpoint: `recovery`, value: { kind: `result`, value: reply } },
  ],
  driver: async ({ close, released }, observe) => {
    const clock = captureRequestClock()
    const { capture, advance } = clock
    const worker = new Worker(body, { eval: true })
    const posting = vi.spyOn(worker, `postMessage`)
    const terminate = worker.terminate.bind(worker)
    let retirement: Promise<number> | undefined
    const retiring = vi.spyOn(worker, `terminate`).mockImplementation(() => {
      retirement = terminate()
      return retirement
    })
    const pending: Array<Promise<unknown>> = []
    let replacement: Worker | undefined
    const input = {
      files: [file],
      args: [`--config`, config],
      close,
    }
    const projected = (error: unknown): Outcome => {
      const text = String(error)
      return {
        kind: `failure`,
        context: [
          close ? `close persistent runner` : `run receiving tests`,
          file,
          config,
        ].every((part) => text.includes(part)),
        deadline: /240(?:000| seconds)/.test(text),
        missing: /(?:source|stack).*unavailable/i.test(text),
      }
    }
    try {
      let outcome: Outcome = { kind: `pending` }
      const accepted = once(worker, `message`)
      const first = Promise.resolve(capture(() => request(worker, input))).then(
        (value) => {
          outcome = { kind: `result`, value }
        },
        (error: unknown) => {
          outcome = projected(error)
        },
      )
      pending.push(first)
      if (posting.mock.calls.length === 0) {
        await advance(240_000)
        observe(`missing delivery`, outcome)
        return
      }
      const firstReceipt = await Promise.race([
        accepted.then(() => true),
        first.then(() => false),
      ])
      if (!firstReceipt) {
        observe(`early settlement`, outcome)
        return
      }
      await advance(239_999)
      observe(`before deadline`, outcome)
      if (released) {
        worker.postMessage({ release: true })
        await first
      }
      await advance(1)
      observe(`at deadline`, outcome)
      const retired = retirement
      if (retired) await retired
      observe(`retired`, retired !== undefined && worker.threadId === -1)
      if (!released || retired) {
        await terminate()
        await first
        replacement = new Worker(body, { eval: true })
      }
      const recovering = replacement ?? worker
      const receipt = once(recovering, `message`)
      let recovery: Outcome = { kind: `pending` }
      const next = Promise.resolve(
        capture(() => request(recovering, input)),
      ).then(
        (value) => {
          recovery = { kind: `result`, value }
        },
        (error: unknown) => {
          recovery = projected(error)
        },
      )
      pending.push(next)
      await receipt
      recovering.postMessage({ release: true })
      await next
      observe(`recovery`, recovery)
    } catch (error) {
      observe(`driver failure`, String(error))
    } finally {
      await terminate()
      await replacement?.terminate()
      await Promise.allSettled(pending)
      retiring.mockRestore()
      posting.mockRestore()
      clock.restore()
    }
  },
  check: (_history, trace, expected) =>
    differs(`deadline`, `host deadline`, trace, expected) ?? pass,
  calibrations: [
    {
      name: `reject an absent boundary diagnostic`,
      history: { enumerated: 2 },
      law: `host deadline`,
      corrupt: (trace) =>
        trace.map((entry) =>
          entry.checkpoint === `at deadline`
            ? { ...entry, value: { kind: `pending` } }
            : entry,
        ),
    },
  ],
  owns: [
    `tests/oracle-property-self-oracle-runtime-client.ts#request`,
    `tests/oracle-property-self-oracle-runtime-client.ts#HOST_DEADLINE_MS`,
  ],
})
