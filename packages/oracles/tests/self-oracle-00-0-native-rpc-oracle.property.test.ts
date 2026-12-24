/**
 * The host's RPC boundary preserves replies and reports native worker failures
 * with their request context. This oracle owns request itself; real Vitest
 * receiving oracles keep the registration and runner handoff in the evidence.
 *
 * ```ts
 * request(worker, receivingRequest) // → the worker's result or reported error
 * request(throwingWorker, receivingRequest) // → original error, cause, operation and paths
 * request(exitingWorker, receivingRequest) // → original exit code, operation and paths
 * ```
 * For every authored exchange, the result or reported error reaches its caller;
 * a native clone, throw or exit failure retains the available original evidence
 * and request paths, and ordinary repeated exchanges add no Node warning.
 * Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: preserve real-host
 * results, errors and warnings; 2026-12-23: every host failure directly includes
 * operation, relevant paths and original thrown evidence, retaining available
 * stack/cause and stating missing source explicitly.
 *
 * The worker performs the authored action over real Node MessagePorts. The
 * model reads that action and its payload; it does not emulate the transport.
 * The driver records settled replies or evidence predicates, never incidental
 * stack frames. Repeated reported errors can expose retained failure listeners
 * as actual Node warnings, without inspecting private listener counts. All
 * workers are terminated in cleanup. A missing reply calibrates the check.
 * Limits: finite native-worker exchanges, Node and ordinary exit codes 7/9;
 * native exit 86 remains a separate process boundary. Real Vitest loading,
 * active-host replacement, empty result handling and formatting have other
 * receiving owners. No ordering of independent callbacks is promised.
 */
import { Worker } from 'node:worker_threads'
import { pass } from '../dist/esm/index.js'
import { differs, oracleProperty } from '../dist/esm/oracle-property.js'
import { request } from './oracle-property-self-oracle-runtime-client.js'

type History = {
  fault: `result` | `reported` | `clone` | `throw` | `null` | `exit`
  repeats: number
  code?: number
}
const result = {
  status: 3,
  signal: null,
  stdout: `receiving output`,
  stderr: `receiving error output`,
  transforms: { 'receiving.test.ts': 2 },
}
const reported = { name: `ReceivingFailure`, message: `reported evidence` }
const config = `receiving.config.mjs`
const file = `receiving.test.ts`
const workerBody = (history: History) => {
  const action =
    history.fault === `throw`
      ? `throw new Error('native worker fault',{cause:new Error('native cause')})`
      : history.fault === `null`
        ? `throw null`
        : history.fault === `exit`
          ? `process.exit(${history.code})`
          : `port.postMessage(${JSON.stringify(history.fault === `reported` ? { error: reported } : { result })})`
  return `const {parentPort}=require('node:worker_threads');parentPort.on('message',({port})=>{try{${action}}finally{port.close()}})`
}
const model = (history: History) => ({
  entries: Array.from({ length: history.repeats }, () =>
    history.fault === `result`
      ? { checkpoint: `result`, value: result }
      : history.fault === `reported`
        ? { checkpoint: `reported`, value: reported }
        : {
            checkpoint: `failure`,
            value: {
              context: true,
              original: true,
              source: true,
              name: history.fault === `clone` ? `DataCloneError` : `Error`,
            },
          },
  ),
  warnings: [],
})

oracleProperty({
  id: `self-oracle.native-host-rpc`,
  law: {
    statement: `For every authored native-worker exchange, replies retain their data and reported errors, native failures include request context and available original evidence, and repeated ordinary exchanges preserve native warning fidelity.`,
    authority: `Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent real Vitest preserves results, errors and warnings; 2026-12-23: every host failure directly includes operation, relevant paths, original thrown value and available stack/cause, with missing source stated explicitly.`,
    limits: `Finite real Node Worker/MessagePort exchanges and ordinary exits 7/9; exit 86 needs a separate process. Vitest loading, active-host replacement, empty receiving replies and formatter details retain their receiving owners. No private resource-count or callback-order invariant.`,
  },
  histories: [
    ...([`result`, `reported`, `clone`, `throw`, `null`] as const).map(
      (fault) => ({ fault, repeats: 1 }),
    ),
    { fault: `exit`, repeats: 1, code: 7 },
    { fault: `exit`, repeats: 1, code: 9 },
    { fault: `reported`, repeats: 12 },
  ] satisfies Array<History>,
  label: (history) => JSON.stringify(history),
  model,
  driver: async (history, observe) => {
    const warnings: Array<{ name: string; message: string }> = []
    const warning = (error: Error) =>
      warnings.push({ name: error.name, message: error.message })
    process.on(`warning`, warning)
    const worker = new Worker(workerBody(history), { eval: true })
    try {
      for (let at = 0; at < history.repeats; at++) {
        try {
          const value = await request(worker, {
            files: [file],
            args: [`--config`, config],
            ...(history.fault === `clone`
              ? { uncloneable: function uncloneableRpcInput() {} }
              : {}),
          })
          observe(`result`, value)
        } catch (error) {
          const failure = error as Error | undefined
          const text = String(error)
          if (history.fault === `reported`)
            observe(`reported`, {
              name: failure?.name,
              message: failure?.message,
            })
          else
            observe(`failure`, {
              name: failure?.name,
              context: [`run receiving tests`, config, file].every((value) =>
                text.includes(value),
              ),
              original:
                history.fault === `clone`
                  ? text.includes(`uncloneableRpcInput`)
                  : history.fault === `throw`
                    ? text.includes(`native worker fault`) &&
                      text.includes(`native cause`)
                    : history.fault === `null`
                      ? text.includes(`Original thrown value:\nnull`)
                      : text.includes(`code ${history.code}`),
              source:
                history.fault === `null` || history.fault === `exit`
                  ? text.includes(
                      `Original stack and source location: unavailable`,
                    )
                  : history.fault === `throw`
                    ? text.includes(`[worker eval]:`)
                    : text.includes(
                        `oracle-property-self-oracle-runtime-client.ts:`,
                      ),
            })
        }
      }
    } finally {
      await worker.terminate()
      await new Promise<void>((resolve) => setImmediate(resolve))
      process.off(`warning`, warning)
      observe(`warnings`, warnings)
    }
  },
  check: (_history, trace, expected) =>
    differs(`exchange`, `native RPC fidelity`, trace, [
      ...expected.entries,
      { checkpoint: `warnings`, value: expected.warnings },
    ]) ?? pass,
  calibrations: [
    {
      name: `reject a missing native reply`,
      history: { enumerated: 0 },
      law: `native RPC fidelity`,
      corrupt: (trace) =>
        trace.filter(({ checkpoint }) => checkpoint !== `result`),
    },
  ],
  owns: [`tests/oracle-property-self-oracle-runtime-client.ts#request`],
})
