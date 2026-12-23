// The genuine Vitest host runs in a dedicated worker. Its runner lifecycle
// stays separate from the trusted outer oracle; RPC is ordinary owned I/O.
import { MessageChannel, Worker } from 'node:worker_threads'
import { parse } from 'shell-quote'
import nativeRuntime from '../oracle-gaps/native-runtime.cjs'
import { retainActiveHost } from './oracle-property-self-oracle-host-state.mjs'
import {
  describeHostFailure,
  hostFailureContext,
} from './oracle-property-self-oracle-host-failure.mjs'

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
type Host = {
  worker: Worker
  scope: string
  files: Set<string>
  configurations: Set<string>
}
const HOST_DEADLINE_MS = 240_000
let host: Host | undefined
export function request(
  target: Worker,
  message: Record<string, unknown>,
): Promise<Result | undefined> {
  const context = hostFailureContext(message)
  const { port1, port2 } = new MessageChannel()
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(deadline)
      port1.removeAllListeners()
      port1.close()
      target.off(`error`, failed)
      target.off(`exit`, exited)
    }
    const failed = (error: unknown) => {
      done()
      host = retainActiveHost(host, target)
      void target.terminate()
      reject(diagnosticError(describeHostFailure(error, context)))
    }
    const exited = (code: number) => {
      done()
      host = retainActiveHost(host, target)
      if (code === 86) process.exit(86)
      reject(
        diagnosticError(
          describeHostFailure(
            `the Vitest host exited before replying (code ${code})`,
            context,
          ),
        ),
      )
    }
    port1.once(`message`, (reply: Reply) => {
      done()
      if (reply.error) reject(diagnosticError(reply.error))
      else resolve(reply.result)
    })
    // The worker replies before closing its port, or reports an error/exit.
    // Port closure also precedes a normal worker exit, so it cannot identify
    // that failure without losing the exit code (including native cut 86).
    target.once(`error`, failed)
    target.once(`exit`, exited)
    const deadline = setTimeout(
      () =>
        failed(
          `the Vitest host did not reply within ${HOST_DEADLINE_MS}ms; no original thrown value or source location was received`,
        ),
      HOST_DEADLINE_MS,
    )
    try {
      target.postMessage({ ...message, port: port2 }, [port2])
    } catch (error) {
      failed(error)
    } finally {
      port2.close()
    }
  })
}
function diagnosticError({
  name = `Error`,
  message,
}: {
  name?: string
  message: string
}): Error {
  return Object.assign(new Error(message), { name })
}
export async function stopPersistentRunner(): Promise<void> {
  const closing = host
  host = undefined
  if (!closing || closing.worker.threadId === -1) return
  try {
    await request(closing.worker, {
      close: true,
      files: [...closing.files],
      configurations: [...closing.configurations],
    })
  } finally {
    await closing.worker.terminate()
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
  let command: ReturnType<typeof receivingCommand>
  let owner: SubjectContext | undefined
  try {
    owner = nativeRuntime.contextFor(undefined) as SubjectContext | undefined
    const nextScope = JSON.stringify([
      owner?.manifest,
      owner?.active,
      owner?.task,
    ])
    if (host?.worker.threadId === -1) host = undefined
    if (host && host.scope !== nextScope) await stopPersistentRunner()
    if (!host) {
      host = {
        worker: new Worker(
          new URL(
            './oracle-property-self-oracle-runtime-worker.mjs',
            import.meta.url,
          ),
        ),
        scope: nextScope,
        files: new Set(),
        configurations: new Set(),
      }
    }
    command = receivingCommand(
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
    for (const file of files) host.files.add(file)
    const configuration = hostFailureContext({
      files,
      args: command.args,
      oneProcess,
    }).config
    if (typeof configuration === `string`)
      host.configurations.add(configuration)
  } catch (error) {
    throw diagnosticError(
      describeHostFailure(error, {
        operation: `run receiving tests`,
        files,
      }),
    )
  }
  const result = await request(host.worker, {
    files,
    env: command.env,
    args: command.args,
    oneProcess,
    context: context === undefined ? owner : (context ?? undefined),
  })
  if (!result)
    throw diagnosticError(
      describeHostFailure(
        `the Vitest host returned no result`,
        hostFailureContext({ files, args: command.args, oneProcess }),
      ),
    )
  return result
}
