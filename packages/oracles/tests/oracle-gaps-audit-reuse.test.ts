// The reuse audit's option (`--audit-reuse <fraction>`; maintainer request,
// 2026-12-09): a fraction above 0 and at most 1 of the mutants that stored
// runs judged is judged again from fresh runs (check.mjs, evaluateGroup).
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { parseArgs } from '../oracle-gaps/args.mjs'

const dir = realpathSync(mkdtempSync(join(tmpdir(), `gap-audit-`)))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
mkdirSync(join(dir, `src`))
writeFileSync(join(dir, `package.json`), `{"name":"p"}\n`)
writeFileSync(join(dir, `src`, `x.ts`), `export const x = 1\n`)
const base = [
  `--package`,
  dir,
  `--source`,
  `src/x.ts`,
  `--out`,
  join(dir, `out`),
]
const refusalOf = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    return (error as Error).message
  }
  return undefined
}

describe(`--audit-reuse`, () => {
  test(`is off unless given`, () => {
    expect(parseArgs(base).auditReuse).toBeUndefined()
  })

  test(`takes a fraction above 0 and at most 1`, () => {
    for (const [value, fraction] of [
      [`1`, 1],
      [`1.0`, 1],
      [`0.1`, 0.1],
      [`.5`, 0.5],
      [`0.05`, 0.05],
    ] as const)
      expect(parseArgs([...base, `--audit-reuse`, value]).auditReuse).toBe(
        fraction,
      )
    expect(parseArgs([...base, `--audit-reuse=0.25`]).auditReuse).toBe(0.25)
  })

  test(`refuses a value that is no such fraction`, () => {
    for (const value of [`0`, `0.0`, `2`, `1.5`, `-1`, `abc`, `1e-1`])
      expect(
        refusalOf(() => parseArgs([...base, `--audit-reuse`, value])),
      ).toBe(
        `--audit-reuse must be a fraction above 0 and at most 1, not "${value}"`,
      )
    expect(refusalOf(() => parseArgs([...base, `--audit-reuse`]))).toBe(
      `--audit-reuse has no value`,
    )
  })
})
