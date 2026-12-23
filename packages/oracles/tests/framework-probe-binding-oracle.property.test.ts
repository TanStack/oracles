/**
 * The public oracleProperty API records bound probes for reach agreement and
 * determinism, while ignoring unbound noise. This oracle owns the adapter in
 * oracle-property.ts that connects a running history to its probe window.
 *
 * ```ts
 * oracleProperty({ ...options, predict, histories: boundStates }) // → agreeing bound calls pass
 * oracleProperty(boundNoise) // → the determinism units reject varying bound entry
 * oracleProperty(unboundNoise) // → varying unbound entry has no effect
 * ```
 * The agreement law owes passing controls and histories when each bound call
 * agrees with predict. The bound determinism law rejects the same observations
 * with varying bound entry. The unbound scope law accepts varying unbound entry.
 * Authority: Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-18 and
 * 2026-12-22: compare reached and entered bound probes as sets and no others.
 *
 * Each receiving property has two selected fixed controls and a zero-run
 * generated campaign. Its three generated determinism samples remain active.
 * The model predicts every registered test name and result from that public
 * configuration. The driver observes the real Vitest report, including global
 * errors, rather than relying on any failure to reject noise. A changed test
 * result calibrates each law. Observation and driver corruptions only break
 * the value-1 history, so losing its bound entry cannot be hidden by the
 * value-0 candidate. An enumerated receiving property keeps the absent binding
 * map path observable while varying calls that have no bound state. Limits:
 * one bound and one unbound probe, two
 * values, one real receiving run per history; full framework histories retain
 * late-call, replay and richer calibration witnesses.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import type { stopPersistentRunner } from './oracle-property-self-oracle-runtime-client.js'

type Mode = `agreement` | `bound` | `unbound` | `enumerated`
type Seen = {
  status: number | null
  loads: number
  unhandled: number
  tests: Array<{ name: string; state: string; errors: Array<string> }>
}
const root = dirname(dirname(fileURLToPath(import.meta.url)))
const names = [
  `fixed seed 1: generated`,
  `random seed: generated`,
  `fixed history: zero`,
  `fixed history: one`,
  `calibration: observation corruption`,
  `calibration: driver corruption`,
  `calibration: probe binding#hit forced entered (state "hit")`,
  `calibration: probe binding#hit forced not entered (state "hit")`,
  `determinism: fixed history: zero`,
  `determinism: fixed history: one`,
  `determinism: generated 0`,
  `determinism: generated 1`,
  `determinism: generated 2`,
]
const statements: Record<Mode, string> = {
  enumerated: `For every receiving enumerated property without probe bindings, unbound calls leave histories and determinism passing.`,
  agreement: `For every receiving property whose bound entry agrees with predict, its histories and forced controls pass.`,
  bound: `For every receiving property with constant observations and varying bound entry, its determinism units reject that variation.`,
  unbound: `For every receiving property with agreeing bound entry and varying unbound entry, all units pass.`,
}
for (const mode of [`enumerated`, `bound`, `unbound`, `agreement`] as const) {
  oracleProperty({
    id: `self-oracle.probe-binding-${mode}`,
    law: {
      statement: statements[mode],
      authority: `Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-18 and 2026-12-22: compare bound probe reach and entry as sets, and ignore unbound calls.`,
      limits: `Two values, one bound and one unbound probe, two fixed selectors or a two-value enumeration, zero campaign samples with active generated determinism; the full framework keeps late/replay witnesses.`,
    },
    histories: [{}],
    label: () => mode,
    model: () =>
      (mode === `enumerated`
        ? [
            `value 0`,
            `value 1`,
            `calibration: observation corruption`,
            `calibration: driver corruption`,
            `determinism`,
          ]
        : names
      ).map((name) => ({
        name,
        failed: mode === `bound` && name.startsWith(`determinism`),
      })),
    driver: async (_history, observe) => {
      const directory = mkdtempSync(join(root, `tests`, `self-oracle-binding-`))
      const file = join(directory, `binding.test.ts`)
      const report = join(directory, `report.json`)
      let stop: typeof stopPersistentRunner | undefined
      try {
        writeFileSync(
          file,
          `
import fc from 'fast-check';
import {expect} from 'vitest';
import {oracleProperty,pass,violation} from ${JSON.stringify(join(root, `src/index.ts`))};
let calls=0;
oracleProperty({
 id:'receiving',law:{statement:'The observed value equals its input.',authority:'The receiving probe-scope specification.',limits:'Two values.'},
 histories:${mode === `enumerated` ? `[0,1]` : `{arbitrary:fc.constantFrom(0,1),runs:0,fixedSeeds:[1],measured:[{name:'hit',probe:'binding#hit'}],fixed:[{name:'zero',history:0},{name:'one',history:1}]}`},
 ${mode === `enumerated` ? `label:value=>'value '+value,` : `probeHistories:{hit:{entered:{fixed:'one'},notEntered:{fixed:'zero'}}},predict:value=>({hit:value===1}),`}
 model:value=>value,
 driver:(value,observe)=>{
  const determinant=expect.getState().currentTestName?.includes('determinism');
  const noise=determinant?(++calls%2===1):false;
  globalThis.__oracleProbe?.('binding#hit',(${JSON.stringify(mode)}==='bound'||${JSON.stringify(mode)}==='enumerated')&&determinant?noise:value===1);
  globalThis.__oracleProbe?.('unbound#noise',${JSON.stringify(mode)}==='unbound'?noise:false);
  observe('value',value);
 },
 check:(value,trace)=>trace.length===1&&trace[0].value===value?pass:violation('value','wrong value','row'),
 calibrations:[
  {name:'observation corruption',law:'row',corrupt:trace=>trace[0].value===1?[{checkpoint:'value',value:99}]:undefined},
  {name:'driver corruption',law:'row',driver:(value,observe)=>{globalThis.__oracleProbe?.('binding#hit',value===1);observe('value',value===1?99:0)}},
 ],owns:['src/oracle-property.ts'],
});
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
        })
        const actual = JSON.parse(readFileSync(report, `utf8`)) as {
          files: Array<{
            errors: Array<unknown>
            tests: Array<{
              name: string
              state: string
              errors: Array<{ message?: string }>
            }>
          }>
          unhandled: Array<unknown>
        }
        observe(`received`, {
          status: result.status,
          loads: actual.files.reduce(
            (sum, module) => sum + module.errors.length,
            0,
          ),
          unhandled: actual.unhandled.length,
          tests: actual.files
            .flatMap((module) =>
              module.tests.map((test) => ({
                name: test.name.replace(/^receiving > /, ``),
                state: test.state,
                errors: test.errors.map((error) => error.message ?? ``),
              })),
            )
            .sort((a, b) => a.name.localeCompare(b.name)),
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
      const ordered = [...expected].sort((a, b) => a.name.localeCompare(b.name))
      const valid =
        trace.length === 1 &&
        trace[0]!.checkpoint === `received` &&
        actual?.status === (expected.some((test) => test.failed) ? 1 : 0) &&
        actual.loads === 0 &&
        actual.unhandled === 0 &&
        actual.tests.length === ordered.length &&
        ordered.every((test, index) => {
          const seen = actual.tests[index]!
          return (
            seen.name === test.name &&
            seen.state === (test.failed ? `failed` : `passed`) &&
            seen.errors.length === (test.failed ? 1 : 0) &&
            (!test.failed ||
              seen.errors[0]!.includes(`recorded different traces`))
          )
        })
      return valid
        ? pass
        : violation(
            `received`,
            `public probe scope differed from its receiving specification`,
            `public probe scope`,
            { actual: trace, expected },
          )
    },
    calibrations: [
      {
        name: `reject a changed receiving result`,
        history: { enumerated: 0 },
        law: `public probe scope`,
        corrupt: (trace) => {
          const altered = structuredClone([...trace])
          const test = (altered[0]!.value as Seen).tests[0]!
          test.state = test.state === `passed` ? `failed` : `passed`
          return altered
        },
      },
    ],
    owns: [`src/oracle-property.ts`],
    timeout: 30_000,
  })
}
