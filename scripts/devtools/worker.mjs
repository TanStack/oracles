// One disposable process per file. Resolve the runner and its peers from the
// *target*, even when this checkout uses a different Vitest major.
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

const settings = JSON.parse(process.argv[2])
const root = process.cwd()
const project = createRequire(join(root, 'package.json'))
const { startVitest } = await import(
  pathToFileURL(project.resolve('vitest/node'))
)
const slash = (p) => p.replaceAll('\\', '/')
const entry = slash(project.resolve('@tanstack/oracles/package.json')).replace(
  /package\.json$/,
  'dist/esm/index.js',
)
const implementation = entry.replace(/index\.js$/, 'oracle-property.js')
const virtual = slash(join(root, '__tanstack_oracle_preview__.mjs'))
// Register every preview to preserve nested suites. Vitest reports an
// empty-suite error if we drop the unselected registrations up front.
const task = '[oracles preview] '
const testNamePattern =
  settings.only === undefined
    ? /\[oracles preview\] /
    : new RegExp(RegExp.escape(task + settings.only) + '$')
const plugin = {
  name: 'oracles-local-preview',
  enforce: 'pre',
  resolveId(id) {
    if (
      id === '@tanstack/oracles' ||
      id === virtual ||
      id === '/__tanstack_oracle_preview__.mjs'
    )
      return virtual
  },
  load(id) {
    if (id !== virtual) return
    // Register a separate exploration task. No ordinary campaign, mutants,
    // shrink retries or calibrations are mixed into these samples.
    return `
     export * from ${JSON.stringify(entry)}
     import {runOne,fc,buildBases} from ${JSON.stringify(implementation)}
     import {it} from 'vitest'
     ${readFileSync(fileURLToPath(new URL('./sample.mjs', import.meta.url)), 'utf8')}
     const settings=${JSON.stringify(settings)}
     const ids=new Set()
     export function oracleProperty(options) {
       if(ids.has(options.id))throw new Error('Duplicate preview property id: '+options.id)
       ids.add(options.id)
       it(${JSON.stringify(task)}+options.id,async()=>{
         await preview(options,settings,{runOne,fc,buildBases})
       },60000)
     }`
  },
  transform(code, id) {
    // The only private API bridge. Reuse the real observation guard, clock,
    // probe agreement and judge. Never write back to node_modules.
    if (slash(id) === implementation)
      return code + '\nexport {runOne,fc,buildBases};'
  },
}

const ctx = await startVitest(
  'test',
  [settings.file],
  {
    watch: false,
    cache: false,
    fsModuleCache: false,
    coverage: { enabled: false },
    typecheck: { enabled: false },
    testNamePattern,
    maxWorkers: 1,
    server: { deps: { inline: ['@tanstack/oracles'] } },
  },
  { plugins: [plugin] },
)
await ctx.close()
