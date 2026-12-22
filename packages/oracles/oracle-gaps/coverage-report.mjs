// The join key is a function in a specific file of this build. Export
// spellings and overloads can share it. Neither is a runtime observation.
const bodyOf = ({ file, start }) => file + ':' + start

// Only request finite cases for instrumentable, named parameters. Read a
// field once even when several exported routes describe the same body.
export function coverageFields(inventory, sites) {
  const parameters = new Map(
    sites.map((site) => [bodyOf(site), site.parameters]),
  )
  const fields = {}
  for (const { operations } of inventory.entries) {
    for (const op of operations) {
      const id = bodyOf(op)
      if (!op.implementation || !parameters.has(id)) continue
      for (const [index, param] of op.parameters.entries()) {
        if (!parameters.get(id)[index]) continue
        for (const { path, values, optional } of param.cases) {
          if (!values.length) continue
          const rows = (fields[id] ??= [])
          let row = rows.find((r) => r.index === index && r.path[0] === path[0])
          if (!row) {
            row = { index, path, values: [] }
            rows.push(row)
          }
          // A bound parameter does not distinguish an omitted argument from
          // explicit undefined. Own option fields do retain this distinction.
          const candidates =
            optional && path.length ? [...values, 'absent'] : values
          for (const v of candidates)
            if (!row.values.includes(v)) row.values.push(v)
        }
      }
    }
  }
  return fields
}

export function coverageReport({ inventory, sites, fields, rows, leftOut }) {
  const bodies = new Map(
    sites.map((site) => {
      const id = bodyOf(site)
      return [
        id,
        {
          ...site,
          id,
          phases: {},
          fields: (fields[id] ?? []).map((f) => ({
            ...f,
            unseen: [...f.values],
            unseenInActions: [...f.values],
          })),
        },
      ]
    }),
  )
  const tests = []
  const loaded = new Set()
  for (const [key, { coverage }] of rows) {
    if (!coverage) continue
    for (const file of coverage.loaded) loaded.add(file)
    if (!coverage.histories) continue
    const excluded = leftOut.has(key) || leftOut.has(key.split(' > ')[0])
    tests.push({ key, ...coverage, excluded })
    if (excluded) continue
    for (const e of coverage.events) {
      const body = bodies.get(e.body)
      if (!body) continue
      if (e.kind === 'entry') {
        body.phases[e.phase] = (body.phases[e.phase] ?? 0) + e.hits
      } else {
        // Only entries and argument observations carry a body.
        const field = body.fields.find(
          (f) => f.index === e.index && f.path[0] === e.path[0],
        )
        field.unseen = field.unseen.filter((v) => v !== e.value)
        if (e.phase === 'action')
          field.unseenInActions = field.unseenInActions.filter(
            (v) => v !== e.value,
          )
      }
    }
  }
  const entries = inventory.entries.map((entry) => ({
    ...entry,
    operations: entry.operations.map((op) => {
      const body = bodyOf(op)
      return op.implementation && bodies.has(body) ? { ...op, body } : op
    }),
  }))
  for (const body of bodies.values()) body.loaded = loaded.has(body.file)
  return { ...inventory, entries, bodies: [...bodies.values()], tests }
}

// Only the first ordinary pass supplies reach evidence. A second pass and
// mutant copies must not add driver runs or overwrite that evidence.
export const coverageForPass = (pass, fields) =>
  pass === 1 ? fields : undefined

// One clean pass is provisional; a failed or unstable baseline is too.
export const coverageProvisional = ({ noMutants, failed, nondeterministic }) =>
  noMutants || failed > 0 || nondeterministic > 0

// Keep the report's public metadata beside the body/test reduction. The CLI
// supplies the build token; its representation is opaque to this boundary.
export function coverageDocument(report, metadata) {
  const {
    options,
    judgedOnly,
    failed,
    failing = new Map(),
    nondeterministic,
    sources,
    build,
    mutants,
  } = metadata
  return {
    version: 1,
    provisional: coverageProvisional({
      noMutants: options.noMutants,
      failed: failed + failing.size,
      nondeterministic,
    }),
    partial:
      !!judgedOnly ||
      options.sources !== undefined ||
      options.only !== undefined ||
      options.sample !== undefined,
    sources,
    build,
    sites: mutants.map(({ number, source, line, operator }) => ({
      number,
      source,
      line,
      operator,
    })),
    ...coverageReport({
      ...report,
      leftOut: new Set([...report.leftOut, ...[...failing.values()].flat()]),
    }),
  }
}
