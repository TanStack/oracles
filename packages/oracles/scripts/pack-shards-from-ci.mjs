// Packs the end-to-end gap oracle's CI jobs from the test durations that CI
// measured, so each job stays under 9 minutes, against the maintainer's
// decision "Pack CI jobs to about 9 min" (2026-11-17; P12: never over 10).
//
// The durations come from the verbose Vitest output in the job logs of
// recent CI runs. `fetch` reads those logs and writes them to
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
// A test's time varies from run to run: a random unit's cost follows its
// drawn seed, and runners differ in speed. So a job can run past the sum of
// its tests' longest measured times. Each partition's prediction is
// calibrated by the worst error that the same rule makes on a run it has not
// seen: each run in turn is predicted from the other runs, and the largest
// ratio of a job's Vitest duration to its tests' charges (at least 1)
// multiplies the tests' time in every prediction of the partition. So
// `fetch` needs at least two runs of each partition.
//
// A partition keeps its current shard count (its floor) unless a job is
// predicted to run past the target; then the partition gets one more shard
// until every job is under it. A test predicted past the target by itself
// gets a shard of its own (more shards cannot shorten it), and `pack` names
// it, and says so when its prediction is past the 10 min limit too. A
// partition whose jobs printed no test times fails the pack: pr-shards.mjs
// reads every partition's shards from the packed file. After `pack`, update the
// matrices of the end-to-end jobs in .github/workflows/gap-e2e-weekly.yml
// to the printed counts, then run `node scripts/pr-shards.mjs check`.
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
  'oracle-gaps-fixed-seed': { select: `fixed seed 20261105: `, floor: 9 },
  'oracle-gaps-random': { select: `random seed: `, floor: 13 },
  'oracle-gaps-determinism': { select: `determinism: `, floor: 20 },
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

// A job's target, in milliseconds ("Pack CI jobs to about 9 min"), and its
// limit (P12: never over 10 min).
export const targetMs = 9 * 60 * 1000
export const limitMs = 10 * 60 * 1000
// Vitest's verbose reporter prints a test's duration only above its slow
// threshold (300 ms), so a test with no printed time is charged at most that.
const unprintedMs = 300

// The job names that gap-e2e-weekly.yml gives the end-to-end jobs, mapped to
// partitions.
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

// GitHub's API answers some reads with a 5xx; such a read is tried up to
// three more times, after a pause.
function gh(args) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return execFileSync(`gh`, args, {
        encoding: `utf8`,
        maxBuffer: 256 * 1024 * 1024,
        stdio: [`ignore`, `pipe`, `pipe`],
      })
    } catch (error) {
      if (attempt === 4 || !/HTTP 5\d\d/.test(String(error.stderr))) throw error
      process.stderr.write(`gh ${args.join(` `)}: ${error.stderr}`)
      Atomics.wait(
        new Int32Array(new SharedArrayBuffer(4)),
        0,
        0,
        5000 * attempt,
      )
    }
  }
}

function fetchRuns(runIds) {
  const runs = []
  const jobs = []
  for (const runId of runIds) {
    const run = JSON.parse(gh([`api`, `repos/${repo}/actions/runs/${runId}`]))
    // The jobs, a page of 30 at a time: GitHub's API has answered a page
    // of 100 of this workflow's jobs with a 502 again and again.
    const runJobs = JSON.parse(
      gh([
        `api`,
        `--paginate`,
        `--slurp`,
        `repos/${repo}/actions/runs/${runId}/jobs?per_page=30`,
      ]),
    ).flatMap((page) => page.jobs)
    runs.push({
      id: Number(runId),
      headSha: run.head_sha,
      createdAt: run.created_at,
    })
    for (const job of runJobs) {
      const where = partitionOf(job.name)
      if (where === undefined || job.conclusion === `skipped`) continue
      // A cancelled job's log ends before Vitest prints its duration.
      // A job still running has no end time and no duration yet.
      if (job.status !== `completed`) {
        process.stderr.write(`${runId} ${job.name}: ${job.status}, skipped\n`)
        continue
      }
      if (job.conclusion === `cancelled`) {
        process.stderr.write(`${runId} ${job.name}: cancelled, skipped\n`)
        continue
      }
      const log = gh([
        `run`,
        `view`,
        runId,
        `--repo`,
        repo,
        `--job`,
        String(job.id),
        `--log`,
      ])
      const { tests, failed, vitestMs } = parseLog(log)
      const wallMs = Date.parse(job.completed_at) - Date.parse(job.started_at)
      jobs.push({
        run: Number(runId),
        job: job.id,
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

// Each test's longest time across the given jobs, with its partition prefix
// removed, as pr-shards.mjs names the tests. A test that failed in a run is
// charged its time only when no run passed it: a failure's time is the
// failure's own work (a counterexample's search, the replay), not the test's
// cost on a passing run.
export function chargesOf(jobs, select) {
  const passed = new Map()
  const failedTimes = new Map()
  for (const job of jobs)
    for (const [full, ms] of Object.entries(job.tests)) {
      if (!full.startsWith(select))
        throw new Error(`${JSON.stringify(full)} is not a ${select} test`)
      const name = full.slice(select.length)
      const times = job.failed.includes(full) ? failedTimes : passed
      times.set(name, Math.max(times.get(name) ?? 0, ms ?? unprintedMs))
    }
  return new Map(
    [...new Set([...passed.keys(), ...failedTimes.keys()])].map((name) => [
      name,
      passed.get(name) ?? failedTimes.get(name),
    ]),
  )
}

const meanOf = (charges) =>
  [...charges.values()].reduce((sum, ms) => sum + ms, 0) / charges.size

// The job's setup, the longest measured across the given jobs.
const overheadOf = (jobs) => Math.max(...jobs.map((job) => job.overheadMs))

// The partition's calibration, a factor on its tests' time: each run in turn
// is predicted from the other runs' charges (a test the other runs did not
// measure at their mean), and the factor is the largest ratio of a passing
// job's Vitest duration to the sum of its tests' charges, at least 1. A
// failed job is left out, as its failure's work is not its tests' cost. The
// setup is not scaled: it is charged at its longest measured time.
export function calibrationOf(jobs, select) {
  const runs = [...new Set(jobs.map((job) => job.run))]
  if (runs.length < 2)
    throw new Error(
      `${select}: the calibration needs jobs from two runs or more; fetch more runs`,
    )
  /** @type {{ factor: number, worst?: { run: number, name: string, vitestMs: number }, predictedMs?: number }} */
  let calibration = { factor: 1 }
  for (const run of runs) {
    const charges = chargesOf(
      jobs.filter((job) => job.run !== run),
      select,
    )
    const meanMs = meanOf(charges)
    for (const job of jobs) {
      if (job.run !== run || job.conclusion !== `success`) continue
      // A job that printed no test times has nothing to calibrate.
      if (Object.keys(job.tests).length === 0) continue
      const predictedMs = Object.keys(job.tests).reduce(
        (sum, full) => sum + (charges.get(full.slice(select.length)) ?? meanMs),
        0,
      )
      // Every printed time is at least Vitest's 300 ms slow threshold, so
      // a prediction of 0 means no measured time to compare.
      if (!(predictedMs > 0)) continue
      const factor = job.vitestMs / predictedMs
      if (factor > calibration.factor)
        calibration = { factor, worst: job, predictedMs }
    }
  }
  return calibration
}

// Packs one partition's tests into its floor of shards, then one more shard
// at a time until no job of two tests or more is predicted past the target.
// A job's prediction is its setup plus its tests' charges times the
// calibration factor. A test predicted past the target by itself is left in a
// shard of its own, since more shards cannot shorten it, and is returned in
// `alone` with its prediction, so `pack` names it.
export function packPartition(
  weights,
  { floor, overheadMs, factor, target = targetMs },
) {
  const predict = (ms) => overheadMs + factor * ms
  const alone = [...weights]
    .filter(([, ms]) => predict(ms) > target)
    .map(([name, ms]) => ({ name, predictedMs: predict(ms) }))
  // No more shards than tests: a shard with no test would be an empty job.
  let count = Math.min(floor, weights.size)
  let shards = pack(weights, count)
  while (
    count < weights.size &&
    shards.some((shard) => shard.names.length > 1 && predict(shard.ms) > target)
  )
    shards = pack(weights, (count += 1))
  return {
    count,
    shards,
    predictedMs: shards.map((shard) => predict(shard.ms)),
    alone,
  }
}

function packAll(data) {
  const packed = {}
  for (const [partition, { select, floor }] of Object.entries(partitions)) {
    const jobs = data.jobs.filter((job) => job.partition === partition)
    // A partition whose jobs printed no test times (no verbose reporter)
    // cannot be packed, and pr-shards.mjs reads every partition from the
    // packed file, so the pack fails.
    if (jobs.every((job) => Object.keys(job.tests).length === 0))
      throw new Error(
        `${partition}: no fetched job printed its test times; fetch runs whose ${partition} jobs ran with the verbose reporter`,
      )
    const measured = chargesOf(jobs, select)
    // The partition's tests are the names that e2e-shards.mjs lists (its
    // check keeps that list equal to `vitest list`), not the names that CI
    // measured: a test added since the measured runs has no time yet and
    // would otherwise be in no shard. Such a test is charged the time of the
    // test whose work it repeats (`weighsAs`), or else the mean measured
    // time, until a later `fetch` measures it.
    const meanMs = meanOf(measured)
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
    const overheadMs = overheadOf(jobs)
    const calibration = calibrationOf(jobs, select)
    const result = packPartition(weights, {
      floor,
      overheadMs,
      factor: calibration.factor,
    })
    packed[partition] = {
      ...result,
      overheadMs,
      calibration,
      observedMs: Math.max(...jobs.map((job) => job.wallMs)),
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

const main = process.argv[1] === fileURLToPath(import.meta.url)
const [command, ...operands] = main ? process.argv.slice(2) : []
if (!main) {
  // Imported (by its tests): no command runs.
} else if (command === `fetch`) {
  if (operands.length === 0) throw new Error(`usage: fetch <runId>...`)
  const data = {
    source: `${repo} CI logs`,
    ...fetchRuns(operands),
  }
  writeFileSync(durationsFile, `${JSON.stringify(data, null, 1)}\n`)
  process.stdout.write(`wrote ${durationsFile}\n`)
} else if (command === `pack`) {
  const data = JSON.parse(readFileSync(durationsFile, `utf8`))
  const packed = packAll(data)
  writeFileSync(packedFile, render(packed))
  for (const [partition, info] of Object.entries(packed)) {
    const { factor, worst, predictedMs } = info.calibration
    process.stdout.write(
      `${partition}: ${info.count} shards for ${info.tests} tests; setup ${seconds(info.overheadMs)}; ` +
        `calibration x${factor.toFixed(2)}` +
        (worst === undefined
          ? ``
          : ` (${worst.name} in run ${worst.run}: Vitest ${seconds(worst.vitestMs)} against ${seconds(predictedMs)} from the other runs)`) +
        `; predicted ${info.predictedMs.map(seconds).join(` `)}; ` +
        `slowest observed job ${seconds(info.observedMs)}\n` +
        info.alone
          .map(
            ({ name, predictedMs }) =>
              `  predicted ${seconds(predictedMs)} by itself, past the target` +
              (predictedMs > limitMs ? ` and the 10 min limit (P12)` : ``) +
              `, in a shard of its own: ${name}\n`,
          )
          .join(``) +
        info.unmeasured.map((name) => `  not yet measured: ${name}\n`).join(``),
    )
  }
  process.stdout.write(`wrote ${packedFile}\n`)
} else {
  process.stderr.write(
    `usage: pack-shards-from-ci.mjs fetch <runId>... | pack\n`,
  )
  process.exit(2)
}
