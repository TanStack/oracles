// Registration partitions share the complete grammar, model and check. Only
// the authored histories and their bound calibrations move between files.
export function selectFrameworkPartition(source, part, parts) {
  if (
    !Number.isInteger(parts) ||
    parts < 1 ||
    !Number.isInteger(part) ||
    part < 0 ||
    part >= parts
  )
    throw new Error('invalid framework partition')
  const select = (items) =>
    items.flatMap((_, index) => (index % parts === part ? [index] : []))
  const constructed = select(source.constructed)
  const fixed = select(source.fixed)
  const selected = new Set(
    constructed.flatMap((index) => source.constructed[index].enters),
  )
  const required = new Set(source.states)
  const states = source.states.filter((state) => selected.has(state))
  const measured = [
    ...source.measured,
    ...source.states.filter((state) => !selected.has(state)),
  ]
  const calibrations = source.calibrations.flatMap(({ history }, index) => {
    if (history === undefined) return part === 0 ? [index] : []
    const kind = 'constructed' in history ? 'constructed' : 'fixed'
    const at = source[kind].findIndex(({ name }) => name === history[kind])
    if (at < 0) throw new Error('calibration selects no framework history')
    return at % parts === part ? [index] : []
  })
  // A required state without a construction is still a registration defect;
  // partitioning must not silently turn it into a measured state everywhere.
  if (
    source.states.some(
      (state) =>
        !source.constructed.some(({ enters }) => enters.includes(state)),
    )
  )
    throw new Error('required framework state has no construction')
  if (
    source.constructed.some(({ enters }) =>
      enters.some((state) => !required.has(state)),
    )
  )
    throw new Error(
      'framework construction enters an undeclared required state',
    )
  return { constructed, fixed, calibrations, states, measured }
}
