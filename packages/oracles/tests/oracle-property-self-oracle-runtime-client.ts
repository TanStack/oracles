// A synchronous port preserves the existing driver/check boundary. The worker
// stays warm across histories, but every request has its own source graph,
// environment and explicit gap-run owner context.
import { readFileSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { parse } from 'shell-quote'
import nativeRuntime from '../oracle-gaps/native-runtime.cjs'

type ProcessResult = {
  status: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
  error?: Error
}
type SubjectContext = Record<string, unknown>
let worker: Worker | undefined
let scope: string | undefined

export function stopControlledRunner(): Promise<void> {
  const closing = worker
  worker = undefined
  scope = undefined
  if (!closing) return Promise.resolve()
  return new Promise((resolve) => {
    closing.once(`exit`, () => resolve())
    closing.ref()
    closing.postMessage({ stop: true })
  })
}

export function runControlledProcess({
  files,
  env,
  report,
  shellHead,
  shellTail,
  oneProcess,
}: {
  files: Array<string>
  env: Record<string, string | undefined>
  report: string
  shellHead?: string
  shellTail?: string
  oneProcess: boolean
}): ProcessResult {
  const context = nativeRuntime.contextFor(undefined) as
    SubjectContext | undefined
  const nextScope = JSON.stringify([context?.manifest, context?.active])
  if (worker && scope !== nextScope) void stopControlledRunner()
  if (!worker) {
    worker = new Worker(
      new URL(
        './oracle-property-self-oracle-runtime-worker.mjs',
        import.meta.url,
      ),
    )
    worker.unref()
    scope = nextScope
  }
  const words = (text: string) => {
    const values = parse(text)
    if (values.some((value) => typeof value !== `string`))
      throw new Error(`the synthetic shell command contains an operator`)
    return values as Array<string>
  }
  const selectedEnv = { ...env }
  for (const word of words(shellHead ?? ``)) {
    const equals = word.indexOf(`=`)
    if (equals <= 0)
      throw new Error(`the synthetic environment word is not an assignment`)
    selectedEnv[word.slice(0, equals)] = word.slice(equals + 1)
  }
  const args = words(shellTail ?? ``)
  const patternAt = args.indexOf(`-t`)
  const signal = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)
  const reply = `${report}.reply`
  worker.postMessage({
    files,
    env: selectedEnv,
    report,
    reply,
    signal,
    pattern: patternAt < 0 ? undefined : args[patternAt + 1],
    oneProcess,
    context,
  })
  // Same process backstop the real CLI port used. A timeout is a harness
  // failure, never a fabricated source verdict or a mutation kill.
  const finished = Atomics.wait(new Int32Array(signal), 0, 0, 240_000)
  if (finished === `timed-out`) {
    void worker.terminate()
    worker = undefined
    scope = undefined
    throw new Error(
      `the controlled subject did not report within its process backstop`,
    )
  }
  const result = JSON.parse(readFileSync(reply, `utf8`)) as ProcessResult
  if (result.status === 86) process.exit(86)
  return result
}
