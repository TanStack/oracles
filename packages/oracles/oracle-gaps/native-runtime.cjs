// Telemetry-only bootstrap. Importing it installs no native module hooks.
// Selected runtime copies can therefore bind their owning scope in a loader
// thread or a fresh worker without installing a second loader recursively.
const { appendFileSync, writeFileSync } = require('node:fs')
const mutationSwitch = require('./mutation-switch.cjs')
function scopesOf() {
  return (globalThis.__oracleGapsChildScopes ??= new Map())
}
function contextFor(manifest = process.env.ORACLE_GAPS_CHILD_SCHEMATA) {
  if (
    !manifest ||
    manifest !== process.env.ORACLE_GAPS_CHILD_SCHEMATA ||
    !process.env.ORACLE_GAPS_CHILD_WRITES
  )
    return scopesOf().get(manifest)?.context
  return {
    manifest,
    log: process.env.ORACLE_GAPS_CHILD_WRITES,
    active: JSON.parse(process.env.ORACLE_GAPS_CHILD_MUTANT ?? 'null'),
    task: process.env.ORACLE_GAPS_CHILD_TEST ?? null,
    probes: JSON.parse(process.env.ORACLE_GAPS_CHILD_PROBES ?? '[]'),
    // Preserve Infinity/NaN spellings when this context crosses a source
    // boundary; JSON would turn numeric non-finite values into null.
    budget:
      process.env.ORACLE_GAPS_CHILD_BUDGET ?? `${Number.MAX_SAFE_INTEGER}`,
  }
}
function scopeFor(context) {
  const scopes = scopesOf()
  const identity = JSON.stringify([
    context.log,
    context.active,
    context.task,
    context.probes,
    context.budget,
  ])
  const previous = scopes.get(context.manifest)
  if (previous?.identity === identity) return previous
  const { active, task, log, manifest } = context
  const budget = Number(context.budget)
  const seen = new Set()
  const probes = new Set(context.probes)
  let calls = 0
  let total = 0
  let lost = false
  const put = (event) => {
    if (lost) return
    try {
      appendFileSync(log, `${JSON.stringify(['M', task, ...event])}\n`)
      return true
    } catch {
      // Telemetry must not change the child's result (child-writes.mjs).
      lost = true
      try {
        writeFileSync(`${log}.lost`, ``)
      } catch {
        /* No writable marker either. */
      }
    }
  }
  const once = (kind, id, value) => {
    const key = `${kind}:${id}:${value}`
    if (seen.has(key)) return
    seen.add(key)
    put([kind, id, value])
  }
  const flush = () => {
    if (!calls) return
    put(['calls', calls])
    calls = 0
  }
  const runtime = mutationSwitch({
    active,
    hit(id) {
      if (!probes.has(id)) {
        calls++
        total++
      }
      if (total > budget) {
        if (put([`cut`])) process.exit(86)
      }
      once('hit', id)
      if (calls >= 1024) flush()
    },
    infect(id) {
      once('infect', id)
    },
    outcome(id, value) {
      once('outcome', id, value)
    },
  })
  const scope = { runtime, identity, context }
  scopes.set(manifest, scope)
  process.on('exit', flush)
  return scope
}
function scopeForManifest(manifest) {
  const context = contextFor(manifest)
  if (!context) throw new Error(`No native runtime context for ${manifest}`)
  return scopeFor(context)
}
module.exports = { contextFor, scopeFor, scopeForManifest }
