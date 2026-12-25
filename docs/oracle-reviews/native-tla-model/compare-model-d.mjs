// Read-only integration probe against an existing TanStack DB checkout.
// Build @tanstack/oracles, then run: node compare-model-d.mjs <db-dir>.
// MODEL_D_AUDIT=1 also compares the old TypeScript predictions.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

if (!process.argv[2])
  throw new Error('Usage: node compare-model-d.mjs <db-dir>')
const repository = fileURLToPath(new URL('../../../', import.meta.url))
const db = resolve(process.argv[2])
const output = mkdtempSync(join(tmpdir(), 'oracles-model-d-'))
const modelD = join(
  db,
  'packages/db/tests/query/includes-temporal-oracle.test.ts',
)
const vitest = join(repository, 'node_modules/vitest')
const report = join(output, 'compatibility.json')
const test = join(output, 'readiness-compat.test.mjs')
const config = join(output, 'vitest.config.mjs')
function disableLegacyPrediction(source, ts) {
  const remove = (startText, endText) => {
    const start = source.indexOf(startText)
    const end = source.indexOf(endText, start)
    if (start < 0 || end < 0)
      throw new Error('Legacy driver bookkeeping boundary moved')
    source = source.slice(0, start) + source.slice(end)
  }
  const write = '    recordLaggingSourceWrite(shape, facts, post)'
  if (!source.includes(write))
    throw new Error('Legacy row bookkeeping boundary moved')
  source = source.replace(write, '')
  remove(
    '  if (\n    facts.idsAtReadiness === undefined',
    '\n}\n\nfunction createLaggingSourceDriver',
  )
  remove(
    '        const { facts } = context',
    '        context.main.startRead()',
  )
  const names = new Set([
    'initiallyReady',
    'expectedLiveQueryObservation',
    'expectedReadObservation',
    'expectedEffectObservation',
    'postMatchesShape',
    'recordLaggingSourceWrite',
  ])
  const parsed = ts.createSourceFile(
    'model-d.ts',
    source,
    ts.ScriptTarget.Latest,
    true,
  )
  const bodies = []
  for (const statement of parsed.statements) {
    if (
      !ts.isFunctionDeclaration(statement) ||
      !names.has(statement.name?.text)
    )
      continue
    bodies.push({
      start: statement.body.getStart(parsed),
      end: statement.body.end,
      name: statement.name.text,
    })
  }
  if (bodies.length !== names.size)
    throw new Error('Legacy predictor declarations moved')
  for (const body of bodies.sort((a, b) => b.start - a.start))
    source =
      source.slice(0, body.start) +
      '{ throw new Error(' +
      JSON.stringify('Legacy TypeScript model invoked: ' + body.name) +
      ') }' +
      source.slice(body.end)
  return source
}

let source = readFileSync(
  new URL('./model-d-compat.template.mjs', import.meta.url),
  'utf8',
)
for (const [token, value] of Object.entries({
  VITEST: join(vitest, 'dist/index.js'),
  TLA: join(repository, 'packages/oracles/dist/esm/tla.js'),
  MODEL_D: modelD,
  MODEL_DIRECTORY: pathToFileURL(
    join(
      db,
      'docs/contributing/oracle-reviews/progressive-source-readiness-tla/',
    ),
  ).href,
  REPORT: report,
  PROTOTYPE_DIRECTORY: fileURLToPath(new URL('./', import.meta.url)),
}))
  source = source.replaceAll(`'__${token}__'`, JSON.stringify(value))
writeFileSync(test, source)
writeFileSync(
  config,
  `import { createRequire } from 'node:module'
const ts = createRequire(import.meta.url)(${JSON.stringify(join(repository, 'node_modules/typescript/lib/typescript.js'))})
const disableLegacyPrediction = ${disableLegacyPrediction.toString()}
export default {
  root: ${JSON.stringify(join(repository, 'packages/oracles'))},
  plugins: [{
    name: 'expose-existing-model-d-for-read-only-probe',
    enforce: 'pre',
    transform(source, id) {
      if (id.split('?')[0] !== ${JSON.stringify(modelD)}) return
      if (${process.env.MODEL_D_AUDIT !== '1'}) source = disableLegacyPrediction(source, ts)
      const stop = source.indexOf('const readinessLaw =')
      if (stop < 0) throw new Error('Model D extraction boundary moved')
      const statesStart = source.indexOf('        states: [', source.indexOf('includes-temporal.lagging-source'))
      const statesEnd = source.indexOf('\\n        ],', statesStart)
      if (statesStart < 0 || statesEnd < 0) throw new Error('Model D reach declarations moved')
      const requiredStates = source.slice(statesStart + '        states: '.length, statesEnd + '\\n        ]'.length)
      return {
        code: source.slice(0, stop) + source.slice(source.indexOf('    const consumers: Record<'), source.indexOf('    oracleProperty({', source.indexOf('    const consumers: Record<'))) + '\\nexport { createLaggingSourceDriver, laggingSourceProjection, cells };' + '\\nexport const requiredStates = ' + requiredStates + ';',
        map: null,
      }
    },
  }],
  resolve: { alias: [
    { find: '@tanstack/db-ivm', replacement: ${JSON.stringify(join(db, 'packages/db-ivm/src/index.ts'))} },
    { find: '@tanstack/oracles', replacement: ${JSON.stringify(join(repository, 'packages/oracles/dist/esm/index.js'))} },
  ] },
  test: {
    include: [${JSON.stringify(test)}], environment: 'node', maxWorkers: 1,
    testTimeout: 30000, coverage: { enabled: false },
  },
}`,
)
const run = spawnSync(
  process.execPath,
  [join(vitest, 'vitest.mjs'), 'run', '--config', config],
  {
    cwd: repository,
    stdio: 'inherit',
  },
)
if (run.error) throw run.error
console.log(`Probe artifacts: ${output}`)
if (run.status !== 0) process.exit(run.status ?? 1)
const result = JSON.parse(readFileSync(report, 'utf8'))
console.log(
  JSON.stringify({
    statistics: result.statistics,
    histories: result.histories,
    checkpoints: result.checkpoints,
    oldPredictions: result.oldPredictions,
    reachCounts: result.reachCounts,
    traceDigest: result.traceDigest,
    calibrationFields: result.calibrations.map((item) => item.field),
    compared: result.compared,
    mismatches: result.mismatches.length,
    errors: result.setupErrors.length,
  }),
)
