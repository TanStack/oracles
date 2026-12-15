// Run from the repository root after building @tanstack/oracles.
// Uses a unique OS temp fixture and leaves its reports for inspection.
import { mkdirSync, writeFileSync, symlinkSync, readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import ts from '../../packages/oracles/node_modules/typescript-for-tanstack-oracles/lib/typescript.js'
import { instrument } from '../../packages/oracles/oracle-gaps/schemata.mjs'
const dir = mkdtempSync(join(tmpdir(), 'oracle-370-integration-'))
mkdirSync(dir + '/node_modules/@tanstack', { recursive: true })
for (const name of ['vitest', 'fast-check'])
  symlinkSync(
    resolve('packages/oracles/node_modules', name),
    dir + '/node_modules/' + name,
    'dir',
  )
symlinkSync(
  resolve('packages/oracles'),
  dir + '/node_modules/@tanstack/oracles',
  'dir',
)
writeFileSync(
  dir + '/package.json',
  JSON.stringify({ name: 'issue-370-fixture', type: 'module' }),
)
const source =
  'export function valid(month,day) { const d = new Date(Date.UTC(2026,month-1,day)); return d.getUTCFullYear() === 2026 && d.getUTCMonth() === month-1 && d.getUTCDate() === day }'
writeFileSync(dir + '/date.mjs', source)
writeFileSync(
  dir + '/vitest.config.mjs',
  `export default {test:{include:['*.oracle.property.test.mjs'],maxWorkers:1}}`,
)
writeFileSync(
  dir + '/date.oracle.property.test.mjs',
  `import {oracleProperty,differs,pass} from '@tanstack/oracles';
import {valid} from './date.mjs';
oracleProperty({id:'issue-370-date',owns:['date.mjs#valid'],law:{statement:'For every January day in this domain, validation accepts exactly the integers from 1 through 31.',authority:'Gregorian January has 31 days; issue #370 validator witness.',limits:'January 2026, overflow month 13 and integer days 0 through 33.'},histories:{enumerated:[0,1,28,29,30,31,32,33].map(day=>({month:1,day})).concat([{month:13,day:1}])},model:h=>h.month===1&&h.day>0&&h.day<32,driver:(h,observe)=>observe('validated',valid(h.month,h.day)),check:(_h,trace,expected)=>differs('validated','valid date',trace.find(r=>r.checkpoint==='validated')?.value,expected)??pass,calibrations:[{name:'accept overflow',history:{enumerated:6},law:'valid date',corrupt:trace=>trace.map(r=>({...r,value:true}))}]});`,
)
const ids = instrument(ts, dir + '/date.mjs', source, 'date.mjs')
  .mutants.filter((m) => m.original === '&&')
  .map((m) => m.id)
const cli = resolve('packages/oracles/oracle-gaps/index.mjs')
const common = [
  cli,
  '--package',
  dir,
  '--source',
  'date.mjs',
  '--only',
  ids.join(','),
  '--contexts',
  '1',
  '--seed',
  '1',
]
const outcomes = []
try {
  for (const [name, extra] of [
    ['cold', ['--no-store']],
    ['warm-first', ['--daemon']],
    ['warm-reused', ['--daemon']],
  ]) {
    const out = dir + '/' + name
    const result = spawnSync(
      process.execPath,
      [...common, ...extra, '--out', out],
      { stdio: 'inherit', timeout: 120000 },
    )
    if (result.status !== 0) throw Error(name + ' failed: ' + result.status)
    const report = JSON.parse(readFileSync(out + '/results.json', 'utf8'))
    if (
      report.provisional ||
      report.baseline.some((b) => b.failed) ||
      report.results.length !== 2 ||
      report.results.some((r) => r.outcome !== 'killed')
    )
      throw Error(name + ' did not kill both logical swaps')
    outcomes.push({
      name,
      results: report.results.map((r) => ({
        id: r.id,
        outcome: r.outcome,
        laws: r.laws,
      })),
      evidence: report.evidence,
    })
  }
  writeFileSync(
    dir + '/integration-results.json',
    JSON.stringify(outcomes, null, 2),
  )
  console.log('ARTIFACTS', dir)
  console.log('INTEGRATION_PASS', JSON.stringify(outcomes))
} finally {
  spawnSync(process.execPath, [cli, '--package', dir, '--stop-daemon'], {
    stdio: 'inherit',
    timeout: 30000,
  })
}
