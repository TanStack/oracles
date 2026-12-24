// Export only generated draws from a completed driver preview.
import { frames } from '../../../devtools/charts.mjs'

const base = new URL(process.argv[2] ?? 'http://127.0.0.1:4317')
if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1')
  throw new Error('Use the printed loopback URL of Oracle Devtools.')

async function read(path) {
  const response = await fetch(new URL(path, base), { redirect: 'error' })
  if (!response.ok)
    throw new Error(
      `Devtools returned HTTP ${response.status}. Check the sample and retry.`,
    )
  return response.json()
}

const id = 'btree-map.total-number-history'
const { files } = await read('/catalog')
const matches = files.flatMap((file) =>
  file.properties.filter((p) => p.id === id).map((p) => ({ file, p })),
)
if (matches.length !== 1)
  throw new Error(
    `Expected one sampled ${id} property, found ${matches.length}. Check the selected worktree.`,
  )
const [{ file, p }] = matches
if (file.status !== 'ready' || p.settings.inputs)
  throw new Error('Wait for a complete sample with the driver enabled.')
const sample = await read(`/data?file=${file.key}&id=${p.key}`)
const draws = sample.rows.filter((row) => row.source === 'generated')
if (
  sample.id !== id ||
  sample.error ||
  sample.limit ||
  !draws.length ||
  draws.length !== p.settings.samples
)
  throw new Error('Incomplete sample. Try fewer draws.')

// Infer changes in occupancy from successive cuts, never from API names.
function change(before, after) {
  if (after === before + 1) return 'Grow'
  if (after === before - 1) return 'Shrink'
  if (after === before) return 'Stay'
  if (before > 1 && after === 0) return 'Clear'
  throw new Error(`Invalid change in size from ${before} to ${after}.`)
}

const histories = draws.map((row) => {
  const cuts = frames(row)
  if (
    cuts.length < 2 ||
    JSON.stringify(row).includes('… (clipped)') ||
    cuts[0].value?.size !== 0
  )
    throw new Error(
      `${row.name} needs an unclipped sequence starting at size zero.`,
    )
  return {
    name: row.name,
    frames: cuts.map(({ value }, i) => {
      const size = value?.size
      if (!Number.isInteger(size) || size < 0 || size > 43)
        throw new Error(`${row.name} has an invalid size at cut ${i}.`)
      const action = i ? change(cuts[i - 1].value.size, size) : 'Init'
      return { action, vars: { size: String(size) } }
    }),
  }
})
console.log(JSON.stringify(histories))
