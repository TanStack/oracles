// Read-only complete replacement experiment for both truncate-readiness laws.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
if (!process.argv[2])
  throw new Error('Usage: node compare-truncate.mjs <db-dir>')
const repository = fileURLToPath(new URL('../../../', import.meta.url))
const db = resolve(process.argv[2])
const output = mkdtempSync(join(tmpdir(), 'oracles-tla-truncate-'))
const oracle = join(db, 'packages/db/tests/truncate-readiness-oracle.test.ts')
const spec = join(db, 'review-evidence/cache-receipt-tla/ReceiptSettlement.tla')
const audit = process.env.TRUNCATE_AUDIT === '1'
const test = join(output, 'truncate-compat.test.mjs'),
  config = join(output, 'vitest.config.mjs'),
  report = join(output, 'result.json')
function dbHead() {
  const r = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: db,
    encoding: 'utf8',
  })
  if (r.status !== 0) throw new Error('Cannot identify DB commit')
  return r.stdout.trim()
}
function inputHashes() {
  return Object.fromEntries(
    [oracle, spec].map((file) => [
      file.slice(db.length + 1),
      createHash('sha256').update(readFileSync(file)).digest('hex'),
    ]),
  )
}
const sourceCommit = dbHead(),
  sourceHashes = inputHashes()

function extract(source, ts, audit) {
  const parsed = ts.createSourceFile(
    'truncate.ts',
    source,
    ts.ScriptTarget.Latest,
    true,
  )
  const predictors = new Set([
    'expectedReplacementStatus',
    'expectedLaterStatus',
    'expectReplacementStatus',
    'expectReentrantStatuses',
  ])
  const drivers = new Set(['runReplacementCell', 'runReentrantPair'])
  const variables = new Set([
    'intents',
    'cells',
    'failedRunCell',
    'reentrantPairs',
  ])
  const kept = [],
    found = new Set()
  for (const statement of parsed.statements) {
    if (
      ts.isImportDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement)
    ) {
      kept.push(statement.getText(parsed))
      continue
    }
    if (
      ts.isVariableStatement(statement) &&
      statement.declarationList.declarations.some((decl) =>
        variables.has(decl.name.getText(parsed)),
      )
    ) {
      kept.push(statement.getText(parsed))
      continue
    }
    if (!ts.isFunctionDeclaration(statement)) continue
    const name = statement.name?.text
    if (predictors.has(name)) {
      found.add(name)
      const text = statement.getText(parsed),
        body = statement.body.getStart(parsed) - statement.getStart(parsed)
      kept.push(
        audit
          ? text.slice(0, body + 1) +
              ` legacyCalls.${name}++;` +
              text.slice(body + 1)
          : text.slice(0, body) +
              `{ throw new Error(${JSON.stringify('Native trace consulted old TS predictor/checker ' + name)}) }`,
      )
      continue
    }
    if (!drivers.has(name)) continue
    found.add(name)
    const edits = []
    function replace(node, text) {
      edits.push({ start: node.getStart(parsed), end: node.end, text })
    }
    function visit(node) {
      if (
        !audit &&
        ts.isVariableStatement(node) &&
        node.declarationList.declarations.some(
          (decl) => decl.name.getText(parsed) === 'expectedStatus',
        )
      ) {
        replace(node, '')
        return
      }
      if (ts.isCallExpression(node)) {
        const called = node.expression.getText(parsed)
        if (called === 'expectReplacementStatus') {
          const args = node.arguments
            .slice(0, audit ? 4 : 3)
            .map((arg) => arg.getText(parsed))
            .join(', ')
          replace(
            node,
            `globalThis.__tlaTruncateProbe.${audit ? 'auditStatus' : 'status'}(${args})`,
          )
          return
        }
        if (called === 'expectReentrantStatuses') {
          const args = node.arguments
            .slice(0, audit ? 3 : 2)
            .map((arg) => arg.getText(parsed))
            .join(', ')
          replace(
            node,
            `globalThis.__tlaTruncateProbe.${audit ? 'auditReentrant' : 'reentrant'}(${args})`,
          )
          return
        }
        if (called === 'oracleAssertion') {
          const [cut, callback] = node.arguments
          const body = callback.body
          if (
            !ts.isArrowFunction(callback) ||
            !ts.isCallExpression(body) ||
            !ts.isPropertyAccessExpression(body.expression) ||
            !ts.isCallExpression(body.expression.expression)
          )
            throw new Error('Truncate assertion shape moved')
          const key = ts.isStringLiteralLike(cut) ? cut.text : undefined
          const field = {
            'replacement rows': 'rows',
            'held optimistic row': 'optimisticValue',
            'settled status': 'status',
            'later replacement rows': 'size',
            'reentrant batch rows': 'keys',
          }[key]
          if (!field) throw new Error('Unknown truncate observation ' + key)
          const actual = body.expression.expression.arguments[0].getText(parsed)
          replace(
            node,
            `globalThis.__tlaTruncateProbe.${audit ? 'auditField' : 'field'}(${cut.getText(parsed)}, {${field}: ${actual}}${audit ? ', () => ' + node.getText(parsed) : ''})`,
          )
          return
        }
        if (
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'toBe' &&
          ts.isCallExpression(node.expression.expression) &&
          node.expression.expression.expression.getText(parsed) === 'expect'
        ) {
          const actual = node.expression.expression.arguments[0].getText(parsed)
          if (actual !== 'entered')
            throw new Error('New untracked truncate scalar assertion')
          replace(
            node,
            `globalThis.__tlaTruncateProbe.${audit ? 'auditField' : 'field'}('reentrant entry', {entered: ${actual}}${audit ? ', () => ' + node.getText(parsed) : ''})`,
          )
          return
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(statement)
    let text = source.slice(statement.getStart(parsed), statement.end)
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
      const at = statement.getStart(parsed)
      text =
        text.slice(0, edit.start - at) + edit.text + text.slice(edit.end - at)
    }
    if (!audit) {
      const check = ts.createSourceFile(
        'native.ts',
        text,
        ts.ScriptTarget.Latest,
        true,
      )
      function ensure(node) {
        if (
          ts.isCallExpression(node) &&
          ['expect', 'oracleAssertion', ...predictors].includes(
            node.expression.getText(check),
          )
        )
          throw new Error('Unconverted expected-answer call in native driver')
        ts.forEachChild(node, ensure)
      }
      ensure(check)
    }
    kept.push(text)
  }
  if (found.size !== predictors.size + drivers.size)
    throw new Error('Truncate declarations moved')
  return (
    'const legacyCalls = ' +
    JSON.stringify(
      Object.fromEntries([...predictors].map((name) => [name, 0])),
    ) +
    ';\n' +
    kept.join('\n') +
    '\nexport { cells, reentrantPairs, failedRunCell, runReplacementCell, runReentrantPair, expectReplacementStatus, expectReentrantStatuses };\nexport const getLegacyCalls = () => ({...legacyCalls});'
  )
}
let source = readFileSync(
  new URL('./truncate.template.mjs', import.meta.url),
  'utf8',
)
for (const [token, value] of Object.entries({
  VITEST: join(repository, 'node_modules/vitest/dist/index.js'),
  TLA: join(repository, 'packages/oracles/dist/esm/tla.js'),
  ORACLE: oracle,
  SPEC: spec,
  PROTOTYPE: fileURLToPath(
    new URL('./TruncateObservations.tla', import.meta.url),
  ),
  REPORT: report,
  DB_COMMIT: sourceCommit,
}))
  source = source.replaceAll(`'__${token}__'`, JSON.stringify(value))
writeFileSync(test, source)
writeFileSync(
  config,
  `import {createRequire}from'node:module'
const ts=createRequire(import.meta.url)(${JSON.stringify(join(repository, 'node_modules/typescript/lib/typescript.js'))})
const extract=${extract.toString()}
export default {root:${JSON.stringify(join(repository, 'packages/oracles'))},plugins:[{name:'extract-truncate-driver',enforce:'pre',transform(source,id){if(id.split('?')[0]===${JSON.stringify(oracle)})return{code:extract(source,ts,${audit}),map:null}}}],resolve:{alias:[{find:'@tanstack/db-ivm',replacement:${JSON.stringify(join(db, 'packages/db-ivm/src/index.ts'))}},{find:'@tanstack/oracles',replacement:${JSON.stringify(join(repository, 'packages/oracles/dist/esm/index.js'))}}]},test:{include:[${JSON.stringify(test)}],environment:'node',maxWorkers:1,testTimeout:30000,coverage:{enabled:false}}}`,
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
  throw new Error('DB checkout changed during the run')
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
    originalControls: result.originalControls.length,
    formalControls: result.formalControls.length,
    errors: result.errors.length,
  }),
)
