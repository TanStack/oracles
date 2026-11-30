// Packs the end-to-end gap oracle's CI jobs from the test durations that CI
// measured, so each job stays under 9 minutes.
//
// The durations come from the verbose Vitest output in the job logs of
// recent pull-request runs. `fetch` reads those logs and writes them to
// scripts/ci-durations.json, one entry per job, with the run ids. `pack`
// reads that file, takes each test's longest measured time across the runs,
// adds each job's measured setup time, and packs the tests longest-first into
// the shards of each partition that pr-shards.mjs names. It writes the
// packed names to scripts/ci-packed-shards.mjs, which pr-shards.mjs reads.
//
//   node scripts/pack-shards-from-ci.mjs fetch <runId>...
//                                        reads the end-to-end jobs' logs
//                                        with `gh` and rewrites
//                                        scripts/ci-durations.json
//   node scripts/pack-shards-from-ci.mjs pack
//                                        packs from scripts/ci-durations.json
//                                        and prints each job's predicted time
//
// A partition keeps its current shard count (its floor) unless a job is
// predicted to run past the target; then the partition gets one more shard
// until every job is under it. A partition whose jobs printed no test times
// is not packed, and pr-shards.mjs keeps its hand-written shards. After
// `pack`, update the matrices of the end-to-end jobs in
// .github/workflows/pr.yml to the printed counts, then run
// `node scripts/pr-shards.mjs check`.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { shards as e2eShards } from './e2e-shards.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const durationsFile = join(here, `ci-durations.json`)
const packedFile = join(here, `ci-packed-shards.mjs`)
const repo = `TanStack/oracles`
const suite = `oracle-gaps.report > `

// Each partition of pr-shards.mjs: the name prefix its tests share, and the
// shard count it has today (its floor).
const partitions = {
  'oracle-gaps-fixed-seed': { select: `fixed seed 20261105: `, floor: 5 },
  'oracle-gaps-random': { select: `random seed: `, floor: 6 },
  'oracle-gaps-determinism': { select: `determinism: `, floor: 10 },
  'oracle-gaps-fixed-seed-windows': {
    select: `fixed seed 20261105: `,
    floor: 11,
  },
}

// A new test that repeats a measured test's work weighs as that test until
// CI measures it: the name's end, and the measured name's end in its place.
const weighsAs = {
  "a non-judging property test's later run spins into bounded work": `a property test's later run spins into bounded work`,
}
const borrowed = (name, measured) => {
  for (const [end, as] of Object.entries(weighsAs))
    if (name.endsWith(end))
      return measured.get(`${name.slice(0, -end.length)}${as}`)
  return undefined
}

// A job's time limit, in milliseconds.
const targetMs = 9 * 60 * 1000
// Vitest's verbose reporter prints a test's duration only above its slow
// threshold (300 ms), so a test with no printed time is charged at most that.
const unprintedMs = 300

// The job names that pr.yml gives the end-to-end jobs, mapped to partitions.
const jobPattern =
  /^(Windows gap report|Gap report) end-to-end oracle \((fixed seed|random seed|determinism), (\d+)\/(\d+)\)$/

function partitionOf(jobName) {
  const match = jobName.match(jobPattern)
  if (match === null) return undefined
  const [, prefix, kind, shard, shards] = match
  const windows = prefix.startsWith(`Windows`)
  const name =
    kind === `determinism`
      ? `oracle-gaps-determinism`
      : kind === `random seed`
        ? `oracle-gaps-random`
        : windows
          ? `oracle-gaps-fixed-seed-windows`
          : `oracle-gaps-fixed-seed`
  return { partition: name, shard: Number(shard), shards: Number(shards) }
}

const strip = (text) => text.replace(/(\x1b|\^)\[\[?[0-9;]*m/g, ``)

// Reads one job's verbose log: each finished test's time in milliseconds
// (null when Vitest printed none), the names of the tests that failed, and
// Vitest's own duration of the run. Test lines look like
// `✓ <file> > <suite> > <name> <ms>ms`; the file's own summary line has no
// suite and is skipped.
export function parseLog(raw) {
  const tests = {}
  const failed = []
  let vitestMs
  for (const line of strip(raw).split(`\n`)) {
    const content = line.match(/^[^\t]*\t[^\t]*\t\S+ ?(.*)$/)?.[1] ?? line
    const duration = content.match(/Duration\s+([\d.]+)s/)
    if (duration !== null && vitestMs === undefined)
      vitestMs = Math.round(Number(duration[1]) * 1000)
    const test = content.match(/^\s*([✓×✗])\s+(.*?)(?:\s+(\d+)ms)?\s*$/)
    if (test === null || !test[2].includes(suite)) continue
    const name = test[2].slice(test[2].indexOf(suite) + suite.length)
    tests[name] = test[3] === undefined ? null : Number(test[3])
    if (test[1] !== `✓`) failed.push(name)
  }
  if (vitestMs === undefined) throw new Error(`no Vitest Duration line`)
  return { tests, failed, vitestMs }
}

function gh(args) {
  return execFileSync(`gh`, args, {
    encoding: `utf8`,
    maxBuffer: 256 * 1024 * 1024,
  })
}

function fetchRuns(runIds) {
  const runs = []
  const jobs = []
  for (const runId of runIds) {
    const run = JSON.parse(
      gh([
        `run`,
        `view`,
        runId,
        `--repo`,
        repo,
        `--json`,
        `headSha,createdAt,jobs`,
      ]),
    )
    runs.push({
      id: Number(runId),
      headSha: run.headSha,
      createdAt: run.createdAt,
    })
    for (const job of run.jobs) {
      const where = partitionOf(job.name)
      if (where === undefined || job.conclusion === `skipped`) continue
      const log = gh([
        `run`,
        `view`,
        runId,
        `--repo`,
        repo,
        `--job`,
        String(job.databaseId),
        `--log`,
      ])
      const { tests, failed, vitestMs } = parseLog(log)
      const wallMs = Date.parse(job.completedAt) - Date.parse(job.startedAt)
      jobs.push({
        run: Number(runId),
        job: job.databaseId,
        name: job.name,
        conclusion: job.conclusion,
        partition: where.partition,
        shard: where.shard,
        shards: where.shards,
        // Everything but Vitest's run: checkout, setup, and Vitest's start
        // and stop. Measured as the job's wall time less Vitest's duration.
        overheadMs: wallMs - vitestMs,
        wallMs,
        vitestMs,
        tests,
        failed,
      })
      process.stderr.write(
        `${runId} ${job.name}: ${Object.keys(tests).length} tests\n`,
      )
    }
  }
  return { runs, jobs }
}

// Longest-first packing: each test, longest first, goes to the shard with
// the least time so far. Ties keep the names' order, so the result is stable.
export function pack(weights, count) {
  const shards = Array.from({ length: count }, () => ({ ms: 0, names: [] }))
  const order = [...weights].sort(
    ([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0),
  )
  for (const [name, ms] of order) {
    const shard = shards.reduce((least, next) =>
      next.ms < least.ms ? next : least,
    )
    shard.ms += ms
    shard.names.push(name)
  }
  for (const shard of shards) shard.names.sort()
  return shards
}

function packAll(data) {
  const packed = {}
  for (const [partition, { select, floor }] of Object.entries(partitions)) {
    const jobs = data.jobs.filter((job) => job.partition === partition)
    // A job that printed no test times (no verbose reporter) leaves its
    // partition's shards as they are.
    if (jobs.every((job) => Object.keys(job.tests).length === 0)) continue
    // Each test's longest time across the runs, with its partition prefix
    // removed, as pr-shards.mjs names the tests. A test that failed in a run
    // is charged its time only when no run passed it: a failure's time is
    // the failure's own work (a counterexample's search, the replay), not
    // the test's cost on a passing run.
    const passed = new Map()
    const failedTimes = new Map()
    for (const job of jobs)
      for (const [full, ms] of Object.entries(job.tests)) {
        if (!full.startsWith(select))
          throw new Error(`${JSON.stringify(full)} is not a ${partition} test`)
        const name = full.slice(select.length)
        const times = job.failed.includes(full) ? failedTimes : passed
        times.set(name, Math.max(times.get(name) ?? 0, ms ?? unprintedMs))
      }
    const measured = new Map(
      [...new Set([...passed.keys(), ...failedTimes.keys()])].map((name) => [
        name,
        passed.get(name) ?? failedTimes.get(name),
      ]),
    )
    // The partition's tests are the names that e2e-shards.mjs lists (its
    // check keeps that list equal to `vitest list`), not the names that CI
    // measured: a test added since the measured runs has no time yet and
    // would otherwise be in no shard. Such a test is charged the time of the
    // test whose work it repeats (`weighsAs`), or else the mean measured
    // time, until a later `fetch` measures it.
    const meanMs =
      [...measured.values()].reduce((sum, ms) => sum + ms, 0) / measured.size
    const unmeasured = []
    const weights = new Map(
      Object.values(e2eShards)
        .flat()
        .filter((full) => full.startsWith(select))
        .map((full) => full.slice(select.length))
        .map((name) => {
          if (!measured.has(name)) unmeasured.push(name)
          return [
            name,
            measured.get(name) ?? borrowed(name, measured) ?? meanMs,
          ]
        }),
    )
    // The job's setup, the longest measured across its runs.
    const overheadMs = Math.max(...jobs.map((job) => job.overheadMs))
    let count = floor
    let shards = pack(weights, count)
    while (overheadMs + Math.max(...shards.map((shard) => shard.ms)) > targetMs)
      shards = pack(weights, (count += 1))
    const observedMs = Math.max(...jobs.map((job) => job.wallMs))
    packed[partition] = {
      count,
      overheadMs,
      observedMs,
      shards,
      tests: weights.size,
      unmeasured,
    }
  }
  return packed
}

const quote = (text) =>
  text.includes(`'`) ? JSON.stringify(text) : `'${text}'`

function render(packed) {
  const lines = [
    `// Generated by packages/oracles/scripts/pack-shards-from-ci.mjs from`,
    `// scripts/ci-durations.json. Do not edit: re-run \`pack\` after \`fetch\`.`,
    `export const packedShards = {`,
  ]
  for (const [partition, { shards }] of Object.entries(packed)) {
    lines.push(`  '${partition}': {`)
    shards.forEach((shard, index) => {
      lines.push(`    ${index + 1}: [`)
      for (const name of shard.names) lines.push(`      ${quote(name)},`)
      lines.push(`    ],`)
    })
    lines.push(`  },`)
  }
  lines.push(`}`, ``)
  return lines.join(`\n`)
}

const seconds = (ms) => `${(ms / 1000).toFixed(0)}s`

const [command, ...operands] = process.argv.slice(2)
if (command === `fetch`) {
  if (operands.length === 0) throw new Error(`usage: fetch <runId>...`)
  const data = {
    source: `${repo} pull request CI logs`,
    ...fetchRuns(operands),
  }
  writeFileSync(durationsFile, `${JSON.stringify(data, null, 1)}\n`)
  process.stdout.write(`wrote ${durationsFile}\n`)
} else if (command === `pack`) {
  const data = JSON.parse(readFileSync(durationsFile, `utf8`))
  const packed = packAll(data)
  writeFileSync(packedFile, render(packed))
  for (const [partition, info] of Object.entries(packed))
    process.stdout.write(
      `${partition}: ${info.count} shards for ${info.tests} tests; setup ${seconds(info.overheadMs)}; ` +
        `predicted ${info.shards.map((shard) => seconds(info.overheadMs + shard.ms)).join(` `)}; ` +
        `slowest observed job ${seconds(info.observedMs)}\n` +
        info.unmeasured.map((name) => `  not yet measured: ${name}\n`).join(``),
    )
  process.stdout.write(`wrote ${packedFile}\n`)
} else {
  process.stderr.write(
    `usage: pack-shards-from-ci.mjs fetch <runId>... | pack\n`,
  )
  process.exit(2)
}
