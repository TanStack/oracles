// One real Vitest server per owning task, with fresh receiving workers.
// Import failures are transport errors, never fabricated test reports.
import { parentPort } from 'node:worker_threads'
import {
  ReportedHostFailure,
  describeHostFailure,
  hostFailureContext,
} from './oracle-property-self-oracle-host-failure.mjs'
let runner
let pending = Promise.resolve()
parentPort.on('message', (request) => {
  pending = pending.then(() => handleRequest(request))
})

async function handleRequest(request) {
  try {
    if (request.close) {
      await runner?.close()
      request.port.postMessage({})
      return
    }
    if (!runner) {
      const { createPersistentRunner } =
        await import('./oracle-property-self-oracle-runtime.mjs')
      runner = createPersistentRunner()
    }
    const result = await runner.run(
      request.files,
      request.env,
      request.args,
      request.oneProcess,
      request.context,
    )
    request.port.postMessage({ result })
  } catch (error) {
    request.port.postMessage({
      error:
        error instanceof ReportedHostFailure
          ? { name: error.name, message: error.message }
          : describeHostFailure(error, hostFailureContext(request)),
    })
  } finally {
    request.port.close()
  }
}
