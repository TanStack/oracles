// Read-only complete replacement of indexeddb.retirement-accepted-publication.
// RETIREMENT_AUDIT=1 retains the old row fold for a separate comparison.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
if (!process.argv[2])
  throw new Error('Usage: node compare-retirement.mjs <db-dir>')
const repository = fileURLToPath(new URL('../../../', import.meta.url))
const db = resolve(process.argv[2])
const output = mkdtempSync(join(tmpdir(), 'oracles-tla-retirement-'))
const oracle = join(
  db,
  'packages/db/tests/indexed-db/retirement-oracle.test.ts',
)
function dbHead() {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: db,
    encoding: 'utf8',
  })
  if (result.status !== 0) throw new Error('Cannot identify DB checkout commit')
  return result.stdout.trim()
}
const sourceCommit = dbHead()
function inputHashes() {
  return Object.fromEntries(
    [
      'review-evidence/deletion-tla/retirement_oracle.tla',
      'packages/db/tests/indexed-db/retirement-oracle.test.ts',
      'packages/db/tests/indexed-db/retirement-support.ts',
      'packages/db/tests/indexed-db/harness.ts',
    ].map((file) => [
      file,
      createHash('sha256')
        .update(readFileSync(join(db, file)))
        .digest('hex'),
    ]),
  )
}
const sourceHashes = inputHashes()
const audit = process.env.RETIREMENT_AUDIT === '1'
const test = join(output, 'retirement-compat.test.mjs')
const report = join(output, 'result.json')
const config = join(output, 'vitest.config.mjs')

// Keep the original public driver and input table. Only its comparisons move:
// native mode records actual values and never evaluates the old expected args.
function extract(source, ts, audit) {
  const parsed = ts.createSourceFile(
    'retirement.ts',
    source,
    ts.ScriptTarget.Latest,
    true,
  )
  const kept = []
  let driverFound = false,
    casesFound = false,
    modelFound = false
  for (const statement of parsed.statements) {
    if (ts.isImportDeclaration(statement)) {
      kept.push(statement.getText(parsed))
      continue
    }
    if (
      ts.isVariableStatement(statement) &&
      statement.declarationList.declarations.some(
        (decl) => decl.name.getText(parsed) === 'acceptedCells',
      )
    ) {
      kept.push(statement.getText(parsed))
      casesFound = true
      continue
    }
    if (!ts.isFunctionDeclaration(statement)) continue
    if (statement.name?.text === 'apply') {
      const text = statement.getText(parsed)
      const body = statement.body.getStart(parsed) - statement.getStart(parsed)
      kept.push(
        audit
          ? text.slice(0, body + 1) +
              ' legacyApplyCalls++;' +
              text.slice(body + 1)
          : text.slice(0, body) +
              '{ throw new Error("Native trace consulted the old row model") }',
      )
      modelFound = true
      continue
    }
    if (statement.name?.text !== 'acceptedBeforeSettlement') continue
    driverFound = true
    const edits = []
    let scalar = 0,
      closure = 0
    const visit = (node) => {
      if (ts.isCallExpression(node)) {
        const name = node.expression.getText(parsed)
        if (name === 'assertRows') {
          const [actual, expected, cut] = node.arguments
          edits.push({
            start: node.getStart(parsed),
            end: node.end,
            text: audit
              ? `globalThis.__tlaRetirementProbe.auditRows(${actual.getText(parsed)}, ${expected.getText(parsed)}, ${cut.getText(parsed)})`
              : `globalThis.__tlaRetirementProbe.rows(${actual.getText(parsed)}, ${cut.getText(parsed)})`,
          })
          return
        }
        if (name === 'closed') {
          const [collection, statuses] = node.arguments
          edits.push({
            start: node.getStart(parsed),
            end: node.end,
            text: `globalThis.__tlaRetirementProbe.closed(${collection.getText(parsed)}, ${statuses.getText(parsed)}, ${JSON.stringify(`closed connection ${++closure}`)})`,
          })
          return
        }
        if (
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'toBe' &&
          ts.isCallExpression(node.expression.expression) &&
          node.expression.expression.expression.getText(parsed) === 'expect'
        ) {
          const actual = node.expression.expression.arguments[0].getText(parsed)
          const label =
            scalar++ === 0
              ? 'caller after acceptance'
              : 'caller after settlement'
          edits.push({
            start: node.getStart(parsed),
            end: node.end,
            text: audit
              ? `globalThis.__tlaRetirementProbe.auditScalar(${JSON.stringify(label)}, ${actual}, ${node.arguments[0].getText(parsed)})`
              : `globalThis.__tlaRetirementProbe.scalar(${JSON.stringify(label)}, ${actual})`,
          })
          return
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(statement)
    if (scalar !== 2 || closure !== 2 || edits.length !== 9)
      throw new Error('Retirement observation inventory changed')
    let text = source.slice(statement.getStart(parsed), statement.end)
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
      const start = edit.start - statement.getStart(parsed),
        end = edit.end - statement.getStart(parsed)
      text = text.slice(0, start) + edit.text + text.slice(end)
    }
    kept.push(text)
  }
  if (!driverFound || !casesFound || !modelFound)
    throw new Error('Retirement extraction declarations moved')
  return (
    'let legacyApplyCalls = 0;\n' +
    kept.join('\n') +
    '\nexport { acceptedBeforeSettlement, acceptedCells };\nexport const getLegacyApplyCalls = () => legacyApplyCalls;'
  )
}
let source = readFileSync(
  new URL('./retirement.template.mjs', import.meta.url),
  'utf8',
)
for (const [token, value] of Object.entries({
  VITEST: join(repository, 'node_modules/vitest/dist/index.js'),
  TLA: join(repository, 'packages/oracles/dist/esm/tla.js'),
  ORACLE: oracle,
  HARNESS: join(db, 'packages/db/tests/indexed-db/harness.ts'),
  SUPPORT: join(db, 'packages/db/tests/indexed-db/retirement-support.ts'),
  SPEC: join(db, 'review-evidence/deletion-tla/retirement_oracle.tla'),
  PROTOTYPE: fileURLToPath(
    new URL('./AcceptedPublication.tla', import.meta.url),
  ),
  REPORT: report,
  DB_COMMIT: sourceCommit,
}))
  source = source.replaceAll(`'__${token}__'`, JSON.stringify(value))
writeFileSync(test, source)
writeFileSync(
  config,
  `import {createRequire} from 'node:module'
const ts=createRequire(import.meta.url)(${JSON.stringify(join(repository, 'node_modules/typescript/lib/typescript.js'))})
const extract=${extract.toString()}
export default {
 root:${JSON.stringify(join(repository, 'packages/oracles'))},
 plugins:[{name:'extract-retirement-driver',enforce:'pre',transform(source,id){if(id.split('?')[0]===${JSON.stringify(oracle)}) return {code:extract(source,ts,${audit}),map:null}}}],
 resolve:{alias:[{find:'@tanstack/db-ivm',replacement:${JSON.stringify(join(db, 'packages/db-ivm/src/index.ts'))}},{find:'@tanstack/oracles',replacement:${JSON.stringify(join(repository, 'packages/oracles/dist/esm/index.js'))}}]},
 test:{include:[${JSON.stringify(test)}],setupFiles:[${JSON.stringify(join(db, 'packages/db/tests/indexed-db/setup.ts'))}],environment:'node',maxWorkers:1,testTimeout:30000,coverage:{enabled:false}}
}`,
)
const run = spawnSync(
  process.execPath,
  [
    join(repository, 'node_modules/vitest/vitest.mjs'),
    'run',
    '--config',
    config,
  ],
  { cwd: repository, stdio: 'inherit' },
)
if (run.error) throw run.error
console.log('Probe artifacts: ' + output)
if (run.status !== 0) process.exit(run.status ?? 1)
if (
  dbHead() !== sourceCommit ||
  JSON.stringify(inputHashes()) !== JSON.stringify(sourceHashes)
)
  throw new Error(
    'DB checkout changed during the probe; rerun against a stable checkout',
  )
const result = {
  ...JSON.parse(readFileSync(report, 'utf8')),
  inputHashes: sourceHashes,
}
writeFileSync(report, JSON.stringify(result, null, 2) + '\n')
console.log(
  JSON.stringify({
    ...result,
    calibrations: result.calibrations.length,
    checkpointControls: result.checkpointControls.length,
    compatibilityControls: result.compatibilityControls.length,
    controls: result.controls.length,
    errors: result.errors.length,
  }),
)
