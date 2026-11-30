/**
 * This oracle owns the decisions of the prefix runner, which runs a set of
 * `@tanstack/oracles` files on one version of a bench library: where each
 * file sits in its scratch folder, what a run's test results say, the
 * environment that selects an exploration or a replay, and which results the
 * cache keeps. It owns `src/prefix/run.ts`'s `layoutPlan`, `exploration`,
 * `replayResult`, `exploreEnv`, `replayEnv`, `cacheKey` and `cacheable`.
 *
 * ```ts
 * layoutPlan([`test/x.oracle.property.test.ts`], list)
 *   // → test/ a real folder, test/x.oracle… copied, every other entry linked to the tree
 * exploration({ tests: [violation of p with history H] })
 *   // → { failures: [{ property: 'p', history: 'H', expected, actual, replay }] }
 * exploration({ tests: [a determinism test failed] }) // → { couldNotRun: … }
 * exploreEnv(11) // → ORACLE_SEED=11, ORACLE_RUNS_MULTIPLIER=50
 * cacheKey(job, files, settings) // → the same key exactly when two jobs are the same run
 * ```
 *
 * Why can the runner not just link the tree's `test` folder and drop the
 * oracle file into it? Because a file written into a linked folder lands in
 * the tree, and the trees are sealed: the oracle would change the library it
 * judges, for every later run.
 *
 * Three parts. The plan is the scratch folder: real folders along each oracle
 * file's path, the oracle files copied in, and every other entry a link into
 * the tree. The run record is what the reporter writes: each test's state and
 * errors, the exit code, and whether the time limit stopped it. The cache key
 * names one run: the oracle files' contents, the runner settings, the version
 * and the seed or replayed history.
 *
 * Laws. For every tree and set of oracle files, the plan shows each tree file
 * at its own path except where an oracle file has that path or lies above it,
 * and no entry of the plan lies inside a linked entry, so building it writes
 * nothing inside the tree (layout). For every run record, its failures are
 * exactly the distinct (property, shrunk history) pairs of its law violations,
 * each with its expected and actual values and its replay: the seed, path,
 * property and unit the framework printed, and a test pattern that selects
 * that one test, inside any suites, whatever its names hold (failures). A
 * load failure, an error outside any test, the time limit, or a failed test
 * whose error is not a law violation makes the run couldn't-run, with its
 * reason (couldn't run). An exploration runs with multiplier 50 and the given
 * seed; a replay selects exactly the failure's test (budget). A replay of a
 * failure fails when the selected test fails with a law violation and passes
 * when it passes (replay). Two runs share a cache key exactly when they are
 * the same run on the same tree as built, and a run stopped by the time
 * limit, one whose vitest ended without a report, and one with an error
 * outside any test are never cached (cache).
 *
 * How the oracle knows. Histories are small trees (a few folders and files),
 * oracle file sets that share folders with the tree or not, run records built
 * from every kind of test outcome (pass, a law violation in its own error or
 * in its cause, another error, a skip, a load failure, an error outside any
 * test, the time limit), with names a shell must quote and suites around the
 * property (the printed lines follow the framework's own format), and
 * pairs of runs that differ in one input. The model reads the tree as a set
 * of paths and the record as data.
 *
 * Limits: an oracle file never has the path of a tree folder; paths are
 * plain (no `..`); run records come from the runner's own reporter.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import {
  RUNS_MULTIPLIER,
  cacheKey,
  cacheable,
  exploration,
  exploreEnv,
  layoutPlan,
  replayEnv,
  replayResult,
} from '../../src/prefix/run.ts'
import type { Observation } from '@tanstack/oracles'
import type { OracleJob, RunRecord, TestRecord } from '../../src/prefix/run.ts'

/** Production's result, or the error it threw, as data: a throw is an observation the check rejects. */
const attempt = <TValue>(f: () => TValue): TValue | { threw: string } => {
  try {
    return f()
  } catch (e) {
    return { threw: e instanceof Error ? `${e.name}: ${e.message}` : String(e) }
  }
}
const seen = (trace: ReadonlyArray<Observation>, c: string) =>
  trace.find((o) => o.checkpoint === c)?.value
const DECIDED = `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-23`
const README = `packages/bug-search/README.md`

// ---------- layout ----------

const seg = fc.constantFrom(`a`, `b`, `test`, `src`)
const path = fc.array(seg, { minLength: 1, maxLength: 3 })
type LayoutH = { tree: Array<Array<string>>; oracle: Array<Array<string>> }
const layoutH: fc.Arbitrary<LayoutH> = fc.record({
  tree: fc.array(path, { minLength: 1, maxLength: 6 }),
  oracle: fc.array(path, { minLength: 1, maxLength: 2 }),
})
// The legal domain: the tree's files are the leaves of its paths, and an oracle
// file is never a tree folder, never below a tree file, and never above another oracle file.
function legal(h: LayoutH) {
  const join = (p: Array<string>) => p.join(`/`)
  const paths = [...new Set(h.tree.map(join))]
  const tree = paths
    .filter((f) => !paths.some((g) => g.startsWith(`${f}/`)))
    .sort()
  const ancestors = (o: string) =>
    o
      .split(`/`)
      .slice(0, -1)
      .map((_, i, a) => a.slice(0, i + 1).join(`/`))
  const candidates = [...new Set(h.oracle.map(join))]
  const oracle = candidates.filter(
    (o) =>
      !tree.some((f) => f.startsWith(`${o}/`)) &&
      !ancestors(o).some((a) => tree.includes(a)) &&
      !candidates.some((x) => x.startsWith(`${o}/`)),
  )
  return { tree, oracle }
}
type Plan = ReturnType<typeof legal>
const listDir = (tree: ReadonlyArray<string>) => (dir: string) => {
  const pre = dir ? `${dir}/` : ``
  return [
    ...new Set(
      tree
        .filter((f) => f.startsWith(pre))
        .map((f) => f.slice(pre.length).split(`/`)[0]!),
    ),
  ]
}
const under = (p: string, q: string) => p === q || p.startsWith(`${q}/`)
function checkLayout(plan: Plan, trace: ReadonlyArray<Observation>) {
  const got = seen(trace, `plan`) as
    | { dirs: Array<string>; links: Array<string>; copies: Array<string> }
    | { threw: string }
  if (`threw` in got)
    return differs(`plan`, `layout`, got.threw, undefined) ?? pass
  // Each tree file is seen through exactly one link at or above it, or is shadowed by an oracle file.
  for (const f of plan.tree) {
    const shadowed = plan.oracle.some((o) => under(f, o))
    const through = got.links.filter((l) => under(f, l)).length
    const v = differs(
      `plan`,
      `layout`,
      { file: f, through },
      { file: f, through: shadowed ? 0 : 1 },
    )
    if (v) return v
  }
  const v =
    differs(
      `plan`,
      `layout`,
      [...got.copies].sort(),
      [...plan.oracle].sort(),
    ) ??
    // Nothing the plan creates lies inside a link: that would write into the tree.
    differs(
      `plan`,
      `layout`,
      [...got.dirs, ...got.copies, ...got.links].filter((e) =>
        got.links.some((l) => l !== e && under(e, l)),
      ),
      [],
    ) ??
    // Every link names something in the tree.
    differs(
      `plan`,
      `layout`,
      got.links.filter((l) => !plan.tree.some((f) => under(f, l))),
      [],
    )
  return v ?? pass
}

oracleProperty({
  id: `bug-search.prefix.layout`,
  law: {
    statement: `For every tree and set of oracle files, the scratch plan shows each tree file at its own path except where an oracle file has that path or lies above it, and no entry of the plan lies inside a linked entry, so building it writes nothing inside the tree.`,
    authority: `${README}, Sealed snapshots and trees: a tree is "read-only once built". ${DECIDED}: one scratch folder per version, the oracle files at their repo-relative path.`,
    limits: `Paths of up to three segments from four names; an oracle file never has a tree folder's path.`,
  },
  owns: [`src/prefix/run.ts#layoutPlan`],
  histories: {
    arbitrary: layoutH,
    runs: 200,
    fixedSeeds: [20261123],
    states: [
      `an oracle file beside tree files`,
      `an oracle file replacing a tree file`,
    ],
    constructed: [
      {
        name: `an oracle file beside tree files`,
        enters: [`an oracle file beside tree files`],
        build: (): LayoutH => ({
          tree: [
            [`test`, `a`],
            [`src`, `a`],
          ],
          oracle: [[`test`, `b`]],
        }),
      },
      {
        name: `an oracle file replacing a tree file`,
        enters: [`an oracle file replacing a tree file`],
        build: (): LayoutH => ({
          tree: [[`test`, `a`], [`b`]],
          oracle: [[`test`, `a`]],
        }),
      },
    ],
  },
  resolve: legal,
  model: () => undefined,
  reached: (p) => [
    ...(p.oracle.some((o) =>
      p.tree.some(
        (f) =>
          f !== o &&
          f.split(`/`).slice(0, -1).join(`/`) ===
            o.split(`/`).slice(0, -1).join(`/`) &&
          o.includes(`/`),
      ),
    )
      ? [`an oracle file beside tree files`]
      : []),
    ...(p.oracle.some((o) => p.tree.includes(o))
      ? [`an oracle file replacing a tree file`]
      : []),
  ],
  driver: (p, observe) => {
    observe(
      `plan`,
      attempt(() => layoutPlan(p.oracle, listDir(p.tree))),
    )
  },
  check: checkLayout,
  calibrations: [
    {
      name: `the oracle's folder is linked whole`,
      law: `layout`,
      history: { constructed: `an oracle file beside tree files` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `plan`
            ? {
                ...o,
                value: { dirs: [], links: [`test`, `src`], copies: [`test/b`] },
              }
            : o,
        ),
    },
  ],
})

// ---------- run records ----------

type Kind = `pass` | `own` | `cause` | `mixed` | `other` | `skip`
type TestH = {
  property: number
  history: number
  unit: number
  kind: Kind
  replayable: boolean
  // Names a shell must quote (an apostrophe) and a pattern must escape (parentheses).
  quoted: boolean
  // The suites around the property: none, one, or two.
  suite: number
}
type RecordH = {
  tests: Array<TestH>
  load: boolean
  timedOut: boolean
  // An error outside any test (an unhandled rejection).
  unhandled: boolean
}
const testH: fc.Arbitrary<TestH> = fc.record({
  property: fc.nat({ max: 2 }),
  history: fc.nat({ max: 2 }),
  unit: fc.nat({ max: 1 }),
  kind: fc.constantFrom<Kind>(
    `pass`,
    `own`,
    `cause`,
    `cause`,
    `mixed`,
    `other`,
    `skip`,
  ),
  replayable: fc.boolean(),
  quoted: fc.boolean(),
  suite: fc.nat({ max: 2 }),
})
const rare = fc.oneof(
  { arbitrary: fc.constant(false), weight: 6 },
  { arbitrary: fc.constant(true), weight: 1 },
)
const recordH: fc.Arbitrary<RecordH> = fc.record({
  tests: fc.array(testH, { maxLength: 5 }),
  load: rare,
  timedOut: rare,
  unhandled: rare,
})
const prop = (i: number, quoted = false) =>
  quoted ? `a user's law (${i})` : `lib.law-${i}`
const propOf = (t: TestH) => prop(t.property, t.quoted)
const hist = (i: number) => `{"x":${i}}`
const unitName = (t: TestH) =>
  t.unit
    ? `fixed history: ${t.quoted ? `it's h${t.history} > edge` : `h${t.history}`}`
    : `random seed: generated`
const SUITES = [[], [`lib`], [`lib`, `core (v2)`]] as const
// A test's names as vitest holds them: its suites, the property, the unit.
const namesOf = (t: TestH) => [...SUITES[t.suite]!, propOf(t), unitName(t)]
const fullName = (t: TestH) => namesOf(t).join(` > `)
// What the framework prints (oracle-property.ts, rerunPatternOf and shellQuoted): a -t pattern of the names, escaped,
// joined by a space or ' > ', in a POSIX shell's single quotes, where a quote is '\''.
const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
const printedPattern = (t: TestH) =>
  `^${namesOf(t)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, `\\$&`))
    .join(`(?: | > )`)}$`
// The tests a selection must miss: the same test under other suites, the property's other unit, another property, and
// the same names split at a ' > ' inside one (a suite named like the unit's first part, holding a test 'edge').
const decoys = (t: TestH): Array<Array<string>> => [
  ...[
    ...[0, 1, 2].filter((s) => s !== t.suite).map((suite) => ({ ...t, suite })),
    { ...t, unit: 1 - t.unit },
    { ...t, property: t.property + 1 },
  ].map(namesOf),
  namesOf(t).flatMap((n) => n.split(` > `)),
]
/** Whether a replay's test pattern selects the test alone, as vitest 4 (space) or 5 (' > ') joins its names. */
const selects = (pattern: unknown, t: TestH, h: RecordH) => {
  if (typeof pattern !== `string`) return false
  let re: RegExp
  try {
    re = new RegExp(pattern)
  } catch {
    return false
  }
  // Under each join, the test's own name matches, and no other test's name that differs from it under that join.
  const others = [...decoys(t), ...h.tests.map(namesOf)]
  return [` `, ` > `].every((join) => {
    const own = namesOf(t).join(join)
    return (
      re.test(own) &&
      !others.some((o) => o.join(join) !== own && re.test(o.join(join)))
    )
  })
}
// A violation of history 2 in its own error prints no History line: its history is empty.
const bare = (t: TestH) => t.kind === `own` && t.history === 2
const shownHistory = (t: TestH) => (bare(t) ? `` : hist(t.history))
// A violation in its own error that is not replayable prints no Rerun line: the runner selects the test by its name.
const rerunLine = (t: TestH) =>
  t.kind === `own` && !t.replayable
    ? []
    : [`Rerun: -t ${sq(printedPattern(t))}`]
const violationMessage = (t: TestH) =>
  [
    `${propOf(t)} violated at checkpoint "value" (law: value).`,
    `Law: x`,
    ...(bare(t) ? [] : [`History: ${hist(t.history)}`]),
    ...rerunLine(t),
  ].join(`\n`)
const replayLine = (t: TestH) =>
  `Replay: ORACLE_SEED=${7 + t.history} ORACLE_PATH=${t.history}:1 ORACLE_PROPERTY=${sq(propOf(t))} ORACLE_UNIT=${sq(unitName(t))} vitest run -t ${sq(printedPattern(t))}`
function record(h: RecordH): RunRecord {
  const tests = h.tests.map((t): TestRecord => {
    const names = namesOf(t)
    const violation = {
      name: `OracleViolation`,
      message: violationMessage(t),
      expected: `"e${t.history}"`,
      actual: `"a${t.history}"`,
    }
    switch (t.kind) {
      case `pass`:
        return { names, state: `passed`, errors: [] }
      case `skip`:
        return { names, state: `skipped`, errors: [] }
      case `own`:
        return { names, state: `failed`, errors: [violation] }
      case `cause`:
        return {
          names,
          state: `failed`,
          errors: [
            {
              name: `Error`,
              message: `Property failed\nCounterexample: [x]\n${t.replayable ? replayLine(t) : `Rerun: -t ${sq(printedPattern(t))}`}`,
              cause: violation,
            },
          ],
        }
      case `mixed`:
        // A law violation and a second error in one test: the violation decides it.
        return {
          names,
          state: `failed`,
          errors: [
            { name: `AssertionError`, message: `teardown failed` },
            violation,
          ],
        }
      case `other`:
        return {
          names,
          state: `failed`,
          errors: [{ name: `OracleModelError`, message: `model threw` }],
        }
    }
  })
  return {
    timedOut: h.timedOut,
    reported: true,
    loadErrors: h.load ? [`tests/x.oracle.property.test.ts: SyntaxError`] : [],
    unhandled: h.unhandled ? [`Error: a rejection nobody awaited`] : [],
    tests,
  }
}
// A campaign's failure replays by its seed, path, property and unit; any failure selects its own test alone (selects).
const replayOwed = (t: TestH) =>
  t.kind === `cause` && t.replayable
    ? {
        property: propOf(t),
        unit: unitName(t),
        seed: 7 + t.history,
        path: `${t.history}:1`,
      }
    : { property: propOf(t) }
type OwedRun =
  | { couldNotRun: string }
  | {
      failures: Array<{
        property: string
        history: string
        expected: string
        actual: string
        replay: Record<string, unknown>
      }>
    }
function owedRun(h: RecordH): OwedRun {
  // The reason names what stopped the run: the limit, the load error, or the test and its error.
  if (h.timedOut) return { couldNotRun: `time limit` }
  if (h.load) return { couldNotRun: `SyntaxError` }
  if (h.unhandled) return { couldNotRun: `a rejection nobody awaited` }
  const other = h.tests.find((t) => t.kind === `other`)
  if (other) return { couldNotRun: `${fullName(other)}: OracleModelError` }
  const failures: Array<{
    property: string
    history: string
    expected: string
    actual: string
    replay: Record<string, unknown>
  }> = []
  for (const t of h.tests) {
    if (t.kind !== `own` && t.kind !== `cause` && t.kind !== `mixed`) continue
    const k = `${propOf(t)}|${shownHistory(t)}`
    if (failures.some((f) => `${f.property}|${f.history}` === k)) continue
    failures.push({
      property: propOf(t),
      history: shownHistory(t),
      expected: `"e${t.history}"`,
      actual: `"a${t.history}"`,
      replay: replayOwed(t),
    })
  }
  return { failures }
}
const recordStates = [
  `a violation in its cause`,
  `a violation in its own error`,
  `an oracle's own check failed`,
  `a load failure`,
  `the time limit`,
  `a violation beside another error`,
  `an error outside any test`,
  `a replayed failure with quoted names inside suites`,
  `a failure selected by its name alone`,
]
const recordReached = (h: RecordH) => [
  ...(h.tests.some((t) => t.kind === `cause`) ? [recordStates[0]!] : []),
  ...(h.tests.some((t) => t.kind === `own`) ? [recordStates[1]!] : []),
  ...(h.tests.some((t) => t.kind === `other`) ? [recordStates[2]!] : []),
  ...(h.load ? [recordStates[3]!] : []),
  ...(h.timedOut ? [recordStates[4]!] : []),
  ...(h.tests.some((t) => t.kind === `mixed`) ? [recordStates[5]!] : []),
  ...(h.unhandled ? [recordStates[6]!] : []),
  ...(h.tests.some(
    (t) => t.kind === `cause` && t.replayable && t.quoted && t.suite > 0,
  )
    ? [recordStates[7]!]
    : []),
  ...(h.tests.some((t) => t.kind === `own` && !t.replayable)
    ? [recordStates[8]!]
    : []),
]
const recordConstructed = [
  {
    name: recordStates[0]!,
    enters: [recordStates[0]!],
    build: (g: RecordH): RecordH => ({
      ...g,
      load: false,
      timedOut: false,
      unhandled: false,
      tests: [
        {
          property: 0,
          history: 0,
          unit: 0,
          kind: `cause`,
          replayable: true,
          quoted: false,
          suite: 0,
        },
        ...g.tests.filter((t) => t.kind !== `other`).slice(0, 4),
      ],
    }),
  },
  {
    name: recordStates[1]!,
    enters: [recordStates[1]!],
    build: (g: RecordH): RecordH => ({
      ...g,
      load: false,
      timedOut: false,
      unhandled: false,
      tests: [
        {
          property: 1,
          history: 1,
          unit: 1,
          kind: `own`,
          replayable: false,
          quoted: false,
          suite: 0,
        },
        ...g.tests.filter((t) => t.kind !== `other`).slice(0, 4),
      ],
    }),
  },
  {
    name: recordStates[2]!,
    enters: [recordStates[2]!],
    build: (g: RecordH): RecordH => ({
      ...g,
      tests: [
        {
          property: 0,
          history: 0,
          unit: 0,
          kind: `other`,
          replayable: false,
          quoted: false,
          suite: 0,
        },
        ...g.tests.slice(0, 4),
      ],
    }),
  },
  {
    name: recordStates[3]!,
    enters: [recordStates[3]!],
    build: (g: RecordH): RecordH => ({ ...g, load: true }),
  },
  {
    name: recordStates[4]!,
    enters: [recordStates[4]!],
    build: (g: RecordH): RecordH => ({ ...g, timedOut: true }),
  },
  {
    name: recordStates[6]!,
    enters: [recordStates[6]!],
    build: (g: RecordH): RecordH => ({ ...g, unhandled: true }),
  },
  {
    name: recordStates[7]!,
    enters: [recordStates[0]!, recordStates[7]!],
    build: (g: RecordH): RecordH => ({
      ...g,
      load: false,
      timedOut: false,
      unhandled: false,
      tests: [
        {
          property: 0,
          history: 1,
          unit: 1,
          kind: `cause`,
          replayable: true,
          quoted: true,
          suite: 2,
        },
        {
          property: 0,
          history: 0,
          unit: 0,
          kind: `pass`,
          replayable: false,
          quoted: true,
          suite: 1,
        },
        ...g.tests.filter((t) => t.kind !== `other`).slice(0, 3),
      ],
    }),
  },
  {
    name: recordStates[8]!,
    enters: [recordStates[1]!, recordStates[8]!],
    build: (g: RecordH): RecordH => ({
      ...g,
      load: false,
      timedOut: false,
      unhandled: false,
      tests: [
        {
          property: 1,
          history: 0,
          unit: 1,
          kind: `own`,
          replayable: false,
          quoted: true,
          suite: 1,
        },
        ...g.tests.filter((t) => t.kind !== `other`).slice(0, 4),
      ],
    }),
  },
  {
    name: recordStates[5]!,
    enters: [recordStates[5]!],
    build: (g: RecordH): RecordH => ({
      ...g,
      load: false,
      timedOut: false,
      unhandled: false,
      tests: [
        {
          property: 2,
          history: 2,
          unit: 0,
          kind: `mixed`,
          replayable: true,
          quoted: false,
          suite: 0,
        },
        ...g.tests.filter((t) => t.kind !== `other`).slice(0, 4),
      ],
    }),
  },
]
const recordHistories = {
  arbitrary: recordH,
  runs: 200,
  fixedSeeds: [20261123],
  states: recordStates,
  constructed: recordConstructed,
}
const keyOf = (f: { property: string; history: string }) =>
  `${f.property}|${f.history}`

function checkExploration(
  h: RecordH,
  trace: ReadonlyArray<Observation>,
  o: OwedRun,
) {
  const got = seen(trace, `exploration`) as
    | { couldNotRun?: string; failures?: Array<Record<string, unknown>> }
    | undefined
  if (`couldNotRun` in o)
    return (
      differs(
        `exploration`,
        `couldn't run`,
        typeof got?.couldNotRun === `string` &&
          got.couldNotRun.includes(o.couldNotRun),
        true,
      ) ?? pass
    )
  if (got?.failures === undefined)
    return differs(`exploration`, `couldn't run`, got, o) ?? pass
  const sort = <TItem extends { property: unknown; history: unknown }>(
    xs: Array<TItem>,
  ) => [...xs].sort((a, b) => (keyOf(a as never) < keyOf(b as never) ? -1 : 1))
  // A replay found on any of a failure's tests will do: the record may hold it more than once. Its seed, path,
  // property and unit are exact; its test pattern must select that test alone.
  const failing = (k: string) =>
    h.tests.filter(
      (t) =>
        (t.kind === `own` || t.kind === `cause` || t.kind === `mixed`) &&
        `${propOf(t)}|${shownHistory(t)}` === k,
    )
  const replayFits = (t: TestH, r: unknown) => {
    const { test, ...rest } = (r ?? {}) as Record<string, unknown>
    // The same fields and values, in any order.
    const sorted = (fields: object) =>
      JSON.stringify(
        Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : 1)),
      )
    return sorted(rest) === sorted(replayOwed(t)) && selects(test, t, h)
  }
  type Found = {
    property: string
    history: string
    expected: string
    actual: string
    replay: unknown
  }
  const g = sort<Found>(got.failures as Array<Found>)
  const w = sort(o.failures)
  return (
    differs(
      `exploration`,
      `failures`,
      g.map(({ replay: _r, ...rest }) => rest),
      w.map(({ replay: _r, ...rest }) => rest),
    ) ??
    differs(
      `exploration`,
      `failures`,
      g.every((f) => failing(keyOf(f)).some((t) => replayFits(t, f.replay))),
      true,
    ) ??
    pass
  )
}

oracleProperty({
  id: `bug-search.prefix.failures`,
  law: {
    statement: `For every run record that ran, its failures are exactly the distinct (property, shrunk history) pairs of its law violations, each with its expected and actual values and the replay of one of its failing tests.`,
    authority: `${README}, prefix: "Each failure it finds (a law, its shrunk history, the expected and actual values)"; the framework's OracleViolation carries the law, the history and the values, and a campaign's error prints its replay.`,
    limits: `Run records as the runner's reporter writes them.`,
  },
  owns: [`src/prefix/run.ts#exploration`],
  histories: recordHistories,
  model: owedRun,
  reached: recordReached,
  driver: (h, observe) =>
    observe(
      `exploration`,
      attempt(() => exploration(record(h))),
    ),
  check: checkExploration,
  calibrations: [
    {
      name: `a duplicate failure counts twice`,
      law: `failures`,
      history: { constructed: recordStates[0]! },
      corrupt: (trace) =>
        trace.map((o) => {
          const v = o.value as { failures?: Array<unknown> }
          return o.checkpoint === `exploration` && v.failures?.length
            ? { ...o, value: { failures: [...v.failures, v.failures[0]] } }
            : o
        }),
    },
  ],
})

oracleProperty({
  id: `bug-search.prefix.couldnt-run`,
  law: {
    statement: `For every run record, a load failure, an error outside any test, the time limit, or a failed test whose error is not a law violation makes the run couldn't-run, with its reason.`,
    authority: `${DECIDED}: only broken rules earn credit; an oracle whose own checks fail couldn't run. The runner law (bug-search.prefix.runner): an error outside any test makes the job couldn't-run.`,
    limits: `Run records as the runner's reporter writes them.`,
  },
  owns: [`src/prefix/run.ts#exploration`],
  histories: recordHistories,
  model: owedRun,
  reached: recordReached,
  driver: (h, observe) =>
    observe(
      `exploration`,
      attempt(() => exploration(record(h))),
    ),
  check: checkExploration,
  calibrations: [
    {
      name: `an oracle's own failed check is credited`,
      law: `couldn't run`,
      history: { constructed: recordStates[2]! },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `exploration`
            ? { ...o, value: { failures: [] } }
            : o,
        ),
    },
  ],
})

// ---------- replay results ----------

type ReplayH = RecordH
const replayH: fc.Arbitrary<ReplayH> = fc.record({
  tests: fc.array(testH, { maxLength: 3 }),
  load: rare,
  timedOut: rare,
  unhandled: rare,
})
function owedReplay(h: ReplayH): `fail` | `pass` | { couldNotRun: string } {
  if (h.timedOut) return { couldNotRun: `time limit` }
  if (h.load) return { couldNotRun: `SyntaxError` }
  if (h.unhandled) return { couldNotRun: `a rejection nobody awaited` }
  if (h.tests.some((t) => t.kind === `other`))
    return { couldNotRun: `OracleModelError` }
  const ran = h.tests.filter((t) => t.kind !== `skip`)
  if (!ran.length) return { couldNotRun: `selected no test` }
  return ran.some(
    (t) => t.kind === `own` || t.kind === `cause` || t.kind === `mixed`,
  )
    ? `fail`
    : `pass`
}
oracleProperty({
  id: `bug-search.prefix.replay`,
  law: {
    statement: `For every replay's run record, the replay fails when its selected test failed with a law violation, passes when it passed, and couldn't run otherwise (a load failure, the time limit, another error, or no test selected).`,
    authority: `${DECIDED}: confirm each found failure by exact replay on the snapshot and on the fix.`,
    limits: `The replay selects one test; the record holds what ran.`,
  },
  owns: [`src/prefix/run.ts#replayResult`],
  histories: {
    arbitrary: replayH,
    runs: 200,
    fixedSeeds: [20261123],
    states: [`no test selected`],
    constructed: [
      {
        name: `no test selected`,
        enters: [`no test selected`],
        build: (g: ReplayH): ReplayH => ({
          ...g,
          load: false,
          timedOut: false,
          unhandled: false,
          tests: g.tests.map((t) => ({ ...t, kind: `skip` })),
        }),
      },
    ],
  },
  model: owedReplay,
  reached: (h) =>
    !h.load &&
    !h.timedOut &&
    !h.unhandled &&
    h.tests.every((t) => t.kind === `skip`)
      ? [`no test selected`]
      : [],
  driver: (h, observe) => {
    observe(
      `replay`,
      attempt(() => replayResult(record(h))),
    )
  },
  check: (_h, trace, o) => {
    const got = seen(trace, `replay`) as
      `fail` | `pass` | { couldNotRun?: string; threw?: string } | undefined
    // A replay that couldn't run says why.
    return typeof o === `object`
      ? (differs(
          `replay`,
          `replay`,
          typeof got === `object` && got.couldNotRun?.includes(o.couldNotRun),
          true,
        ) ?? pass)
      : (differs(`replay`, `replay`, got, o) ?? pass)
  },
  calibrations: [
    {
      name: `a replay that selected nothing passes`,
      law: `replay`,
      history: { constructed: `no test selected` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `replay` ? { ...o, value: `pass` } : o,
        ),
    },
    {
      name: `a replay that couldn't run gives no reason`,
      law: `replay`,
      history: { constructed: `no test selected` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `replay` ? { ...o, value: { couldNotRun: `` } } : o,
        ),
    },
  ],
})

// ---------- budget ----------

type BudgetH = {
  seed: number
  replay: {
    property: number
    unit: number
    seed: number | null
    path: string
    test: string
  }
}
oracleProperty({
  id: `bug-search.prefix.budget`,
  law: {
    statement: `For every exploration seed, the exploration runs with that seed and run multiplier 50; for every failure, its replay selects that failure's test by its own pattern, and its seed, path, property and unit when it has them.`,
    authority: `${DECIDED}: 5,000 runs, under a minute, through the run multiplier for now; confirm by exact replay.`,
    limits: `The variables' names are the framework's default prefix, ORACLE.`,
  },
  owns: [`src/prefix/run.ts#exploreEnv`, `src/prefix/run.ts#replayEnv`],
  histories: {
    arbitrary: fc.record({
      seed: fc.integer({ min: -(2 ** 31), max: 2 ** 31 - 1 }),
      replay: fc.record({
        property: fc.nat({ max: 3 }),
        unit: fc.nat({ max: 1 }),
        seed: fc.option(fc.integer({ min: -(2 ** 31), max: 2 ** 31 - 1 }), {
          nil: null,
        }),
        path: fc.constantFrom(`0`, `1:2:0`, `3:0:1:1`),
        test: fc.constantFrom(`^p(?: | > )u$`, `^s(?: | > )it's h0$`),
      }),
    }),
    runs: 100,
    fixedSeeds: [20261123],
    fixed: [
      {
        name: `a seeded replay`,
        history: {
          seed: 11,
          replay: {
            property: 0,
            unit: 0,
            seed: 5,
            path: `1:2:0`,
            test: `^p(?: | > )u$`,
          },
        },
      },
    ],
  },
  resolve: (h: BudgetH) => ({
    seed: h.seed,
    replay:
      h.replay.seed === null
        ? { property: prop(h.replay.property), test: h.replay.test }
        : {
            property: prop(h.replay.property),
            unit: `random seed: generated`,
            seed: h.replay.seed,
            path: h.replay.path,
            test: h.replay.test,
          },
  }),
  model: (p) => ({
    explore: {
      env: { ORACLE_SEED: String(p.seed), ORACLE_RUNS_MULTIPLIER: `50` },
    },
    replay: {
      env:
        `seed` in p.replay
          ? {
              ORACLE_SEED: String(p.replay.seed),
              ORACLE_PATH: p.replay.path,
              ORACLE_PROPERTY: p.replay.property,
              ORACLE_UNIT: p.replay.unit!,
            }
          : {},
      // The failure's own test pattern selects its test: the framework printed it for that test alone.
      test: p.replay.test,
    },
  }),
  driver: (p, observe) => {
    observe(
      `explore`,
      attempt(() => exploreEnv(p.seed)),
    )
    observe(
      `replay`,
      attempt(() => replayEnv(p.replay)),
    )
    observe(`multiplier`, RUNS_MULTIPLIER)
  },
  check: (_p, trace, o) =>
    differs(`explore`, `budget`, seen(trace, `explore`), o.explore) ??
    differs(`replay`, `budget`, seen(trace, `replay`), o.replay) ??
    differs(`multiplier`, `budget`, seen(trace, `multiplier`), 50) ??
    pass,
  calibrations: [
    {
      name: `the exploration runs the oracle's own budget`,
      law: `budget`,
      history: { fixed: `a seeded replay` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `explore`
            ? { ...o, value: { env: { ORACLE_SEED: `1` } } }
            : o,
        ),
    },
  ],
})

// ---------- cache ----------

type Contents = `x` | `y` | null
type CacheH = {
  files: { a: Contents; b: Contents }
  timeoutSec: number
  version: string
  // A replay of a generated failure has its seed and path; one of a fixed history has neither.
  run:
    | { seed: number }
    | {
        replay:
          | {
              property: string
              unit: string
              seed: number
              path: string
              test: string
            }
          | { property: string; test: string }
      }
  change:
    | `none`
    | `file`
    | `content`
    | `settings`
    | `snapshot`
    | `version`
    | `tree build`
    | `seed`
    | `replay`
}
const contents = fc.constantFrom<Contents>(`x`, `y`, null)
const cacheH: fc.Arbitrary<CacheH> = fc.record({
  files: fc.record({ a: contents, b: contents }),
  timeoutSec: fc.constantFrom(60, 120),
  version: fc.constantFrom(`aaaa`, `bbbb`),
  run: fc.oneof(
    fc.record({ seed: fc.integer({ min: 0, max: 3 }) }),
    fc.record({
      replay: fc.oneof(
        fc.record({
          property: fc.constantFrom(`p`, `q`),
          unit: fc.constantFrom(`u`),
          seed: fc.integer({ min: 0, max: 3 }),
          path: fc.constantFrom(`0`, `1`),
          test: fc.constantFrom(`^p(?: | > )u$`),
        }),
        fc.record({
          property: fc.constantFrom(`p`, `q`),
          test: fc.constantFrom(
            `^p(?: | > )fixed history: h0$`,
            `^lib(?: | > )p(?: | > )fixed history: h0$`,
          ),
        }),
      ),
    }),
  ),
  change: fc.constantFrom<CacheH[`change`]>(
    `none`,
    `file`,
    `content`,
    `settings`,
    `snapshot`,
    `version`,
    `tree build`,
    `seed`,
    `replay`,
  ),
})
const NAMES = {
  a: `t/a.oracle.property.test.ts`,
  b: `t/b.oracle.property.test.ts`,
} as const
type CacheInput = {
  job: OracleJob
  files: ReadonlyArray<readonly [string, string]>
  settings: { timeoutSec: number }
  snapshot: string
}
// A job as the command makes it: a tree named by its version in its build's folder (README, runtime state: the folder's
// hash covers the snapshot's path, its seal and treeSetup), and the environment of its exploration seed or replay.
const jobOf = (
  id: string,
  version: string,
  run: CacheH[`run`],
  build = `lib-1a2b`,
): OracleJob => ({
  id,
  tree: `/cache/trees/${build}/${version}`,
  ...(`seed` in run ? exploreEnv(run.seed) : replayEnv(run.replay)),
})
const inputOf = (c: CacheH): CacheInput => ({
  job: jobOf(`explore 0`, c.version, c.run),
  files: (Object.keys(NAMES) as Array<keyof typeof NAMES>).flatMap((k) =>
    c.files[k] === null ? [] : [[NAMES[k], c.files[k]] as [string, string]],
  ),
  settings: { timeoutSec: c.timeoutSec },
  // The snapshot build the trees were made from (its seal).
  snapshot: `seal-1`,
})
const changed = (c: CacheH): CacheInput => {
  const a = inputOf(c)
  switch (c.change) {
    case `none`:
      // The same run under another id, its files listed in another order.
      return {
        ...a,
        job: jobOf(`replay 7`, c.version, c.run),
        files: [...a.files].reverse(),
      }
    case `file`:
      return { ...a, files: [...a.files, [`t/c.oracle.property.test.ts`, `x`]] }
    case `content`:
      return {
        ...a,
        files: a.files.length
          ? a.files.map(([f, x], i) => [f, i === 0 ? `${x}!` : x])
          : [[NAMES.a, `x`]],
      }
    case `settings`:
      return {
        ...a,
        settings: { ...a.settings, timeoutSec: a.settings.timeoutSec + 1 },
      }
    case `snapshot`:
      // The same commit's tree after the snapshot was built again.
      return { ...a, snapshot: `seal-2` }
    case `version`:
      return { ...a, job: jobOf(`explore 0`, `${c.version}c`, c.run) }
    case `tree build`:
      // The same commit's tree, built with another treeSetup (bench-trees.setup: a changed treeSetup gets a new tree).
      return {
        ...a,
        job: jobOf(`explore 0`, c.version, c.run, `lib-3c4d`),
      }
    case `seed`:
      return {
        ...a,
        job: jobOf(
          `explore 0`,
          c.version,
          `seed` in c.run ? { seed: c.run.seed + 10 } : { seed: 0 },
        ),
      }
    case `replay`:
      return {
        ...a,
        job: jobOf(
          `explore 0`,
          c.version,
          !(`replay` in c.run)
            ? {
                replay: {
                  property: `p`,
                  unit: `u`,
                  seed: 0,
                  path: `0`,
                  test: `^p(?: | > )u$`,
                },
              }
            : `seed` in c.run.replay
              ? { replay: { ...c.run.replay, path: `${c.run.replay.path}:9` } }
              : // Another fixed history: only its selected test tells it apart.
                {
                  replay: {
                    ...c.run.replay,
                    test: `${c.run.replay.test.slice(0, -1)}1$`,
                  },
                },
        ),
      }
  }
}
const runKey = (c: CacheInput) =>
  cacheKey(c.job, c.files, c.settings, c.snapshot)
oracleProperty({
  id: `bug-search.prefix.cache`,
  law: {
    statement: `For every two runs, they share a cache key exactly when they have the same oracle files and contents, runner settings, snapshot build, version (the tree as built: its commit and its build's folder), and exploration seed or replayed failure; and a run stopped by the time limit, a run whose vitest ended without a report, and a run whose record holds an error outside any test are never cached.`,
    authority: `${README}, prefix, The run cache: "The same command again runs nothing; a changed oracle file, setting or seed runs again. A run is not kept when it was stopped by a time limit, when its vitest ended without its final report, or when an error outside any test came with it". ${DECIDED}: the cache key is the oracle contents, settings, version and seed or replay. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: the key also holds the snapshot build (its seal), so a rebuilt snapshot runs again; a run whose vitest crashed is not kept. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-30: a run whose record holds an error outside any test is not kept (it depends on the jobs that shared its batch). ${README}, runtime state: a tree's folder hash covers the snapshot's path, its seal and treeSetup.`,
    limits: `Two files at most, one changed input at a time.`,
  },
  owns: [`src/prefix/run.ts#cacheKey`, `src/prefix/run.ts#cacheable`],
  histories: {
    arbitrary: cacheH,
    runs: 100,
    fixedSeeds: [20261123],
    fixed: [
      {
        name: `changed content`,
        history: {
          files: { a: `x`, b: null },
          timeoutSec: 60,
          version: `aaaa`,
          run: { seed: 1 },
          change: `content`,
        },
      },
      // A fixed history's replay has no seed: only its selected test tells two replays apart.
      {
        name: `the tree built with another treeSetup`,
        history: {
          files: { a: `x`, b: null },
          timeoutSec: 60,
          version: `aaaa`,
          run: { seed: 1 },
          change: `tree build`,
        },
      },
      {
        name: `another fixed-history replay`,
        history: {
          files: { a: `x`, b: null },
          timeoutSec: 60,
          version: `aaaa`,
          run: {
            replay: { property: `p`, test: `^p(?: | > )fixed history: h0$` },
          },
          change: `replay`,
        },
      },
    ],
  },
  model: (c: CacheH) => ({ same: c.change === `none` }),
  driver: (c, observe) => {
    observe(
      `same`,
      attempt(() => runKey(inputOf(c)) === runKey(changed(c))),
    )
    const ran = {
      timedOut: false,
      reported: true,
      loadErrors: [],
      unhandled: [],
      tests: [],
    }
    observe(
      `cacheable`,
      attempt(() => ({
        timedOut: cacheable({ ...ran, timedOut: true }),
        crashed: cacheable({
          ...ran,
          reported: false,
          loadErrors: [
            `no record: vitest ended without one for this job (exit -9)`,
          ],
        }),
        unhandled: cacheable({
          ...ran,
          unhandled: [`Error: a rejection nobody awaited`],
        }),
        ran: cacheable(ran),
      })),
    )
  },
  check: (_c, trace, o) =>
    differs(`same`, `cache`, seen(trace, `same`), o.same) ??
    differs(`cacheable`, `cache`, seen(trace, `cacheable`), {
      timedOut: false,
      crashed: false,
      unhandled: false,
      ran: true,
    }) ??
    pass,
  calibrations: [
    {
      name: `a changed oracle file hits the old key`,
      law: `cache`,
      history: { fixed: `changed content` },
      corrupt: (trace) =>
        trace.map((o) => (o.checkpoint === `same` ? { ...o, value: true } : o)),
    },
  ],
})
