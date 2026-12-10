// A loaded module's key by its code (code-key.mjs; maintainer request,
// 2026-12-09: a cached kill must stay valid, and need not keep the evidence
// text): comments and formatting do not change the key, and anything that
// changes what runs does.
import { describe, expect, test } from 'vitest'
import { cliTypeScript } from '../oracle-gaps/analysis.mjs'
import { codeKey, isCodePath } from '../oracle-gaps/code-key.mjs'

const ts = cliTypeScript()
// The tags are joined at run time: Vitest reads an environment pragma from
// anywhere in a test file's text, this file's own included.
const at = (tag: string) => `@${tag}`
const key = (text: string, path = `/p/src/a.ts`) => codeKey(ts, path, text)

describe(`a module's code key`, () => {
  test(`is the same after a comment or a reformat`, () => {
    const base = `export function f(x: number) {\n  if (x > 4) return 'big'\n  return \`n=\${x}\`\n}\n`
    expect(key(base)).toBeDefined()
    expect(
      key(
        `/** f's doc, edited */\nexport function f(x: number) { // why\n  if (x > 4)\n    return 'big' /* note */\n\n  return \`n=\${x}\`\n}\n// trailing\n`,
      ),
    ).toBe(key(base))
  })

  test(`changes with a string's, a template's, a regular expression's or JSX text's characters`, () => {
    expect(key(`export const s = 'a b'\n`)).not.toBe(
      key(`export const s = 'a  b'\n`),
    )
    expect(key('export const t = `a ${1} b`\n')).not.toBe(
      key('export const t = `a ${1}  b`\n'),
    )
    expect(key(`export const r = / a /\n`)).not.toBe(
      key(`export const r = /a/\n`),
    )
    expect(key(`export const n = 16\n`)).not.toBe(key(`export const n = 17\n`))
    // The printer writes a literal by its value: one value, one key.
    expect(key(`export const n = 0x10\n`)).toBe(key(`export const n = 16\n`))
    expect(key(`export const q = 'a'\n`)).toBe(key(`export const q = "a"\n`))
    const jsx = (text: string) =>
      key(`export const e = <p>${text}</p>\n`, `/p/src/a.tsx`)
    expect(jsx(`a b`)).toBeDefined()
    expect(jsx(`a b`)).not.toBe(jsx(`a  b`))
  })

  test(`changes where a line break inserts a semicolon`, () => {
    expect(
      key(`export function f(x) {\n  return\n  x\n}\n`, `/p/src/a.js`),
    ).not.toBe(key(`export function f(x) {\n  return x\n}\n`, `/p/src/a.js`))
  })

  test(`keeps the comments that change what runs`, () => {
    const body = `import { test } from 'vitest'\ntest('t', () => {})\n`
    const env = (pragma: string) =>
      key(`${pragma}\n${body}`, `/p/tests/a.test.ts`)
    expect(env(`// ${at(`vitest-environment`)} jsdom`)).not.toBe(env(``))
    expect(env(`// ${at(`vitest-environment`)} jsdom`)).not.toBe(
      env(`// ${at(`vitest-environment`)} node`),
    )
    expect(env(`/** ${at(`jest-environment`)} jsdom */`)).not.toBe(env(``))
    expect(env(`// ${at(`vitest-environment-options`)} {"url":"x"}`)).not.toBe(
      env(``),
    )
    const tsx = (pragma: string) =>
      key(`${pragma}\nexport const e = <p />\n`, `/p/src/a.tsx`)
    expect(tsx(`/** @jsx h */`)).not.toBe(tsx(``))
    expect(tsx(`/** @jsxImportSource preact */`)).not.toBe(tsx(``))
    const dynamic = (comment: string) =>
      key(`export const m = (x) => import(${comment}x)\n`)
    expect(dynamic(`/* @vite-ignore */ `)).not.toBe(dynamic(``))
  })

  test(`is undefined for a text that does not parse`, () => {
    expect(key(`export const = 1\n`)).toBeUndefined()
  })

  test(`is for a JS or TS file outside node_modules`, () => {
    for (const path of [
      `/p/src/a.ts`,
      `/p/a.mts`,
      `/p/a.cjs`,
      `/p/a.jsx`,
      `/p/tests/a.test.tsx`,
    ])
      expect(isCodePath(path)).toBe(true)
    for (const path of [
      `/p/node_modules/x/a.js`,
      `/p/a.json`,
      `/p/a.svelte`,
      `/p/a.d.ts.map`,
    ])
      expect(isCodePath(path)).toBe(false)
  })
})
