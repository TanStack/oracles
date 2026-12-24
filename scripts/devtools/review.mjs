import { difference } from './charts.mjs'

// Group by displayed input. Never let a repeated name overwrite another
// witness, or a clipped prefix stand in for an entire input.
function inputs(rows, skipped) {
  const groups = new Map()
  for (const row of rows) {
    const key = JSON.stringify([row.source, row.name, row.history])
    if (
      !Object.hasOwn(row, 'history') ||
      /… \(clipped\)|⟨(accessor|cycle|function|proxy|symbol|unavailable)⟩/.test(
        key,
      )
    ) {
      skipped.push(row)
      continue
    }
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  return groups
}

function definition(p, complete) {
  const names = (source) =>
    p.rows.filter((r) => r.source === source).map((r) => r.name)
  return {
    Law: p.law,
    Ownership: p.owns,
    Resolve: p.code?.resolve,
    Model: p.code?.model,
    Driver: p.code?.driver,
    Check: p.code?.check,
    Reach: p.code?.reached,
    Prediction: p.code?.predict,
    States: p.states,
    Measured: p.measured,
    Probes: p.probes,
    Calibrations: p.calibrations,
    Runs: p.runs,
    Enumeration: p.total,
    // A construction's sampled history can depend on the seed.
    Constructions: complete ? names('constructed') : undefined,
    'Fixed cases': complete ? names('fixed') : undefined,
  }
}

function reach(rows) {
  const draws = rows.filter(
    (r) =>
      r.source === 'generated' &&
      r.verdict?.kind !== 'input' &&
      r.verdict?.kind !== 'error',
  )
  return draws.length
    ? new Set(draws.flatMap((r) => r.reached ?? []))
    : undefined
}

export function review(before, after) {
  if (!before || !after || before.id !== after.id) return
  const complete =
    !before.error && !after.error && !before.limit && !after.limit
  const a = definition(before, complete)
  const b = definition(after, complete)
  const edited = Object.keys(b).filter((k) => difference(a[k], b[k]))
  const skippedBefore = [],
    skippedAfter = [],
    added = [],
    removed = [],
    notes = []
  const old = inputs(before.rows, skippedBefore)
  const current = inputs(after.rows, skippedAfter)
  const matches = new Map()
  const differences = new Map()
  let inputsOnly = false
  let clipped = false
  for (const key of new Set([...current.keys(), ...old.keys()])) {
    const prior = old.get(key) ?? []
    const next = current.get(key) ?? []
    if (prior.length > 1 || next.length > 1) {
      skippedBefore.push(...prior)
      skippedAfter.push(...next)
    } else if (!prior.length) added.push(next[0])
    else if (!next.length) removed.push(prior[0])
    else {
      const [x] = prior,
        [y] = next
      matches.set(y, x)
      if (x.verdict?.kind === 'input' || y.verdict?.kind === 'input') {
        inputsOnly = true
        continue
      }
      if (!clipped) clipped = JSON.stringify([x, y]).includes('… (clipped)')
      const delta = difference(x, y)
      if (delta) differences.set(y, delta)
    }
  }
  if (!complete) notes.push('One or both samples are incomplete.')
  if (skippedBefore.length || skippedAfter.length)
    notes.push(
      `Skipped ambiguous inputs (${skippedBefore.length} previous, ${skippedAfter.length} current).`,
    )
  if (inputsOnly)
    notes.push('Inputs-only rows have no driver results to compare.')
  if (clipped) notes.push('Clipped results can hide further changes.')
  const prior = reach(before.rows),
    next = reach(after.rows)
  return {
    edited,
    matched: matches.size,
    matches,
    differences,
    changed: [...differences.keys()],
    added,
    removed,
    skippedBefore,
    skippedAfter,
    notes,
    lost: prior && next ? [...prior].filter((s) => !next.has(s)) : [],
    gained: prior && next ? [...next].filter((s) => !prior.has(s)) : [],
  }
}
