/**
 * Each late bound-probe call reports one native Promise rejection outside
 * production's stack, including a queue fake installed before import. This
 * oracle owns oracle-property.ts's late-report adapter through its public API.
 *
 * ```ts
 * oracleProperty(boundProbeHistory) // → each late bound call reports one Unhandled Rejection
 * oracleProperty(unboundProbeHistory) // → late unbound calls remain silent
 * ```
 * For every authored late-call sequence, callers continue without catching an
 * error, and only bound calls produce reports, one per call. Decisions by Kyle
 * Mathews (GitHub KyleAMathews), 2026-12-18 and 2026-12-22: record bound probes
 * only; report late bound calls through native Promise jobs outside production.
 *
 * One filtered fixed history schedules actual setImmediate continuations. A
 * completion receipt plus one following event-loop turn waits for rejection
 * delivery without a wall-clock delay. The inputs choose bound/unbound scope,
 * import-time queue faking and call count. The driver reads the real Vitest
 * report and caller receipts. Wrong rejection counts calibrate the check.
 * Limits: one selected fixed history and up to three late calls, real Vitest
 * Node environment; the complete framework retains replay and calibration
 * timing witnesses. No relative order among independent reports is promised.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import type { stopPersistentRunner } from './oracle-property-self-oracle-runtime-client.js'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
type Seen = {
  status: number | null
  tests: Array<{ name: string; state: string; errors: number }>
  loads: number
  reports: Array<{ type?: string; message?: string }>
  receipts: { continued: number; caught: number }
}
oracleProperty({
  id: `self-oracle.probe-late`,
  law: {
    statement: `For every authored late-call sequence, each bound call produces one Unhandled Rejection outside the caller's catch, and unbound calls produce none, including before-import queue faking.`,
    authority: `Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-18 and 2026-12-22: only bound probes count, and late bound calls report through native Promise jobs outside production.`,
    limits: `One filtered fixed history, one bound name, one unbound name, up to three calls, real Vitest Node; other framework histories retain broader timing and replay coverage.`,
  },
  histories: [
    { bound: true, preload: false, calls: 1 },
    { bound: true, preload: true, calls: 2 },
    { bound: false, preload: true, calls: 3 },
  ],
  label: ({ bound, preload, calls }) =>
    `${bound ? `bound` : `unbound`}, preload ${preload}, calls ${calls}`,
  model: (history) => ({
    calls: history.calls,
    reports: history.bound ? history.calls : 0,
  }),
  driver: async (history, observe) => {
    const directory = mkdtempSync(join(root, `tests`, `self-oracle-late-`))
    const file = join(directory, `late.test.ts`),
      report = join(directory, `report.json`),
      receipts = join(directory, `receipts.json`)
    let stop: typeof stopPersistentRunner | undefined
    try {
      writeFileSync(
        file,
        `
import fc from 'fast-check';import {afterAll,vi} from 'vitest';import {writeFileSync} from 'node:fs';
${history.preload ? `vi.useFakeTimers({toFake:['queueMicrotask']});` : ``}
const {oracleProperty,pass}=await import(${JSON.stringify(join(root, `src/index.ts`))});
vi.useRealTimers();
let continued=0,caught=0,complete,started=false;const done=new Promise(resolve=>{complete=resolve});
afterAll(async()=>{if(started)await done;await new Promise(setImmediate);writeFileSync(${JSON.stringify(receipts)},JSON.stringify({continued,caught}))});
oracleProperty({id:'receiving',law:{statement:'The bound probe agrees with the input.',authority:'The late-probe receiving specification.',limits:'Two fixed values.'},histories:{arbitrary:fc.constantFrom(0,1),runs:0,fixedSeeds:[1],measured:[{name:'hit',probe:'late#bound'}],fixed:[{name:'zero',history:0},{name:'one',history:1}]},probeHistories:{hit:{entered:{fixed:'one'},notEntered:{fixed:'zero'}}},model:value=>value,predict:value=>({hit:value===1}),driver:(value,observe)=>{globalThis.__oracleProbe?.('late#bound',value===1);observe('value',value);started=true;for(let index=0;index<${history.calls};index++)setImmediate(()=>{try{globalThis.__oracleProbe?.(${JSON.stringify(history.bound ? `late#bound` : `late#unbound`)},true)}catch{caught++}finally{continued++;if(continued===${history.calls})complete()}})},check:()=>pass,owns:['src/oracle-property.ts']});
`,
      )
      const { runPersistentProcess, stopPersistentRunner: close } =
        await import('./oracle-property-self-oracle-runtime-client.js')
      stop = close
      const result = await runPersistentProcess({
        files: [file],
        env: { ...process.env, SELF_ORACLE_REPORT: report },
        report,
        oneProcess: false,
        shellTail: `-t '^receiving(?: | > )fixed history: one$'`,
      })
      const actual = JSON.parse(readFileSync(report, `utf8`)) as {
        files: Array<{
          errors: Array<unknown>
          tests: Array<{ name: string; state: string; errors: Array<unknown> }>
        }>
        unhandled: Array<{ type?: string; message?: string }>
      }
      observe(`late report`, {
        status: result.status,
        tests: actual.files.flatMap((module) =>
          module.tests
            .filter((test) => test.state !== `skipped`)
            .map((test) => ({
              name: test.name,
              state: test.state,
              errors: test.errors.length,
            })),
        ),
        loads: actual.files.reduce(
          (sum, module) => sum + module.errors.length,
          0,
        ),
        reports: actual.unhandled.map(({ type, message }) => ({
          type,
          message,
        })),
        receipts: JSON.parse(readFileSync(receipts, `utf8`)),
      })
    } catch (error) {
      observe(`host error`, String(error))
    } finally {
      try {
        await stop?.()
      } catch (error) {
        observe(`cleanup error`, String(error))
      }
      rmSync(directory, { recursive: true, force: true })
    }
  },
  check: (_history, trace, expected) => {
    const actual = trace[0]?.value as Seen | undefined
    return trace.length === 1 &&
      trace[0]?.checkpoint === `late report` &&
      actual?.status === (expected.reports ? 1 : 0) &&
      actual.loads === 0 &&
      JSON.stringify(actual.tests) ===
        JSON.stringify([
          {
            name: `receiving > fixed history: one`,
            state: `passed`,
            errors: 0,
          },
        ]) &&
      actual.receipts.continued === expected.calls &&
      actual.receipts.caught === 0 &&
      actual.reports.length === expected.reports &&
      actual.reports.every(
        (error) =>
          error.type === `Unhandled Rejection` &&
          error.message?.startsWith(
            `probe late#bound was called after its history ended.`,
          ),
      )
      ? pass
      : violation(
          `late report`,
          `late calls lost their scoped rejection or escaped into production`,
          `late reporting`,
          { actual: trace, expected },
        )
  },
  calibrations: [
    {
      name: `reject a lost rejection`,
      history: { enumerated: 0 },
      law: `late reporting`,
      corrupt: (trace) => {
        const altered = structuredClone([...trace])
        ;(altered[0]!.value as Seen).reports = []
        return altered
      },
    },
  ],
  owns: [`src/oracle-property.ts`],
  timeout: 30_000,
})
