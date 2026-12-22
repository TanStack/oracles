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
  return {
    constructed,
    fixed,
    calibrations,
    states,
    measured,
    runs: part === 0 ? source.runs : 0,
  }
}

// Inventory order is not a filesystem promise. Every file independently
// derives the same assignment from the complete set of actual wrapper names.
export function frameworkFilePartition(files, file) {
  if (new Set(files).size !== files.length)
    throw new Error('duplicate framework file')
  const ordered = [...files].sort()
  const direct = ordered.indexOf(file)
  // The gap runner gives its receiving copy a prefix and retains the
  // original basename. A copied module keeps its original authored share.
  const part =
    direct < 0
      ? ordered.indexOf(file.replace(/^\.oracle-gaps-[0-9]+-[0-9]+-/, ''))
      : direct
  if (part < 0) throw new Error('unlisted framework file')
  return { part, parts: ordered.length }
}

// The registration adapter has one policy result: original options with the
// selected authored inputs and one share of the generated run budget.
export function partitionFrameworkOptions(options, part, parts) {
  const source = options.histories
  const constructed = source.constructed ?? []
  const fixed = source.fixed ?? []
  const calibrations = options.calibrations ?? []
  const names = (states) =>
    (states ?? []).map((state) =>
      typeof state === 'string' ? state : state.name,
    )
  const selected = selectFrameworkPartition(
    {
      constructed,
      fixed,
      calibrations,
      runs: source.runs,
      states: names(source.states),
      measured: names(source.measured),
    },
    part,
    parts,
  )
  return {
    ...options,
    histories: {
      ...source,
      runs: selected.runs,
      constructed: selected.constructed.map((index) => constructed[index]),
      fixed: selected.fixed.map((index) => fixed[index]),
      states: selected.states,
      measured: selected.measured,
    },
    calibrations: selected.calibrations.map((index) => calibrations[index]),
  }
}
