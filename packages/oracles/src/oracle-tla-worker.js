import { parentPort, workerData } from 'node:worker_threads'
import { prepareTlaGraph } from './oracle-tla-prepare.js'

// Like every shipped module, importing this entry in a main thread is inert.
// Actual preparations enter it only through tlaModel's dedicated worker.
if (parentPort !== null)
  prepareTlaGraph(workerData).then(
    (result) => parentPort.postMessage({ result }),
    (error) => parentPort.postMessage({ error: String(error.message) }),
  )
