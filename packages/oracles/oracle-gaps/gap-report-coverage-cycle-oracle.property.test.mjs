/**
 * Coverage preserves evaluation of an ESM cycle whose imported peer calls a
 * hoisted export before that export's module body begins.
 *
 * ```js
 * import('./a.mjs') // → loads when b calls a's hoisted read during evaluation
 * import('./a.mjs') // → the same values and body entries with coverage enabled
 * ```
 *
 * For every cyclic graph in this grammar, recording body entry preserves
 * module evaluation and attributes calls to the original declaration. This
 * strengthens the clean-pass parity decision by Kyle Mathews (GitHub
 * KyleAMathews), 2026-12-21. A module-local globalThis must not capture the
 * recorder lookup, including before that binding initializes.
 *
 * The model follows ESM evaluation order: b starts, calls a's instantiated
 * function, then a starts. Source positions come from the renderer's span.
 * Both modules execute in a real isolated Node child, with the ordinary
 * mutation switch and an entry collector. No package runtime is mocked.
 * Limits are two-module cycles, empty exported bodies and one or two calls.
 * General ESM graph scheduling remains outside this bounded grammar.
 */
import { afterEach } from 'vitest'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ts from 'typescript-for-tanstack-oracles'
import { differs, oracleProperty, pass } from '../src/index.js'
import { instrument } from './schemata.mjs'

const children = new Set()
afterEach(() => {
  for (const child of children) child.kill()
  children.clear()
})
const engine = new URL('./mutation-switch.cjs', import.meta.url).href
const cases = [false, true].flatMap((shadow) =>
  [1, 2].flatMap((calls) =>
    ['read', 'open'].map((name) => ({ shadow, calls, name })),
  ),
)
function execute(file) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      [file],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        children.delete(child)
        if (error) reject(new Error(stderr || error.message))
        else {
          try {
            resolve(JSON.parse(stdout))
          } catch (error) {
            reject(error)
          }
        }
      },
    )
    children.add(child)
  })
}
oracleProperty({
  id: 'oracle-gaps.coverage-cycle',
  owns: ['oracle-gaps/schemata.mjs#instrument'],
  law: {
    statement:
      'For every cyclic module graph in the grammar, coverage preserves evaluation and records each entered declaration even when it is called before its module body initializes.',
    authority:
      'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21, coverage attribution and clean-pass parity.',
    limits:
      'Two real ESM modules, empty hoisted exports, module-local globalThis and one or two evaluation-time calls.',
  },
  histories: { enumerated: cases },
  model: ({ calls }) => ({
    plain: { values: Array(calls).fill(null), entries: [] },
    active: {
      values: Array(calls).fill(null),
      entries: [
        ['b.mjs', 'load', []],
        ...Array.from({ length: calls }, () => ['a.mjs', 'body', [17]]),
        ['a.mjs', 'load', []],
      ],
    },
  }),
  async driver({ shadow, calls, name }, observe) {
    const dir = mkdtempSync(join(tmpdir(), 'oracle-coverage-cycle-'))
    try {
      const source = `import './b.mjs';export {seen} from './b.mjs';${shadow ? 'const globalThis={};' : ''}export function ${name}(value){}`
      const bodyStart = source.indexOf('export function')
      const peer = `import {${name}} from './a.mjs';export const seen=[${Array(calls).fill(`${name}(17)`).join(',')}];`
      const result = {}
      for (const active of [false, true]) {
        const home = join(dir, active ? 'active' : 'plain')
        mkdirSync(home)
        for (const [file, text] of [
          ['a.mjs', source],
          ['b.mjs', peer],
        ]) {
          const emitted = instrument(
            ts,
            join(home, file),
            text,
            file,
            0,
            active ? [] : undefined,
          )
          writeFileSync(join(home, file), emitted.code)
        }
        writeFileSync(
          join(home, 'run.mjs'),
          `import engine from ${JSON.stringify(engine)};\nconst entries=[];globalThis.__oracleGaps=engine({active:null,hit(){},infect(){}});globalThis.__oracleEntry=(file,start,args)=>entries.push([file,start===-1?'load':start===${bodyStart}?'body':'wrong body',args]);\ntry{const {seen}=await import('./a.mjs');console.log(JSON.stringify({values:seen,entries}))}catch(error){console.log(JSON.stringify({error:error.name,message:error.message}))}`,
        )
        result[active ? 'active' : 'plain'] = await execute(
          join(home, 'run.mjs'),
        )
      }
      observe('cycle', result)
    } catch (error) {
      observe('cycle', { error: error.name, message: error.message })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_, trace, expected) =>
    differs('cycle', 'cyclic parity', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'lose early body entries',
      law: 'cyclic parity',
      history: { enumerated: 0 },
      corrupt: ([row]) => [
        {
          ...row,
          value: { ...row.value, active: { ...row.value.active, entries: [] } },
        },
      ],
    },
  ],
})
