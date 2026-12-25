// Runs outside Vitest and outside the production driver. The caller owns its
// deadline and terminates this worker even when model evaluation never yields.
import { readFileSync } from 'node:fs'
import { dirname, extname, join } from 'node:path'
import { check, compile, formatValue, parseConfig } from 'tla'

// Keep this a module URL, rather than a Vite asset URL (a data URL cannot
// resolve the worker's optional `tla` peer dependency).
const workerFile = `./oracle-tla-worker.js`
export const tlaWorkerUrl = new URL(workerFile, import.meta.url)

/** @param {{ file: string, configFile?: string, checkDeadlock?: boolean, maxStates: number, maxTransitions: number }} options */
export async function prepareTlaGraph({
  file,
  configFile,
  checkDeadlock,
  maxStates,
  maxTransitions,
}) {
  const source = readFileSync(file, `utf8`)
  const spec = file.endsWith(`.tla.ts`)
    ? await compile({ source, fileName: file })
    : {
        source,
        loadModule: (name) => {
          const module = join(dirname(file), `${name}.tla`)
          // Returning undefined leaves standard modules to tla-ts.
          try {
            return readFileSync(module, `utf8`)
          } catch (error) {
            if (error.code === `ENOENT`) return undefined
            throw error
          }
        },
      }
  const config = parseConfig(
    configFile === undefined
      ? (spec.config ??
          readFileSync(file.slice(0, -extname(file).length) + `.cfg`, `utf8`))
      : readFileSync(configFile, `utf8`),
  )
  if (checkDeadlock !== undefined) config.checkDeadlock = checkDeadlock
  if (config.view !== undefined || config.symmetry !== undefined)
    throw new Error(`TLA model: VIEW and SYMMETRY reductions are not supported`)
  const collector = createTlaGraphCollector({ maxStates, maxTransitions })
  const result = await check({
    ...spec,
    config,
    onPrint() {},
    stateGraph: collector.stateGraph,
  })
  return collector.finish(result)
}

/** The collection decisions are independent of compilation, I/O and workers. */
export function createTlaGraphCollector({ maxStates, maxTransitions }) {
  const states = new Map()
  const initial = []
  const transitions = []
  const record = (state) => {
    const id = String(state.fingerprint)
    if (!states.has(id)) {
      if (states.size >= maxStates)
        throw new Error(`TLA model: exceeded maxStates (${maxStates})`)
      states.set(id, {
        id,
        value: Object.fromEntries(
          Object.entries(state.getAlias() ?? state.getRecord()).map(
            ([key, value]) => [key, formatValue(value)],
          ),
        ),
      })
    }
    return id
  }
  return {
    stateGraph: {
      addInitialState(state) {
        initial.push(record(state))
      },
      addStep(from, to, action) {
        if (transitions.length >= maxTransitions)
          throw new Error(
            `TLA model: exceeded maxTransitions (${maxTransitions})`,
          )
        if (action === undefined)
          throw new Error(
            `TLA model: an unlabeled transition cannot be mapped to a history action`,
          )
        transitions.push({
          from: record(from),
          to: record(to),
          action: action.signature,
        })
      },
    },
    finish(result) {
      if (result.status !== `success`)
        throw new Error(
          `TLA model: preparation failed (${result.status}): ${result.violation?.name ?? result.failure?.message ?? `model evaluation failed`}`,
        )
      if (result.queuedStates !== 0)
        throw new Error(
          `TLA model: preparation stopped with unexplored states (${result.queuedStates})`,
        )
      if (initial.length === 0)
        throw new Error(`TLA model: the specification has no initial states`)
      return {
        graph: { initial, states: [...states.values()], transitions },
        statistics: { states: states.size, transitions: transitions.length },
      }
    },
  }
}
