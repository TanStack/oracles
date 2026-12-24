/**
 * A native work cut must leave the RPC caller as a cut, while an ordinary
 * premature host exit remains a diagnostic failure. This oracle owns the
 * client's exit handoff and observes it from outside the calling worker.
 *
 * ```ts
 * request(nativeBudgetCutWorker, receivingRequest) // → caller ends with the native cut
 * request(ordinaryExitWorker, receivingRequest) // → error preserving that exit code and paths
 * ```
 * For every authored exit below, native work-cut termination is preserved;
 * ordinary host exits retain their code and request context in failure output.
 * The native telemetry contract ends over-budget work with a cut, and the real
 * host must preserve that framework result. Decisions by Kyle Mathews (GitHub
 * KyleAMathews), 2026-12-22: preserve persistent real-host errors and mutation
 * ownership; 2026-12-23: host failures directly include operation, paths and
 * original evidence. The existing real Vitest exit witness covers the runner
 * boundary; here real Node supplies the RPC lifecycle and budget cut.
 *
 * A separate unwrapped Worker performs the same input action and supplies its
 * exit reference. A second Worker calls actual request on the acting host.
 * Both use native-runtime's explicit fixture budget with separate cut logs;
 * neither alters the owning oracle's ambient context or registry. The supported
 * source-copy API binds the selected source and owner, then the compiler emits
 * JavaScript so every supported Node version can load the actual copy. The model
 * relates the reference exit to the caller exit or diagnostic. A forwarded
 * postMessage receipt and independent native exit event bound the handoff
 * causally. The disposable caller exits after recording its terminal result,
 * so an unrelated pending handle cannot hide another owner's comparison.
 * A native cut exits before this cleanup. A lost cut
 * calibrates the check. Limits: one genuine budget cut and ordinary exits
 * 0/7/9, Node Workers; Vitest loading and other failure forms have receiving
 * owners. Exit timing and raw stack frames are not compared.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import ts from 'typescript-for-tanstack-oracles'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
// Load the owned module through Vite before Node requests its native graph.
// The bridge copies its actual delivered source, including the selected mutant.
import './oracle-property-self-oracle-runtime-client.js'
import nativeRuntime from '../oracle-gaps/native-runtime.cjs'
import runtimeSources from '../oracle-gaps/runtime-sources.cjs'

type History = { cut: boolean; code: number }
type Seen = { code: number; messages: Array<string>; errors: Array<string> }
const client = new URL(
  './oracle-property-self-oracle-runtime-client.ts',
  import.meta.url,
).href
const native = new URL('../oracle-gaps/native-runtime.cjs', import.meta.url)
  .href
const file = `receiving.test.ts`
const config = `receiving.config.mjs`
const collect = (source: string): Promise<Seen> => {
  const worker = new Worker(source, { eval: true })
  const messages: Array<string> = []
  const errors: Array<string> = []
  worker.on(`message`, (value) => messages.push(String(value)))
  worker.on(`error`, (error) => errors.push(String(error)))
  return new Promise<Seen>((resolve) =>
    worker.once(`exit`, (code) => resolve({ code, messages, errors })),
  )
}
const cutRecorded = (path: string) => {
  try {
    return readFileSync(path, `utf8`)
      .split(`\n`)
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Array<unknown>)
      .some((entry) => entry[2] === `cut`)
  } catch {
    return false
  }
}
oracleProperty({
  id: `self-oracle.native-host-exit`,
  law: {
    statement: `For every authored host exit, a genuine native work cut terminates the caller with the original native cut status, while ordinary premature exits report their original code, operation and request paths.`,
    authority: `The native telemetry contract in gap-report-native-telemetry-oracle.property.test.mjs: over-budget work exits and reports its cut; decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent real Vitest preserves errors and mutation ownership; 2026-12-23: every host failure directly includes operation, relevant paths and original evidence.`,
    limits: `One genuine native-runtime fixture-budget cut and ordinary exits 0/7/9 in real Node Workers. Does not modify ambient native ownership or judge Vitest loading; the real receiving host exit witness supplies that handoff. No relative exit timing or exact stack text.`,
  },
  histories: [
    { cut: true, code: 0 },
    ...[0, 7, 9].map((code) => ({ cut: false, code })),
  ],
  label: (history) => JSON.stringify(history),
  model: (history: History) => ({ cut: history.cut }),
  driver: async (history, observe) => {
    const directory = mkdtempSync(join(tmpdir(), `self-oracle-native-exit-`))
    const copiedClient = join(
      dirname(fileURLToPath(client)),
      `.${basename(directory)}.mjs`,
    )
    try {
      // Bind the actual owning scope before emitting plain JavaScript. Node20
      // cannot import TypeScript; outside a gap run the same API copies the
      // original source before the same compiler step.
      runtimeSources.copyRuntimeSource(
        fileURLToPath(client),
        copiedClient,
        nativeRuntime.contextFor(undefined)?.manifest,
      )
      writeFileSync(
        copiedClient,
        ts.transpileModule(readFileSync(copiedClient, `utf8`), {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2020,
          },
        }).outputText,
      )
      const action = (log: string) =>
        history.cut
          ? `const {default:runtime}=await import(${JSON.stringify(native)});runtime.scopeFor(${JSON.stringify({ manifest: `fixture`, active: null, task: `fixture`, probes: [], budget: `0`, log })}).runtime.m(1)`
          : `process.exit(${history.code})`
      const referenceLog = join(directory, `reference.jsonl`)
      const actualLog = join(directory, `actual.jsonl`)
      const reference = await collect(`(async()=>{${action(referenceLog)}})()`)
      observe(`reference`, {
        ...reference,
        cut: cutRecorded(referenceLog),
      })
      const host = `const{parentPort}=require('node:worker_threads');parentPort.once('message',async()=>{${action(actualLog)}})`
      const actual = await collect(
        `const{Worker,parentPort}=require('node:worker_threads');const{once}=require('node:events');(async()=>{const{request}=await import(${JSON.stringify(pathToFileURL(copiedClient).href)});const host=new Worker(${JSON.stringify(host)},{eval:true});const ended=once(host,'exit');let posted=false;const post=host.postMessage.bind(host);host.postMessage=(...args)=>{posted=true;return post(...args)};try{let settled=false;let failure;let failed=false;const pending=Promise.resolve(request(host,${JSON.stringify({ files: [file], args: [`--config`, config] })})).then(()=>{settled=true},error=>{settled=true;failed=true;failure=error});if(!posted){parentPort.postMessage('request made no delivery')}else{await ended;await Promise.resolve();if(!settled){parentPort.postMessage('host exited without a request settlement')}else{await pending;if(failed)parentPort.postMessage(String(failure))}}}catch(error){parentPort.postMessage(String(error))}finally{await host.terminate()}process.exit(0)})().catch(error=>{throw error})`,
      )
      observe(`caller`, { ...actual, cut: cutRecorded(actualLog) })
    } finally {
      rmSync(copiedClient, { force: true })
      rmSync(directory, { recursive: true, force: true })
    }
  },
  check: (_history, trace, expected) => {
    const reference = trace[0]?.value as (Seen & { cut: boolean }) | undefined
    const actual = trace[1]?.value as (Seen & { cut: boolean }) | undefined
    return trace.length === 2 &&
      reference?.errors.length === 0 &&
      reference.messages.length === 0 &&
      reference.cut === expected.cut &&
      actual?.errors.length === 0 &&
      actual.cut === expected.cut &&
      (expected.cut
        ? actual.code === reference.code && actual.messages.length === 0
        : actual.code === 0 &&
          actual.messages.length === 1 &&
          [`code ${reference.code}`, `run receiving tests`, file, config].every(
            (part) => actual.messages[0]!.includes(part),
          ))
      ? pass
      : violation(
          `caller`,
          `native exit lost its cut or original failure evidence`,
          `native exit handoff`,
          { actual: trace, expected },
        )
  },
  calibrations: [
    {
      name: `reject a swallowed native cut`,
      history: { enumerated: 0 },
      law: `native exit handoff`,
      corrupt: (trace) =>
        trace.map((entry) =>
          entry.checkpoint === `caller`
            ? { ...entry, value: { ...(entry.value as Seen), code: 0 } }
            : entry,
        ),
    },
  ],
  owns: [`tests/oracle-property-self-oracle-runtime-client.ts#request`],
})
