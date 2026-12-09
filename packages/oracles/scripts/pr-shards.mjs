// The parallel CI jobs that split the slow test suites a pull request runs.
//
// Each partition splits one suite's tests between jobs. A shard is either a
// pattern over the test names or `rest`, the selected tests that no other
// shard of its partition takes. The check lists the suite's tests with
// `vitest list` and fails unless every selected test is in exactly one
// shard, no other test is in any shard, and every test that a shard names
// exists. So the jobs together
// run exactly the tests that one job ran before: a test in no shard would
// leave its law out of CI, and a test in two would run twice. A new test
// lands in the `rest` shard, so the jobs' balance can drift, but no test is
// left out.
//
//   node scripts/pr-shards.mjs check                       checks every
//                                                          partition
//   node scripts/pr-shards.mjs pattern <partition> <shard> prints the
//                                                          shard's `-t`
//                                                          pattern
//
// A pattern matches a test's full name, its suite's name and its own,
// joined as Vitest 4 joins them (a space) or as Vitest 5 does (` > `). A
// space followed by `> ` is no separator: otherwise a negative lookahead
// after it would pass on the `> ` of a Vitest 5 name and select every test.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, `\\$&`)
const rest = Symbol(`rest`)

// The self-oracle's test names, split by the start of the name after its
// kind (`determinism: fixed history: `, `fixed history: `, `calibration: `):
// each list holds the starts of one shard's names, measured in CI.
const detFixedA = [
  'P',
  'U',
  'a U',
  'a b',
  'a cal',
  'a campaign r',
  'a campaign wh',
  'a campaign wi',
  'a cl',
  'a co',
  'a d',
  'a f',
  'a g',
  'a l',
  'a m',
  'a p',
  'a r',
  'a s',
  'a u',
  'a v',
  'an E',
  'an a',
  'an e',
  'an observed a',
]
const detFixedB = [
  'an observed c',
  'an observed d',
  'an observed e',
  'an observed f',
  'an observed m',
  'an observed o',
  'an observed p',
  'an observed s',
  'an observed t',
  'an or',
  'an ow',
  'an u',
  'b',
  'c',
  'd',
  'e',
  'f',
  'h',
  'i',
  'o',
  'p',
  'rea',
  'reg',
  'review a',
  'review c',
  'review d',
  'review e',
  'review f',
  'review o',
  'review s',
  'round10 opaque c',
]
const detFixedC = [
  'round10 opaque r',
  'round11',
  'round2 a',
  'round2 b',
  'round2 c',
  'round2 d',
  'round2 f',
  'round2 g',
  'round2 i',
  'round2 r',
  'round2 s',
  'round2 u',
  'round2 v',
  'round2 w',
  'round3 d',
  'round3 e',
  'round3 f',
  'round3 i',
  'round3 n',
  'round3 o',
  'round3 p',
  'round3 r',
  'round4',
  'round5',
  'round7',
  'round8',
  'round9',
  's',
  'th',
  'ti',
  'tw',
  'u',
]
const fixedA = [
  'P',
  'U',
  'a U',
  'a b',
  'a cal',
  'a campaign r',
  'a campaign wh',
  'a campaign wi',
  'a cl',
  'a co',
  'a d',
  'a f',
  'a g',
  'a l',
  'a m',
  'a p',
  'a r',
  'a s',
  'a u',
  'a v',
  'an E',
  'an a',
  'an e',
  'an observed a',
  'an observed c',
  'an observed d',
  'an observed e',
  'an observed f',
  'an observed m',
  'an observed o',
  'an observed p',
  'an observed s',
  'an observed t',
  'an or',
  'an ow',
  'an u',
  'b',
]
const fixedB = [
  'c',
  'd',
  'e',
  'f',
  'h',
  'i',
  'o',
  'p',
  're',
  'round1',
  'round2',
  'round3',
  'round4',
  'round5',
  'round7',
  'round8',
  'round9',
  's',
  't',
  'u',
]
const calibration1 = [
  'reject a',
  'reject callback b',
  'reject callback e',
  'reject callback r',
  'reject callback s',
  'reject ch',
  'reject duplicate a',
  'reject duplicate b',
  'reject duplicate e',
  'reject duplicate re',
]
const calibration2 = [
  'reject duplicate ru',
  'reject duplicate s',
  'reject duplicate u',
  'reject e',
  'reject l',
  'reject m',
  'reject omit a',
  'reject omit b',
  'reject omit e',
  'reject omit re',
  'reject omit ru',
  'reject omit s',
]
const calibration3 = [
  'reject omit u',
  'reject r',
  'reject s',
  'reject timeout b',
  'reject timeout c',
  'reject timeout e',
  'reject timeout i',
  'reject timeout r',
]
const calibration4 = [
  'reject timeout s',
  'reject too f',
  'reject too m',
  'reject u',
  'reject w',
]
/** Names of a kind whose rest starts with one of `starts`. */
const startsWith = (kind, starts) =>
  `${escape(kind)}(?:${starts.map(escape).join(`|`)}).*`

/**
 * The partitions, with their shards balanced by the costs measured in one
 * local run on an 18-core Mac under other agents' load, at 908b1f9
 * (2026-11-12). CI took about 1.0 times the local time for the framework
 * self-oracle.
 */
export const partitions = {
  // The oracleProperty self-oracle: 843 tests, 2,258 s in all, measured in
  // CI on main at e2af13a (run 43266105332), where its three shards took
  // 4:12, 16:12, and 18:09. One file whose tests run in sequence, so a
  // shard's time is the sum of its tests. Eight shards of 195 to 330 s:
  // the fixed histories' determinism units in three, the constructed
  // histories' determinism units, the fixed histories and the calibrations
  // in three, and the rest (the seeded units, 312 s, and any new kind).
  'oracle-framework': {
    args: [`--config`, `vitest.oracle-framework.config.mjs`],
    suite: `self-oracle.framework`,
    select: ``,
    // Packed to about 9 minutes a job (register M, 2026-11-17, "Pack CI jobs
    // to about 9 min"), from CI runs 44198893231 (59b5c449), 44279328397
    // (deb5997f) and 44283777367 (cf2bca81). Two determinism shards together
    // ran 8m37s and 9m42s, so each runs alone. The first half of the
    // random-seed campaign units runs alone too (beside a determinism shard
    // it ran 7m59s and 9m42s, run 44297247671), and the last calibrations
    // run beside the second half, in the rest. The campaign
    // units run one fixed base and one drawn from the run's seed (#122).
    shards: {
      1: startsWith(`determinism: fixed history: `, detFixedA),
      2: startsWith(`determinism: fixed history: `, detFixedB),
      3: startsWith(`determinism: fixed history: `, detFixedC),
      4: `determinism: constructed history: .*`,
      5: `(?:${startsWith(`fixed history: `, fixedA)}|${startsWith(`calibration: `, calibration1)})`,
      6: `(?:${startsWith(`fixed history: `, fixedB)}|${startsWith(`calibration: `, calibration2)})`,
      7: `fixed seed 1: .*`,
      // The first half of the random-seed campaign units: its bases vary from
      // run to run, and beside a determinism shard it ran 7m59s and 9m42s.
      8: `random seed: (?:[a-q]|r(?!ound[3-9])).*`,
      // The rest: the second half of the random-seed campaign units (3m59s),
      // the last calibrations (3m19s), and any new kind.
      9: rest,
    },
  },
}

/** A shard's pattern over the name that follows the suite's. */
function bodyOf(partition, shard) {
  const own = partition.shards[shard]
  if (own !== rest) return `${escape(partition.select)}(?:${own})`
  // A rest shard takes what no other shard takes.
  const others = Object.values(partition.shards).filter((body) => body !== rest)
  return `(?!${escape(partition.select)}(?:${others.join(`|`)})$)${escape(partition.select)}.*`
}

/** The `-t` pattern that selects exactly a shard's tests. */
export function patternOf(name, shard) {
  const partition = partitions[name]
  if (partition?.shards[shard] === undefined)
    throw new Error(
      `no shard ${JSON.stringify(shard)} of ${JSON.stringify(name)}; the partitions are ${Object.entries(
        partitions,
      )
        .map(
          ([key, { shards }]) => `${key} (${Object.keys(shards).join(`, `)})`,
        )
        .join(`, `)}`,
    )
  return `^${escape(partition.suite)}(?: > | (?!> ))(?:${bodyOf(partition, shard)})$`
}

/**
 * A partition's errors against the tests that `vitest list` reports: a
 * selected test in no shard or in several, another test in a shard, a test
 * that the old single job selected and the shards do not (or the reverse),
 * and a named test or exception that no longer exists.
 */
export function partitionErrors(name, listed) {
  const partition = partitions[name]
  const errors = []
  const prefix = `${partition.suite} > `
  const patterns = Object.keys(partition.shards).map((shard) => ({
    shard,
    pattern: new RegExp(patternOf(name, shard)),
  }))
  for (const full of listed) {
    // `vitest list` joins the names with ` > `; Vitest 4's `-t` reads them
    // joined with a space, so a pattern must select the test both ways.
    const joined = [full, full.replace(/ > /, ` `)]
    // A shard that selects either join owns the test, and it must select
    // both: in each Vitest version, exactly one shard runs the test.
    const owners = patterns.filter(({ pattern }) =>
      joined.some((text) => pattern.test(text)),
    )
    const whole =
      owners.length === 1 &&
      joined.every((text) => owners[0].pattern.test(text))
    const own = full.startsWith(prefix) ? full.slice(prefix.length) : undefined
    const selected = own !== undefined && own.startsWith(partition.select)
    if (selected && !whole)
      errors.push(
        `${JSON.stringify(full)} is in ${owners.length === 0 ? `no shard` : owners.length === 1 ? `shard ${owners[0].shard} under only one of Vitest's name joins` : `shards ${owners.map(({ shard }) => shard).join(`, `)}`}`,
      )
    if (!selected && owners.length > 0)
      errors.push(`${JSON.stringify(full)} is not selected, but is in a shard`)
    if (
      partition.previously !== undefined &&
      selected !== new RegExp(partition.previously).test(full)
    )
      errors.push(
        `${JSON.stringify(full)} is ${selected ? `` : `not `}selected, but -t ${JSON.stringify(partition.previously)} ${selected ? `did not select` : `selected`} it`,
      )
  }
  const names = new Set(listed)
  for (const exception of partition.exceptions ?? [])
    if (!names.has(`${prefix}${exception}`))
      errors.push(`exception ${JSON.stringify(exception)} names no test`)
  for (const [shard, body] of Object.entries(partition.shards))
    if (
      body !== rest &&
      !listed.some((full) => new RegExp(patternOf(name, shard)).test(full))
    )
      errors.push(`shard ${shard} selects no test`)
  // Every name a shard lists must be a listed test: a name that matches no test
  // is a dead entry (a shard that selects one real test still passes the check above).
  const own = (full) =>
    full.startsWith(prefix) ? full.slice(prefix.length) : undefined
  for (const [shard, body] of Object.entries(partition.shards)) {
    if (body === rest || !partition.exactNames) continue
    // A shard's body is `(?:name|name|…)`, every name escaped.
    const names = body
      .slice(3, -1)
      .split(/(?<!\\)\|/)
      .map((alt) => alt.replace(/\\(.)/g, '$1'))
    for (const entry of names) {
      const exists = listed.some(
        (full) => own(full) === partition.select + entry,
      )
      if (!exists)
        errors.push(`shard ${shard} names no test: ${JSON.stringify(entry)}`)
    }
  }
  return errors
}

// Vitest writes the listing to a file, so no package manager's own stdout line
// (pnpm prints "Scope: ..." in some workspaces) can reach the JSON.
function listed({ args }) {
  const dir = mkdtempSync(join(tmpdir(), `pr-shards-`))
  try {
    const file = join(dir, `list.json`)
    const run = spawnSync(
      `pnpm`,
      [`exec`, `vitest`, `list`, `--json=${file}`, ...args],
      {
        cwd: join(dirname(fileURLToPath(import.meta.url)), `..`),
        encoding: `utf8`,
        maxBuffer: 64 * 1024 * 1024,
      },
    )
    if (run.status !== 0)
      throw new Error(`vitest list failed:\n${run.stderr}${run.stdout}`)
    return JSON.parse(readFileSync(file, `utf8`)).map((test) => test.name)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * The workflow's errors against the partitions. Each job that runs a
 * partition's shard (`pr-shards.mjs pattern <partition> "$SHARD"`) must list
 * every shard of it in its matrix: a missing shard would leave its tests out
 * of CI with no error. The matrix may hold more entries, such as a job that
 * runs other suites, and an entry that is no shard fails when its job asks
 * for the pattern. A job name that counts its jobs
 * (`${{ matrix.shard }}/<n>`) must give the matrix's length.
 */
export function workflowErrors(text) {
  // A Windows checkout ends the workflow's lines with CRLF.
  const workflow = text.replaceAll(`\r\n`, `\n`)
  const errors = []
  for (const job of workflow.split(/\n(?= {2}[\w-]+:\n)/)) {
    const id = job.match(/^ {2}([\w-]+):$/m)?.[1]
    // A flow list, on the key's line or wrapped onto the next lines.
    const matrix =
      job
        .match(/^ +shard:\s*\[([^\]]*)\]/m)?.[1]
        .split(/[\s,]+/)
        .filter((entry) => entry !== ``) ?? []
    const counted = job.match(/\$\{\{ matrix\.shard \}\}\/(\d+)\)/)?.[1]
    if (counted !== undefined && counted !== String(matrix.length))
      errors.push(
        `${id}: its name counts ${counted} jobs, and its matrix has ${matrix.length}`,
      )
    const used = job.matchAll(/pr-shards\.mjs pattern (\S+) "\$SHARD"/g)
    for (const name of new Set([...used].map((match) => match[1]))) {
      const shards = Object.keys(partitions[name]?.shards ?? {})
      if (shards.length === 0) errors.push(`${id}: ${name} is no partition`)
      const missing = shards.filter((shard) => !matrix.includes(shard))
      if (missing.length > 0)
        errors.push(
          `${id}: its matrix does not run shards ${missing.join(`, `)} of ${name}`,
        )
    }
  }
  return errors
}

const workflowFile = join(
  dirname(fileURLToPath(import.meta.url)),
  `../../../.github/workflows/pr.yml`,
)

const main = process.argv[1] === fileURLToPath(import.meta.url)
const [command, ...operands] = main ? process.argv.slice(2) : []
if (command === `pattern`)
  process.stdout.write(`${patternOf(operands[0], operands[1])}\n`)
else if (command === `check`) {
  const errors = Object.keys(partitions).flatMap((name) =>
    partitionErrors(name, listed(partitions[name])).map(
      (error) => `${name}: ${error}`,
    ),
  )
  if (errors.length > 0) {
    process.stderr.write(
      `The CI shards do not partition the tests:\n${errors.map((error) => `- ${error}`).join(`\n`)}\nEdit packages/oracles/scripts/pr-shards.mjs so each selected test is in exactly one shard.\n`,
    )
    process.exit(1)
  }
  const unrun = workflowErrors(readFileSync(workflowFile, `utf8`))
  if (unrun.length > 0) {
    process.stderr.write(
      `The CI jobs do not run every shard:\n${unrun.map((error) => `- ${error}`).join(`\n`)}\nEdit the job's matrix and name in .github/workflows/pr.yml to the partition's shards.\n`,
    )
    process.exit(1)
  }
  process.stdout.write(
    `${Object.keys(partitions).length} partitions split their tests exactly, and pr.yml runs every shard\n`,
  )
} else if (command !== undefined) {
  process.stderr.write(
    `usage: pr-shards.mjs check | pattern <partition> <shard>\n`,
  )
  process.exit(2)
}
