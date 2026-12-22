// The genuine Vitest host runs in a dedicated worker. Its runner lifecycle
// stays separate from the trusted outer oracle; RPC is ordinary owned I/O.
import { MessageChannel, Worker } from 'node:worker_threads'
import { parse } from 'shell-quote'
import nativeRuntime from '../oracle-gaps/native-runtime.cjs'

type SubjectContext = Record<string, unknown>
type Result = {
  status: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
  transforms: Record<string, number>
}
type Reply = {
  result?: Result
  error?: { name?: string; message: string }
}
let worker: Worker | undefined
let scope: string | undefined
function request(
  target: Worker,
  message: Record<string, unknown>,
): Promise<Result | undefined> {
  const { port1, port2 } = new MessageChannel()
  return new Promise((resolve, reject) => {
    const done = () => {
      port1.removeAllListeners()
      port1.close()
      target.off(`error`, failed)
      target.off(`exit`, exited)
    }
    const failed = (error: Error) => {
      done()
      if (worker === target) {
        worker = undefined
        scope = undefined
      }
      void target.terminate()
      reject(error)
    }
    const exited = (code: number) => {
      done()
      if (worker === target) {
        worker = undefined
        scope = undefined
      }
      if (code === 86) process.exit(86)
      reject(new Error(`the Vitest host exited before replying (code ${code})`))
    }
    port1.once(`message`, (reply: Reply) => {
      done()
      if (reply.error)
        reject(
          Object.assign(new Error(reply.error.message), {
            name: reply.error.name ?? `Error`,
          }),
        )
      else resolve(reply.result)
    })
    // The worker replies before closing its port, or reports an error/exit.
    // Port closure also precedes a normal worker exit, so it cannot identify
    // that failure without losing the exit code (including native cut 86).
    target.once(`error`, failed)
    target.once(`exit`, exited)
    try {
      target.postMessage({ ...message, port: port2 }, [port2])
    } catch (error) {
      failed(error instanceof Error ? error : new Error(String(error)))
    } finally {
      port2.close()
    }
  })
}
export async function stopPersistentRunner(): Promise<void> {
  const closing = worker
  worker = undefined
  scope = undefined
  if (!closing) return
  try {
    await request(closing, { close: true })
  } finally {
    await closing.terminate()
  }
}

export function receivingCommand(
  env: Record<string, string | undefined>,
  shellHead = ``,
  shellTail = ``,
): { env: Record<string, string | undefined>; args: Array<string> } {
  const words = (text: string) => {
    const values = parse(text)
    if (values.some((value) => typeof value !== `string`))
      throw new Error(`the synthetic shell command contains an operator`)
    return values as Array<string>
  }
  const selectedEnv: Record<string, string | undefined> = Object.assign(
    Object.create(null),
    env,
  )
  for (const word of words(shellHead)) {
    const equals = word.indexOf(`=`)
    if (equals <= 0)
      throw new Error(`the synthetic environment word is not an assignment`)
    selectedEnv[word.slice(0, equals)] = word.slice(equals + 1)
  }
  const args = words(shellTail)
  return { env: selectedEnv, args }
}

export async function runPersistentProcess({
  files,
  env,
  shellHead,
  shellTail,
  oneProcess,
  context,
}: {
  files: Array<string>
  env: Record<string, string | undefined>
  report: string
  shellHead?: string
  shellTail?: string
  oneProcess: boolean
  context?: SubjectContext | null
}): Promise<Result> {
  const owner = nativeRuntime.contextFor(undefined) as
    SubjectContext | undefined
  const nextScope = JSON.stringify([
    owner?.manifest,
    owner?.active,
    owner?.task,
  ])
  if (worker && scope !== nextScope) await stopPersistentRunner()
  if (!worker) {
    worker = new Worker(
      new URL(
        './oracle-property-self-oracle-runtime-worker.mjs',
        import.meta.url,
      ),
    )
    scope = nextScope
  }
  const command = receivingCommand(
    {
      ...env,
      SELF_ORACLE_OUTPUT:
        env.SELF_ORACLE_OUTPUT ??
        (
          globalThis as typeof globalThis & {
            __oracleGapsOutput?: string
          }
        ).__oracleGapsOutput,
    },
    shellHead,
    shellTail,
  )
  const result = await request(worker, {
    files,
    env: command.env,
    args: command.args,
    oneProcess,
    context: context === undefined ? owner : (context ?? undefined),
  })
  if (!result) throw new Error(`the Vitest host returned no result`)
  return result
}
