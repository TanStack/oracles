import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { modelFromTlaGraph } from './oracle-tla.js'
import { tlaWorkerUrl } from './oracle-tla-prepare.js'
import type { TlaGraph, TlaModel, TlaModelOptions } from './oracle-tla.js'

export type {
  TlaModel,
  TlaModelOptions,
  TlaPrediction,
  TlaState,
} from './oracle-tla.js'

export interface TlaPreparationLimits {
  /** Wall-clock deadline for file loading, compilation, and exploration. */
  timeoutMs: number
  maxStates: number
  maxTransitions: number
}

export interface PreparedTlaModel<TPlan, TValue> extends TlaModel<
  TPlan,
  TValue
> {
  /** A completed finite search within the specification's declared configuration. */
  statistics: Readonly<{ states: number; transitions: number }>
}

/**
 * Prepare once before registering properties, then reuse predict/check for
 * every history. No global cache: file changes are read by each preparation.
 * Limits are explicit, never silently chosen by the adapter.
 */
export async function tlaModel<TPlan, TValue>(
  options: TlaModelOptions<TPlan, TValue> & {
    file: string | URL
    /** A complete TLC configuration; defaults to the compiler's or sibling .cfg. */
    configFile?: string | URL
    /** Explicitly override CHECK_DEADLOCK; omission preserves the configuration. */
    checkDeadlock?: boolean
    limits: TlaPreparationLimits
  },
): Promise<PreparedTlaModel<TPlan, TValue>> {
  for (const name of [`timeoutMs`, `maxStates`, `maxTransitions`] as const) {
    const value = options.limits[name]
    if (!Number.isSafeInteger(value) || value <= 0)
      throw new Error(`TLA model: ${name} must be a positive safe integer`)
  }
  // Node clamps longer delays to one millisecond; reject that overflow.
  if (options.limits.timeoutMs > 2_147_483_647)
    throw new Error(`TLA model: timeoutMs exceeds Node's maximum timer delay`)
  const pathOf = (path: string | URL) =>
    typeof path === `string` ? resolve(path) : fileURLToPath(path)
  const file = pathOf(options.file)
  const configFile =
    options.configFile === undefined ? undefined : pathOf(options.configFile)
  if (!file.endsWith(`.tla`) && !file.endsWith(`.tla.ts`))
    throw new Error(`TLA model: file must end in .tla or .tla.ts`)
  const worker = new Worker(tlaWorkerUrl, {
    workerData: {
      file,
      configFile,
      checkDeadlock: options.checkDeadlock,
      ...options.limits,
    },
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const prepared = await new Promise<{
      graph: TlaGraph
      statistics: { states: number; transitions: number }
    }>((accept, reject) => {
      timer = setTimeout(() => {
        reject(
          new Error(
            `TLA model: preparation exceeded timeoutMs (${options.limits.timeoutMs})`,
          ),
        )
      }, options.limits.timeoutMs)
      worker.once(`message`, (message) => {
        if (message.error !== undefined) reject(new Error(message.error))
        else accept(message.result)
      })
      worker.once(`error`, reject)
      worker.once(`exit`, (code) => {
        reject(new Error(`TLA model: preparation worker exited (${code})`))
      })
    })
    return {
      ...modelFromTlaGraph(prepared.graph, options),
      statistics: prepared.statistics,
    }
  } finally {
    clearTimeout(timer)
    await worker.terminate()
  }
}
