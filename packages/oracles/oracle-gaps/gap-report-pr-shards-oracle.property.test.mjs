/**
 * CI partitions run every selected test exactly once under both Vitest name
 * joins. This oracle owns the published partition data in scripts/pr-shards.
 *
 * ```js
 * patternOf('oracle-gaps-static', 1) // → one part of the complete static suite
 * patternOf('oracle-gaps-static-windows', 1) // → one part of the same suite
 * ```
 *
 * For every published partition and currently discovered test, exactly one
 * shard selects the test when its suite and campaign belong to the partition,
 * and no shard selects it otherwise. The public partition contract in
 * pr-shards.mjs and the jobs in pr.yml promise this exact split. Shard count,
 * assignment and balancing remain free.
 *
 * The inputs below come from the workflow's suite and campaign selections.
 * Vitest list supplies names, not expected shard assignments. The model's
 * membership rule uses those independent selections. The driver applies real
 * patternOf results to both supported joins and retains every count. A lost
 * or duplicated assignment is a calibration. Discovery is cached by command,
 * and each child finishes before its driver returns. Asynchronous discovery
 * leaves the existing test deadline live; afterEach terminates a child if
 * that deadline interrupts its driver.
 *
 * Limits: current repository tests and the eight published partitions.
 * CI execution, measured duration and future test names are separate evidence.
 */
import { execFile } from 'node:child_process'
import { afterEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { differs, oracleProperty, pass } from '../src/index.js'
import { partitions, patternOf } from '../scripts/pr-shards.mjs'

// These are the workflow's inputs, independent of the partition table.
const gap = ['--config', 'oracle-gaps/vitest.config.mjs']
const cases = [
  {
    name: 'oracle-gaps-static',
    args: [...gap, 'gap-report-static'],
    suite: 'oracle-gaps.report-static',
    select: '',
  },
  {
    name: 'oracle-gaps-static-windows',
    args: [...gap, 'gap-report-static'],
    suite: 'oracle-gaps.report-static',
    select: '',
  },
  {
    name: 'oracle-framework',
    args: ['--config', 'vitest.oracle-framework.config.mjs'],
    suite: 'self-oracle.framework',
    select: '',
  },
  {
    name: 'oracle-gaps-typecheck',
    args: [...gap, 'gap-report-typecheck'],
    suite: 'oracle-gaps.report-typecheck',
    select: '',
  },
  ...[
    ['oracle-gaps-fixed-seed', 'fixed seed 20261105: '],
    ['oracle-gaps-random', 'random seed: '],
    ['oracle-gaps-determinism', 'determinism: '],
    ['oracle-gaps-fixed-seed-windows', 'fixed seed 20261105: '],
  ].map(([name, select]) => ({
    name,
    args: [...gap, 'gap-report-oracle'],
    suite: 'oracle-gaps.report',
    select,
  })),
]
const listed = new Map()
const children = new Set()
afterEach(async () => {
  await Promise.all(
    [...children].map(
      (child) =>
        new Promise((resolve) => {
          child.once('close', resolve)
          child.kill('SIGKILL')
        }),
    ),
  )
})
async function namesFor(args) {
  const key = JSON.stringify(args)
  if (!listed.has(key)) {
    const dir = mkdtempSync(join(tmpdir(), 'oracle-ci-partition-'))
    try {
      const file = join(dir, 'names.json')
      await new Promise((resolve, reject) => {
        const child = execFile(
          process.execPath,
          [
            fileURLToPath(
              new URL('../node_modules/vitest/vitest.mjs', import.meta.url),
            ),
            'list',
            `--json=${file}`,
            ...args,
          ],
          {
            cwd: fileURLToPath(new URL('../', import.meta.url)),
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024,
            env: {
              ...process.env,
              pnpm_config_verify_deps_before_run: 'false',
              npm_config_verify_deps_before_run: 'false',
            },
          },
          (error, stdout, stderr) => {
            children.delete(child)
            if (error) reject(new Error(stderr || stdout || error.message))
            else resolve()
          },
        )
        children.add(child)
      })
      listed.set(
        key,
        JSON.parse(readFileSync(file, 'utf8')).map(({ name }) => name),
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  return listed.get(key)
}
oracleProperty({
  id: 'oracle-gaps.ci-partitions',
  owns: ['scripts/pr-shards.mjs#partitions'],
  law: {
    statement:
      'For every published CI partition and discovered test, exactly one shard selects each test in its suite and campaign under both Vitest name joins, and no shard selects any other test.',
    authority:
      'scripts/pr-shards.mjs public partition contract; .github/workflows/pr.yml suite and campaign selections.',
    limits:
      'Current discovered tests and the eight published partitions. Shard balancing, duration and actual CI execution are not judged.',
  },
  histories: { enumerated: cases },
  model: ({ args, suite, select }) => ({ args, suite, select }),
  async driver(p, observe) {
    try {
      const partition = partitions[p.name]
      observe('metadata', {
        args: partition.args,
        suite: partition.suite,
        select: partition.select,
      })
      const names = await namesFor(p.args)
      // Input names are discovery data. They contain no production assignment.
      observe('names', names)
      const patterns = Object.keys(partition.shards).map(
        (shard) => new RegExp(patternOf(p.name, shard)),
      )
      observe(
        'memberships',
        names.map((name) =>
          [name, name.replace(/ > /, ' ')].map(
            (joined) =>
              patterns.filter((pattern) => pattern.test(joined)).length,
          ),
        ),
      )
    } catch (error) {
      console.error('CI partition discovery:', error.message)
      observe('error', { name: error.name, message: error.message })
    }
  },
  check(p, trace, expected) {
    const metadata = trace.find((row) => row.checkpoint === 'metadata')?.value
    const names = trace.find((row) => row.checkpoint === 'names')?.value ?? []
    const counts = trace.find((row) => row.checkpoint === 'memberships')?.value
    const wanted = names.map((name) => {
      const prefix = p.suite + ' > '
      const member =
        name.startsWith(prefix) &&
        name.slice(prefix.length).startsWith(p.select)
          ? 1
          : 0
      return [member, member]
    })
    return (
      differs(
        'memberships',
        'exact membership',
        {
          metadata,
          counts,
          discovered: names.length > 0,
          error: trace.find((row) => row.checkpoint === 'error')?.value,
        },
        {
          metadata: expected,
          counts: wanted,
          discovered: true,
          error: undefined,
        },
      ) ?? pass
    )
  },
  calibrations: [
    {
      name: 'omit an assignment',
      law: 'exact membership',
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === 'memberships'
            ? { ...row, value: row.value.map(() => [0, 0]) }
            : row,
        ),
    },
    {
      name: 'duplicate assignments',
      law: 'exact membership',
      history: { enumerated: 1 },
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === 'memberships'
            ? { ...row, value: row.value.map(() => [2, 2]) }
            : row,
        ),
    },
  ],
})
