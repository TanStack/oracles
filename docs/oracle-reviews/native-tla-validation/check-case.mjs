import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
const [engine, file, configFile] = process.argv.slice(2)
const { check, parseConfig, formatValue } = await import(
  pathToFileURL(engine).href
)
const config = parseConfig(readFileSync(configFile, 'utf8'))
// Matches the original TLC validation commands' -deadlock policy. Terminal
// finite histories are permitted; this adds neither fairness nor progress.
config.checkDeadlock = false
try {
  const result = await check({
    source: readFileSync(file, 'utf8'),
    config,
    loadModule(name) {
      try {
        return readFileSync(join(dirname(file), name + '.tla'), 'utf8')
      } catch (error) {
        if (error.code === 'ENOENT') return undefined
        throw error
      }
    },
    onPrint() {},
    isFingerprintDistanceSkipped: true,
  })
  const trace = (steps) =>
    steps?.map((step) => ({
      action: step.action,
      label: step.label,
      state: Object.fromEntries(
        Object.entries(step.state).map(([key, value]) => [
          key,
          formatValue(value),
        ]),
      ),
    }))
  console.log(
    JSON.stringify({
      status: result.status,
      violation: result.violation?.name,
      properties: result.violation?.properties,
      trace: trace(result.violation?.trace),
      loopStart: result.violation?.loopStart,
      failure: result.failure?.message,
      failureTrace: trace(result.failure?.trace),
      generatedStates: result.generatedStates,
      distinctStates: result.distinctStates,
      queuedStates: result.queuedStates,
      depth: result.depth,
    }),
  )
} catch (error) {
  console.log(
    JSON.stringify({
      status: 'error',
      failure: String(error),
      stack: error.stack,
    }),
  )
  process.exitCode = 1
}
