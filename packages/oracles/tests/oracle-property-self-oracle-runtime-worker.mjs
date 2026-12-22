// The source subject runs in its own worker so expected uncaught errors are
// observations, while the owning oracle and its verdict hooks stay untouched.
import { parentPort } from 'node:worker_threads'
import { writeFileSync } from 'node:fs'
let active
const complete = (request, result) => {
  writeFileSync(request.reply, JSON.stringify(result))
  Atomics.store(new Int32Array(request.signal), 0, 1)
  Atomics.notify(new Int32Array(request.signal), 0)
}
process.on('exit', (code) => {
  if (active)
    complete(active, {
      status: code,
      signal: null,
      stdout: ``,
      stderr: `subject worker exited before reporting`,
    })
})
parentPort.on('message', async (request) => {
  if (request.stop) process.exit(0)
  active = request
  try {
    const { controlledRun } =
      await import('./oracle-property-self-oracle-runtime.mjs')
    const result = await controlledRun(
      request.files,
      request.env,
      request.pattern,
      request.oneProcess,
      request.context,
    )
    writeFileSync(request.report, JSON.stringify(result))
    complete(request, {
      status: result.exit,
      signal: result.signal,
      stdout: result.stdout,
      stderr: ``,
    })
  } catch (error) {
    const failure = {
      name: error?.name,
      message: error?.message ?? String(error),
    }
    writeFileSync(
      request.report,
      JSON.stringify({
        files: request.files.map((file) => ({
          file,
          errors: [failure],
          tests: [],
        })),
        unhandled: [],
        warnings: [],
      }),
    )
    complete(request, {
      status: 1,
      signal: null,
      stdout: ``,
      stderr: failure.message,
    })
  } finally {
    active = undefined
  }
})
