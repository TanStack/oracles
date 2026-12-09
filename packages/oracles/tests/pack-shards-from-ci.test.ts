import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import {
  calibrationOf,
  limitMs,
  packPartition,
  targetMs,
} from '../scripts/pack-shards-from-ci.mjs'
import { unrunPartitions, workflowErrors } from '../scripts/pr-shards.mjs'

const select = `random seed: `
const minutes = (count: number) => count * 60 * 1000

// One measured CI job: its tests' times by name (without the partition's
// prefix) and its Vitest duration.
interface JobOptions {
  vitestMs?: number
  conclusion?: string
  failed?: Array<string>
}

function job(
  run: number,
  tests: Record<string, number | null>,
  { vitestMs, conclusion = `success`, failed = [] }: JobOptions = {},
) {
  const named = Object.fromEntries(
    Object.entries(tests).map(([name, ms]) => [`${select}${name}`, ms]),
  )
  const sum = Object.values(tests).reduce<number>((a, ms) => a + (ms ?? 0), 0)
  return {
    run,
    name: `job of run ${run}`,
    conclusion,
    overheadMs: 20_000,
    wallMs: 20_000 + (vitestMs ?? sum),
    vitestMs: vitestMs ?? sum,
    tests: named,
    failed: failed.map((name) => `${select}${name}`),
  }
}

describe(`the CI shard packer`, () => {
  test(`a test predicted past the target by itself gets a shard of its own, and the pack ends`, () => {
    // Before, the packer added shards while any job was predicted past the
    // target, so one such test made it add shards until it overflowed the
    // stack.
    const weights = new Map([
      [`heavy`, minutes(9.5)],
      [`a`, minutes(2)],
      [`b`, minutes(2)],
      [`c`, minutes(2)],
    ])
    const packed = packPartition(weights, {
      floor: 1,
      overheadMs: 0,
      factor: 1,
    })
    expect(packed.shards.map((shard) => shard.names)).toEqual([
      [`heavy`],
      [`a`, `b`, `c`],
    ])
    expect(packed.alone).toEqual([{ name: `heavy`, predictedMs: minutes(9.5) }])
    expect(Math.max(...packed.predictedMs)).toBeLessThan(limitMs)
  })

  test(`every job of two tests or more is predicted under the target`, () => {
    const weights = new Map(
      Array.from({ length: 40 }, (_, index) => [
        `t${index}`,
        minutes(0.5 + (index % 5)),
      ]),
    )
    const packed = packPartition(weights, {
      floor: 2,
      overheadMs: 30_000,
      factor: 1.4,
    })
    packed.shards.forEach((shard, index) => {
      if (shard.names.length > 1)
        expect(packed.predictedMs[index]).toBeLessThanOrEqual(targetMs)
    })
    expect(packed.shards.flatMap((shard) => shard.names).sort()).toEqual(
      [...weights.keys()].sort(),
    )
  })

  test(`a floor above the test count packs no empty shard`, () => {
    const packed = packPartition(new Map([[`only`, minutes(1)]]), {
      floor: 3,
      overheadMs: 0,
      factor: 1,
    })
    expect(packed.shards.map((shard) => shard.names)).toEqual([[`only`]])
  })

  test(`the calibration factor scales the tests' time, so more shards are packed`, () => {
    const weights = new Map(
      Array.from({ length: 12 }, (_, index) => [`t${index}`, minutes(2)]),
    )
    const plain = packPartition(weights, {
      floor: 1,
      overheadMs: 0,
      factor: 1,
    })
    const calibrated = packPartition(weights, {
      floor: 1,
      overheadMs: 0,
      factor: 1.5,
    })
    expect(plain.count).toBe(3)
    expect(calibrated.count).toBe(4)
    expect(calibrated.predictedMs[0]).toBe(minutes(9))
  })

  test(`the calibration is the worst ratio of a run's Vitest time to its charges from the other runs`, () => {
    const jobs = [
      job(1, { a: 100_000, b: 100_000 }),
      // Run 2's tests took 1.5 times run 1's times.
      job(2, { a: 150_000, b: 150_000 }),
    ]
    const calibration = calibrationOf(jobs, select)
    // Predicted from run 1, run 2's job took 300 s against 200 s. Predicted
    // from run 2, run 1's job took less than its charges (ratio below 1).
    expect(calibration.factor).toBeCloseTo(1.5)
    expect(calibration.worst?.run).toBe(2)
    expect(calibration.predictedMs).toBe(200_000)
  })

  test(`the calibration leaves out a failed job and a job with no test times, and is at least 1`, () => {
    const jobs = [
      job(1, { a: 100_000 }),
      job(2, { a: 100_000 }),
      // A failure's own work (a search, a replay) is not the test's cost.
      job(3, { a: 900_000 }, { conclusion: `failure`, failed: [`a`] }),
      // No verbose reporter: no test times, but a Vitest duration.
      job(4, {}, { vitestMs: 500_000 }),
    ]
    expect(calibrationOf(jobs, select).factor).toBe(1)
  })

  test(`the calibration needs two runs`, () => {
    expect(() => calibrationOf([job(1, { a: 1 })], select)).toThrow(
      /two runs or more/,
    )
  })
})

describe(`the workflow's shard matrices`, () => {
  const read = (name: string) =>
    readFileSync(
      new URL(`../../../.github/workflows/${name}`, import.meta.url),
      `utf8`,
    )
  // The PR workflow, and the weekly workflow of the end-to-end gap oracle.
  const workflows = [read(`pr.yml`), read(`gap-e2e-weekly.yml`)]

  test(`each workflow runs every shard of each partition it runs`, () => {
    for (const workflow of workflows)
      expect(workflowErrors(workflow)).toEqual([])
  })

  test(`the workflows together run every partition`, () => {
    expect(unrunPartitions(workflows)).toEqual([])
    // A partition that only the weekly workflow runs is reported once that
    // workflow is gone.
    expect(unrunPartitions([workflows[0]])).toContain(`oracle-gaps-random`)
  })

  test(`a checkout with CRLF line ends reads the same jobs`, () => {
    // Windows checks the workflows out with CRLF: their jobs must still split apart.
    for (const workflow of workflows) {
      const crlf = workflow.replaceAll(`\r\n`, `\n`).replaceAll(`\n`, `\r\n`)
      expect(workflowErrors(crlf)).toEqual([])
    }
  })

  test(`a matrix that misses shards, or a name that miscounts it, is an error`, () => {
    const jobOf = (matrix: string, count: number) =>
      [
        `jobs:`,
        `  e2e:`,
        `    name: End-to-end (\${{ matrix.shard }}/${count})`,
        `    strategy:`,
        `      matrix:`,
        `        shard: [${matrix}]`,
        `    steps:`,
        `      - run: vitest -t "$(node scripts/pr-shards.mjs pattern oracle-gaps-static "$SHARD")"`,
        ``,
      ].join(`\n`)
    expect(workflowErrors(jobOf(`1, 2, 3`, 3))).toEqual([])
    // Prettier wraps a long list onto the next line.
    expect(workflowErrors(jobOf(`\n          1, 2,\n          3`, 3))).toEqual(
      [],
    )
    // A job that runs another suite on an extra entry (test-oracle-gaps-fast).
    expect(workflowErrors(jobOf(`1, 2, 3, 4`, 4))).toEqual([])
    expect(workflowErrors(jobOf(`1, 2`, 2))).toEqual([
      `e2e: its matrix does not run shards 3 of oracle-gaps-static`,
    ])
    expect(workflowErrors(jobOf(`1, 2, 3`, 4))).toEqual([
      `e2e: its name counts 4 jobs, and its matrix has 3`,
    ])
  })
})
