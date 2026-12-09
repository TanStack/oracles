import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { workflowErrors } from '../scripts/pr-shards.mjs'

describe(`the workflow's shard matrices`, () => {
  const workflow = readFileSync(
    new URL(`../../../.github/workflows/pr.yml`, import.meta.url),
    `utf8`,
  )

  test(`pr.yml runs every shard of every partition`, () => {
    expect(workflowErrors(workflow)).toEqual([])
  })

  test(`a checkout with CRLF line ends reads the same jobs`, () => {
    // Windows checks pr.yml out with CRLF: its jobs must still split apart.
    const crlf = workflow.replaceAll(`\r\n`, `\n`).replaceAll(`\n`, `\r\n`)
    expect(workflowErrors(crlf)).toEqual([])
  })

  test(`a matrix that misses shards, or a name that miscounts it, is an error`, () => {
    const jobOf = (matrix: string, count: number) =>
      [
        `jobs:`,
        `  framework:`,
        `    name: Framework (\${{ matrix.shard }}/${count})`,
        `    strategy:`,
        `      matrix:`,
        `        shard: [${matrix}]`,
        `    steps:`,
        `      - run: vitest -t "$(node scripts/pr-shards.mjs pattern oracle-framework "$SHARD")"`,
        ``,
      ].join(`\n`)
    const all = `1, 2, 3, 4, 5, 6, 7, 8, 9`
    expect(workflowErrors(jobOf(all, 9))).toEqual([])
    // Prettier wraps a long list onto the next line.
    expect(
      workflowErrors(
        jobOf(`\n          1, 2, 3, 4, 5,\n          6, 7, 8, 9`, 9),
      ),
    ).toEqual([])
    // A job that runs another suite on an extra entry.
    expect(workflowErrors(jobOf(`${all}, 10`, 10))).toEqual([])
    expect(workflowErrors(jobOf(`1, 2, 3, 4, 5, 6, 7`, 7))).toEqual([
      `framework: its matrix does not run shards 8, 9 of oracle-framework`,
    ])
    expect(workflowErrors(jobOf(all, 10))).toEqual([
      `framework: its name counts 10 jobs, and its matrix has 9`,
    ])
  })
})
