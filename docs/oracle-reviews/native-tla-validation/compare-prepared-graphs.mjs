// A probe of preparation's preservation relation. These three known graphs
// have one initial state and deterministic action signatures. State ids are
// engine fingerprints; compare a bijection rather than requiring equal ids.
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
const [oraclesPackage, modelsDirectory, output] = process.argv.slice(2)
if (!oraclesPackage || !modelsDirectory || !output)
  throw new Error(
    'Expected oracles package directory, prepared models directory, and output file',
  )
const workerFile = resolve(oraclesPackage, 'src/oracle-tla-worker.js')
async function prepare(file, configFile) {
  const worker = new Worker(workerFile, {
    workerData: { file, configFile, maxStates: 100, maxTransitions: 200 },
  })
  let timer
  try {
    return await new Promise((accept, reject) => {
      timer = setTimeout(
        () => reject(new Error('Preparation exceeded five seconds')),
        5000,
      )
      worker.once('message', (message) =>
        message.error
          ? reject(new Error(message.error))
          : accept(message.result.graph),
      )
      worker.once('error', reject)
    })
  } finally {
    clearTimeout(timer)
    await worker.terminate()
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message)
}
const canonicalValue = (value) => JSON.stringify(Object.entries(value).sort())
function compare(original, validated) {
  assert(
    original.initial.length === 1 && validated.initial.length === 1,
    'Expected one initial state',
  )
  const values = [original, validated].map(
    (graph) =>
      new Map(graph.states.map(({ id, value }) => [id, canonicalValue(value)])),
  )
  const edges = [original, validated].map((graph) => {
    const outgoing = new Map()
    for (const { from, to, action } of graph.transitions) {
      const actions = outgoing.get(from) ?? new Map()
      assert(
        !actions.has(action) || actions.get(action) === to,
        'Probe requires deterministic action signatures',
      )
      actions.set(action, to)
      outgoing.set(from, actions)
    }
    return outgoing
  })
  const mapping = new Map(),
    reverse = new Map()
  const pending = [[original.initial[0], validated.initial[0]]]
  while (pending.length) {
    const [before, after] = pending.pop()
    if (mapping.has(before)) {
      assert(mapping.get(before) === after, 'State identity split')
      continue
    }
    assert(!reverse.has(after), 'State identities merged')
    assert(
      values[0].get(before) === values[1].get(after),
      'Changed alias observation',
    )
    mapping.set(before, after)
    reverse.set(after, before)
    const a = edges[0].get(before) ?? new Map(),
      b = edges[1].get(after) ?? new Map()
    assert(
      a.size === b.size && [...a.keys()].every((action) => b.has(action)),
      'Changed enabled actions',
    )
    for (const [action, target] of a) pending.push([target, b.get(action)])
  }
  assert(
    mapping.size === values[0].size && mapping.size === values[1].size,
    'Changed reachable states',
  )
  const a = original.transitions
    .map(({ from, to, action }) =>
      JSON.stringify([mapping.get(from), mapping.get(to), action]),
    )
    .sort()
  const b = validated.transitions
    .map(({ from, to, action }) => JSON.stringify([from, to, action]))
    .sort()
  assert(
    JSON.stringify(a) === JSON.stringify(b),
    'Changed labelled edges or multiplicities',
  )
  return {
    sameActionLabelsAndObservations: true,
    stateIdentityBijection: true,
    states: mapping.size,
    transitions: a.length,
  }
}
const evidence = []
for (const family of ['replacement-unheld', 'replacement-held', 'reentrant']) {
  const original = await prepare(
    resolve(modelsDirectory, 'protocol/receipt/TruncateObservations.tla'),
    resolve(modelsDirectory, 'native', family, 'boundary.cfg'),
  )
  const validated = await prepare(
    resolve(modelsDirectory, 'native', family, 'TruncateValidation.tla'),
    resolve(modelsDirectory, 'native', family, 'validate.cfg'),
  )
  evidence.push({ family, ...compare(original, validated) })
}
writeFileSync(output, JSON.stringify(evidence, null, 2) + '\n')
console.log(JSON.stringify(evidence, null, 2))
