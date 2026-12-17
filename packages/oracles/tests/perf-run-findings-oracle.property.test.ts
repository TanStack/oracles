/**
 * This oracle owns the findings the runner derives from measured ladders,
 * retention checks, counters, Pass 0 results and CPU profiles, checked on the
 * values that the `src/perf-run-findings.ts` functions return. It owns
 * `src/perf-run-findings.ts`.
 *
 * ```ts
 * findSuspectUnflushedAsync(nodeLadders, browserLadders) // → ladders whose largest N ≥ 100 ran under 0.0005 ms
 * findProbeCalibrationWarnings(retention, counters) // → a control that was not freed; a mutation counter left at 0
 * findSlopeViolations(pass0Results, snippets) // → workloads whose steepest valid fit exceeds expectedMaxSlope
 * flaggedWorkloadIds(pass0Results, violations) // → super-linear workloads ∪ slope violations (Pass D's targets)
 * summarizeCpuProfile(nodes, resolveFrame, isHarness) // → the five target functions-at-a-position with the most self samples, as % of all
 * ```
 *
 * The hook: a workload can break its declared slope while every listed block
 * looks fine, because its steepest block is below the 0.75 listing cut or
 * above it only in maxObserved; the violation reads maxObserved, the
 * steepest valid fit of any block.
 *
 * Each finding is a pure function of its inputs, so the model restates each
 * rule over the generated inputs: a ladder's largest point, a retention
 * check's control, a counter's name and value, a workload's declared slope
 * and steepest fit, and a profile's self samples grouped by function, script
 * and 1-based line. The driver calls each function on the same inputs and
 * observes every field it returns.
 *
 * Limits: the browser ladder input is the runner's summary (largest N and the
 * subject's last point); CPU profiles are flat node lists, since self samples
 * do not depend on the call tree.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property'
import { classifyDivergences } from '../src/perf-analyzer'
import {
  findDivergences,
  findLowActivity,
  findProbeCalibrationWarnings,
  findSlopeViolations,
  findSuspectUnflushedAsync,
  findWarmupCollapses,
  flaggedWorkloadIds,
  flattenHeapProfile,
  summarizeCpuProfile,
} from '../src/perf-run-findings'
import type { Observation } from '../src/oracle-property'
import type { Pass0Finding, Pass0Result } from '../src/perf-run-pass0'

const AUTHORITY = `skills/oracles-performance/SKILL.md (probe self-calibration, unflushed-async trap, declared expectedMaxSlope, Pass D CPU attribution on flagged workloads); decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-17: design-grammar form C moves these findings into a pure module with its own oracle, and Pass D resolves frames through the source map like Pass 0 (A-1a)`

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  return trace.find((entry) => entry.checkpoint === `result`)?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

// ============================================================================
// Shared history grammar: one generated measurement campaign
// ============================================================================

type Speed = `unflushed` | `edge` | `real`

/** Median of a ladder's largest point: under, exactly at, or well above 0.0005 ms. */
const SPEED_MS: Record<Speed, number> = {
  unflushed: 0.0001,
  edge: 0.0005,
  real: 0.4,
}

interface LadderPlan {
  readonly largestN: 50 | 100 | 400
  readonly speed: Speed
}

interface WorkloadPlan {
  /** Slope of the steepest valid block (null: no valid block at all). */
  readonly steepest: 0.5 | 0.9 | 1 | 1.2 | 2 | null
  /** Whether that steepest block is also listed (b ≥ 0.75) or only in maxObserved. */
  readonly listed: boolean
  readonly expectedMaxSlope: 0.25 | 1 | 1.5 | null
}

type ProfileUrl = `x.mjs` | `` | `harness.mjs` | `node:inspector`

interface ProfilePlan {
  /** Self samples per frame; frames that share fn, url and line merge. */
  readonly frames: ReadonlyArray<{
    readonly fn: `a` | `b` | `` | `c`
    /** `harness.mjs` and `node:inspector` are the instrument's own frames. */
    readonly url: ProfileUrl
    readonly line: 0 | 4 | 9
    /** Minified bundles put everything on one line; the column tells functions apart. */
    readonly col: 0 | 7 | 30
    readonly hits: number
    /**
     * V8's per-line self ticks (positionTicks, 1-based lines). V8 charges a
     * native builtin (Array.prototype.shift) to its JavaScript caller, so
     * the caller's hottest line is where the builtin is called.
     */
    readonly lineTicks: ReadonlyArray<{
      readonly line: 1 | 2 | 5 | 9
      readonly ticks: number
    }>
  }>
}

interface FindingsPlan {
  readonly nodeLadders: ReadonlyArray<LadderPlan>
  readonly browserLadders: ReadonlyArray<LadderPlan>
  readonly retention: ReadonlyArray<`freed` | `held` | `null`>
  readonly counters: ReadonlyArray<{
    readonly name: `observedMutations` | `mutationCount` | `renders`
    readonly value: 0 | 3
  }> | null
  readonly workloads: ReadonlyArray<WorkloadPlan>
  readonly profile: ProfilePlan
}

const ladderArb: fc.Arbitrary<LadderPlan> = fc.record({
  largestN: fc.constantFrom<50 | 100 | 400>(50, 100, 400),
  speed: fc.constantFrom<Speed>(`unflushed`, `edge`, `real`),
})

const workloadArb: fc.Arbitrary<WorkloadPlan> = fc.record({
  steepest: fc.constantFrom<0.5 | 0.9 | 1 | 1.2 | 2 | null>(
    0.5,
    0.9,
    1,
    1.2,
    2,
    null,
  ),
  listed: fc.boolean(),
  expectedMaxSlope: fc.constantFrom<0.25 | 1 | 1.5 | null>(0.25, 1, 1.5, null),
})

const findingsPlanArb: fc.Arbitrary<FindingsPlan> = fc.record({
  nodeLadders: fc.array(ladderArb, { maxLength: 4 }),
  browserLadders: fc.array(ladderArb, { maxLength: 3 }),
  retention: fc.array(
    fc.constantFrom<`freed` | `held` | `null`>(`freed`, `held`, `null`),
    {
      maxLength: 3,
    },
  ),
  counters: fc.option(
    fc.array(
      fc.record({
        name: fc.constantFrom<
          `observedMutations` | `mutationCount` | `renders`
        >(`observedMutations`, `mutationCount`, `renders`),
        value: fc.constantFrom<0 | 3>(0, 3),
      }),
      { maxLength: 3 },
    ),
    { nil: null },
  ),
  workloads: fc.array(workloadArb, { minLength: 1, maxLength: 5 }),
  profile: fc.record({
    frames: fc.array(
      fc.record({
        fn: fc.constantFrom<`a` | `b` | `` | `c`>(`a`, `b`, ``, `c`),
        url: fc.constantFrom<ProfileUrl>(
          `x.mjs`,
          `x.mjs`,
          ``,
          `harness.mjs`,
          `node:inspector`,
        ),
        line: fc.constantFrom<0 | 4 | 9>(0, 4, 9),
        col: fc.constantFrom<0 | 7 | 30>(0, 7, 30),
        hits: fc.integer({ min: 0, max: 40 }),
        lineTicks: fc.array(
          fc.record({
            line: fc.constantFrom<1 | 2 | 5 | 9>(1, 2, 5, 9),
            ticks: fc.integer({ min: 1, max: 20 }),
          }),
          { maxLength: 4 },
        ),
      }),
      { maxLength: 10 },
    ),
  }),
})

// ============================================================================
// Inputs, as the runner hands them over
// ============================================================================

const finding = (id: string, b: number): Pass0Finding => ({
  b,
  bHi: b,
  r2: 1,
  counts: [1, 2, 4],
  fnName: `${id}-fn`,
  loc: `${id}.ts:1:1`,
  callsPerElem: 1,
})

function pass0ResultsOf(plan: FindingsPlan): Array<Pass0Result> {
  return plan.workloads.map((w, i) => {
    const id = `w${i}`
    const top = w.steepest === null ? null : finding(id, w.steepest)
    const shown = top && w.listed && top.b >= 0.75 ? [top] : []
    return {
      id,
      desc: undefined,
      sizes: [10, 20, 40],
      expectedMaxSlope: w.expectedMaxSlope,
      maxObserved: top,
      totalHits: [1, 2, 4],
      topSuperLinear: shown.filter((f) => f.b >= 1.35),
      topLogLinear: shown.filter((f) => f.b >= 1.12 && f.b < 1.35),
      topLinear: shown.filter((f) => f.b < 1.12),
      blockClusters: [],
      pairsWith: null,
      blocks: [],
    }
  })
}

function inputsOf(plan: FindingsPlan) {
  return {
    nodeLadders: Object.fromEntries(
      plan.nodeLadders.map((l, i) => [
        `node${i}`,
        {
          points: [
            { n: 10, medianMs: 1 },
            { n: l.largestN, medianMs: SPEED_MS[l.speed] },
          ],
        },
      ]),
    ),
    browserLadders: Object.fromEntries(
      plan.browserLadders.map((l, i) => [
        `browser${i}`,
        { maxN: l.largestN, aLast: { medianMs: SPEED_MS[l.speed] } },
      ]),
    ),
    retention: Object.fromEntries(
      plan.retention.map((r, i) => [
        `ret${i}`,
        r === `null` ? null : { controlFreed: r === `freed` },
      ]),
    ),
    counters:
      plan.counters === null
        ? null
        : Object.fromEntries(plan.counters.map((c) => [c.name, c.value])),
    pass0Results: pass0ResultsOf(plan),
    snippets: Object.fromEntries(
      plan.workloads.map((_, i) => [`w${i}`, { code: `w${i}` }]),
    ),
    profileNodes: plan.profile.frames.map((f) => ({
      hitCount: f.hits,
      callFrame: {
        functionName: f.fn,
        url: f.url,
        lineNumber: f.line,
        columnNumber: f.col,
      },
      positionTicks: f.lineTicks,
    })),
  }
}

// ============================================================================
// Model: each finding restated over the plan
// ============================================================================

/**
 * The resolver the driver injects: a frame's 0-based CDP position as a
 * 1-based `path:line:col`, `(native)` for frames without a script. Mapping
 * through a source map is the Pass 0 coverage-location law.
 */
const positionOf = (url: string, line0: number, col0: number): string =>
  url === `` ? `(native)` : `${url}:${line0 + 1}:${col0 + 1}`

/**
 * The harness predicate the driver injects: the runner's own script and
 * Node's internals are the instrument, not the target. Pass D promises the
 * target's self time, so these frames take no place among the top five; their
 * samples still count in the total, so a share stays a share of all CPU.
 */
const isHarnessUrl = (url: string): boolean =>
  url === `harness.mjs` || url.startsWith(`node:`)

function predictFindings(plan: FindingsPlan) {
  const unflushed: Array<unknown> = []
  plan.nodeLadders.forEach((l, i) => {
    if (l.largestN >= 100 && SPEED_MS[l.speed] < 0.0005) {
      unflushed.push([`node${i}`, `node`, l.largestN, SPEED_MS[l.speed]])
    }
  })
  plan.browserLadders.forEach((l, i) => {
    if (l.largestN >= 100 && SPEED_MS[l.speed] < 0.0005) {
      unflushed.push([`browser${i}`, `browser`, l.largestN, SPEED_MS[l.speed]])
    }
  })
  const warnings: Array<string> = []
  plan.retention.forEach((r, i) => {
    if (r === `held`) warnings.push(`retention:ret${i}`)
  })
  // The last value written for a counter name wins (it is one object key).
  const counterValues = new Map<string, number>()
  for (const c of plan.counters ?? []) counterValues.set(c.name, c.value)
  for (const [name, value] of counterValues) {
    if (/mutation/i.test(name) && value === 0) warnings.push(`counter:${name}`)
  }
  const violations: Array<unknown> = []
  plan.workloads.forEach((w, i) => {
    if (
      w.expectedMaxSlope !== null &&
      w.steepest !== null &&
      w.steepest > w.expectedMaxSlope
    ) {
      violations.push([
        `w${i}`,
        w.expectedMaxSlope,
        w.steepest,
        `w${i}-fn`,
        `w${i}.ts:1:1`,
        [1, 2, 4],
        `w${i}`,
      ])
    }
  })
  const flagged = new Set<string>()
  plan.workloads.forEach((w, i) => {
    if (w.steepest !== null && w.listed && w.steepest >= 1.35)
      flagged.add(`w${i}`)
  })
  for (const v of violations) flagged.add((v as Array<string>)[0]!)
  // Self samples grouped by function and resolved position; empty names labelled.
  const groups = new Map<
    string,
    {
      key: Array<string | number>
      hits: number
      order: number
      lineTicks: Map<number, number>
      url: string
    }
  >()
  let total = 0
  for (const f of plan.profile.frames) {
    if (f.hits <= 0) continue
    total += f.hits
    if (isHarnessUrl(f.url)) continue
    // Grouped by function and location; the group reports its first frame's
    // script and line (frames without a script share the location (native)).
    const key = [
      f.fn || `(anon)`,
      f.url || `(native)`,
      f.line + 1,
      positionOf(f.url, f.line, f.col),
    ]
    const k = `${key[0]}|${key[3]}`
    const g = groups.get(k) ?? {
      key,
      hits: 0,
      order: groups.size,
      lineTicks: new Map<number, number>(),
      url: f.url,
    }
    g.hits += f.hits
    for (const t of f.lineTicks) {
      g.lineTicks.set(t.line, (g.lineTicks.get(t.line) ?? 0) + t.ticks)
    }
    groups.set(k, g)
  }
  // A group's three hottest lines (ticks summed over its frames; ties by
  // line), each at its line's first column, as a share of all samples.
  const hotLinesOf = (g: {
    lineTicks: Map<number, number>
    url: string
  }): Array<[string, number]> =>
    [...g.lineTicks]
      .sort((a, z) => z[1] - a[1] || a[0] - z[0])
      .slice(0, 3)
      .map(([line, ticks]) => [
        positionOf(g.url, line - 1, 0),
        Number(((ticks / total) * 100).toFixed(1)),
      ])
  const top = [...groups.values()]
    .sort((a, z) => z.hits - a.hits || a.order - z.order)
    .slice(0, 5)
    .map((g) => [
      ...g.key,
      total > 0 ? Number(((g.hits / total) * 100).toFixed(1)) : 0,
      hotLinesOf(g),
    ])
  return {
    crashed: false,
    unflushed,
    warnings,
    violations,
    flagged: [...flagged].sort(),
    profile: { totalHits: total, top },
  }
}

function reachedFindings(plan: FindingsPlan): Array<string> {
  const p = predictFindings(plan)
  const st: Array<string> = []
  if (p.unflushed.length > 0) st.push(`unflushed`)
  if (
    [...plan.nodeLadders, ...plan.browserLadders].some(
      (l) => l.speed === `edge` && l.largestN >= 100,
    )
  ) {
    st.push(`unflushed-edge`)
  }
  if (p.warnings.some((w) => w.startsWith(`retention`))) st.push(`held-control`)
  if (p.warnings.some((w) => w.startsWith(`counter`)))
    st.push(`zero-mutation-counter`)
  if (
    plan.workloads.some(
      (w) => w.steepest !== null && w.steepest === w.expectedMaxSlope,
    )
  ) {
    st.push(`slope-at-declared-max`)
  }
  if (
    plan.workloads.some(
      (w) =>
        w.expectedMaxSlope !== null &&
        w.steepest !== null &&
        w.steepest > w.expectedMaxSlope &&
        (!w.listed || w.steepest < 0.75),
    )
  ) {
    st.push(`violation-only-in-maxObserved`)
  }
  const sampled = plan.profile.frames.filter((f) => f.hits > 0)
  const targetFrames = sampled.filter((f) => !isHarnessUrl(f.url))
  const merged = new Set(
    targetFrames.map((f) => `${f.fn}|${positionOf(f.url, f.line, f.col)}`),
  )
  if (merged.size < targetFrames.length) st.push(`profile-frames-merge`)
  if (merged.size > 5) st.push(`profile-capped`)
  // Hot lines: a group whose frames tick on the same line, or on more than three lines.
  const groupLines = new Map<string, Array<number>>()
  for (const f of targetFrames) {
    const k = `${f.fn}|${positionOf(f.url, f.line, f.col)}`
    groupLines.set(k, [
      ...(groupLines.get(k) ?? []),
      ...f.lineTicks.map((t) => t.line),
    ])
  }
  for (const lines of groupLines.values()) {
    if (new Set(lines).size < lines.length) st.push(`hot-lines-merge`)
    if (new Set(lines).size > 3) st.push(`hot-lines-capped`)
  }
  const harnessHits = Math.max(
    0,
    ...sampled.filter((f) => isHarnessUrl(f.url)).map((f) => f.hits),
  )
  if (targetFrames.some((f) => f.hits < harnessHits)) {
    st.push(`harness-outranks-target`)
  }
  const scripted = plan.profile.frames.filter((f) => f.hits > 0 && f.url !== ``)
  if (
    scripted.some((a) =>
      scripted.some(
        (z) => a.fn === z.fn && a.line === z.line && a.col !== z.col,
      ),
    )
  ) {
    st.push(`same-line-different-column`)
  }
  return st
}

oracleProperty({
  id: `perf-run-findings.derived-findings`,
  owns: [`src/perf-run-findings.ts`],
  law: {
    statement: `For every measurement campaign: a ladder whose largest point has N ≥ 100 and a median under 0.0005 ms is a suspect unflushed async workload; a retention check whose control slot was not freed (controlFreed false) and a counter whose name mentions mutation and reads 0 each give one probe-calibration warning; a workload whose steepest valid fit (maxObserved, else its first listed block) exceeds its declared expectedMaxSlope is a slope violation carrying that fit (slope, fnName, location, counts) and the workload's snippet, and a fit equal to the declared slope is not; Pass D profiles every super-linear workload and every slope violation; a CPU profile summary resolves each frame's line and column with the injected resolver, groups self samples by function name (empty: (anon)) and resolved location, so two functions on one minified line stay apart, and reports, for each of the five largest groups outside the harness, its three hottest lines (positionTicks summed over the group's frames, ties by line, located at the line's first column, as a percentage of all samples, 1 decimal: where a builtin the function calls spends its time), (frames whose script the injected harness predicate names; their samples still count in the total) with their script (empty: (native)), 1-based line and location as a percentage of all samples, 1 decimal, ties in first-seen order.`,
    authority: AUTHORITY,
    limits: `Browser ladders are the runner's summary; CPU profile nodes are flat.`,
  },
  histories: {
    arbitrary: findingsPlanArb,
    runs: 100,
    fixedSeeds: [20261217],
    states: [
      `unflushed`,
      `unflushed-edge`,
      `held-control`,
      `zero-mutation-counter`,
      `violation-only-in-maxObserved`,
      `slope-at-declared-max`,
      `profile-frames-merge`,
      `profile-capped`,
      `same-line-different-column`,
      `harness-outranks-target`,
      `hot-lines-merge`,
      `hot-lines-capped`,
    ],
    constructed: [
      {
        name: `every-finding`,
        enters: [
          `unflushed`,
          `unflushed-edge`,
          `held-control`,
          `zero-mutation-counter`,
          `violation-only-in-maxObserved`,
          `slope-at-declared-max`,
        ],
        build: (base: FindingsPlan): FindingsPlan => ({
          ...base,
          nodeLadders: [
            { largestN: 400, speed: `unflushed` },
            { largestN: 100, speed: `edge` },
            ...base.nodeLadders.slice(0, 1),
          ],
          browserLadders: [{ largestN: 100, speed: `unflushed` }],
          retention: [`held`, `freed`, `null`],
          counters: [
            { name: `observedMutations`, value: 0 },
            { name: `renders`, value: 0 },
          ],
          workloads: [
            { steepest: 0.5, listed: false, expectedMaxSlope: 0.25 },
            { steepest: 2, listed: true, expectedMaxSlope: 1.5 },
            { steepest: 1, listed: true, expectedMaxSlope: 1 },
            ...base.workloads.slice(0, 2),
          ],
        }),
      },
      {
        name: `busy-profile`,
        enters: [
          `profile-frames-merge`,
          `profile-capped`,
          `same-line-different-column`,
          `harness-outranks-target`,
          `hot-lines-merge`,
          `hot-lines-capped`,
        ],
        build: (base: FindingsPlan): FindingsPlan => ({
          ...base,
          profile: {
            frames: [
              {
                fn: `a`,
                url: `x.mjs`,
                line: 0,
                col: 7,
                hits: 9,
                lineTicks: [
                  { line: 5, ticks: 6 },
                  { line: 1, ticks: 3 },
                ],
              },
              {
                fn: `a`,
                url: `x.mjs`,
                line: 0,
                col: 7,
                hits: 3,
                lineTicks: [
                  { line: 5, ticks: 2 },
                  { line: 2, ticks: 3 },
                  { line: 9, ticks: 1 },
                ],
              },
              {
                fn: `a`,
                url: `x.mjs`,
                line: 0,
                col: 30,
                hits: 4,
                lineTicks: [],
              },
              {
                fn: `b`,
                url: `x.mjs`,
                line: 9,
                col: 0,
                hits: 5,
                lineTicks: [],
              },
              { fn: ``, url: ``, line: 0, col: 0, hits: 5, lineTicks: [] },
              {
                fn: `c`,
                url: `x.mjs`,
                line: 0,
                col: 0,
                hits: 2,
                lineTicks: [],
              },
              {
                fn: `b`,
                url: `x.mjs`,
                line: 0,
                col: 0,
                hits: 1,
                lineTicks: [],
              },
              { fn: `c`, url: ``, line: 9, col: 7, hits: 1, lineTicks: [] },
              { fn: `a`, url: ``, line: 9, col: 0, hits: 0, lineTicks: [] },
              {
                fn: `a`,
                url: `harness.mjs`,
                line: 4,
                col: 0,
                hits: 20,
                lineTicks: [],
              },
            ],
          },
        }),
      },
    ],
  },
  reached: reachedFindings,
  model: (plan) => predictFindings(plan),
  driver: (plan, observe) => {
    const i = inputsOf(plan)
    try {
      const violations = findSlopeViolations(i.pass0Results, i.snippets)
      const profile = summarizeCpuProfile(
        i.profileNodes,
        positionOf,
        isHarnessUrl,
      )
      observe(`result`, {
        crashed: false,
        unflushed: findSuspectUnflushedAsync(
          i.nodeLadders,
          i.browserLadders,
        ).map((u) => [u.id, u.env, u.n, u.medianMs]),
        warnings: findProbeCalibrationWarnings(i.retention, i.counters).map(
          (w) =>
            w.startsWith(`retentionChecks.`)
              ? `retention:${w.slice(`retentionChecks.`.length).split(`:`)[0]}`
              : `counter:${w.slice(`runCounters.`.length).split(` `)[0]}`,
        ),
        violations: violations.map((v) => [
          v.id,
          v.maxAllowed,
          v.observedSlope,
          v.fnName,
          v.loc,
          [...v.counts],
          (v.snippet as { code: string } | null)?.code ?? null,
        ]),
        flagged: [...flaggedWorkloadIds(i.pass0Results, violations)].sort(),
        profile: {
          totalHits: profile.totalHits,
          top: profile.topFunctions.map((f) => [
            f.fnName,
            f.url,
            f.line,
            f.loc,
            f.selfPct,
            f.hotLines.map((h) => [h.loc, h.pct]),
          ]),
        },
      })
    } catch (error) {
      observe(`result`, { crashed: true, error: String(error) })
    }
  },
  check: (_plan, trace, expected) =>
    differs(`result`, `derived-findings`, readResult(trace), expected) ?? pass,
  calibrations: [
    {
      name: `violation-read-from-listed-blocks-only`,
      history: { constructed: `every-finding` },
      law: `derived-findings`,
      corrupt: (trace) => {
        const cur = readResult<{ violations: Array<Array<unknown>> }>(trace)
        return replaceResult({
          ...cur,
          violations: cur.violations.filter((v) => v[0] !== `w0`),
        })
      },
    },
  ],
})

// ============================================================================
// Law 2: measurement checks the runner owns (cross-instrument divergence,
// warmup collapse, low activity)
// ============================================================================

/**
 * Three checks an agent was told to run by hand, now part of the runner.
 * Divergence compares a workload's slopes across instruments: wall time
 * (its ladder), allocation (its ladder), work (the Pass 0 block with the
 * steepest fit) and all block hits (Pass 0 total hits), then classifies them
 * with `classifyDivergences`, whose thresholds the perf-analyzer oracle
 * judges. A warmup collapse is a largest-size point whose sample tail fell
 * below a tenth of its head: the JIT optimized the work away, so the number
 * is not a measurement. Low activity is a Pass 0 workload that recorded
 * fewer than 10 block hits at every size: the library barely ran.
 *
 * A workload ran at 0, 1, 2 or 4 sizes (`sizes`): a Theil–Sen slope needs
 * two, and a ladder whose every size failed has no point to judge.
 */
interface MeasuredWorkloadPlan {
  readonly inLadders: boolean
  readonly inPass0: boolean
  readonly bWall: 0 | 1 | 2
  readonly bAlloc: 1 | 2 | null
  readonly bWork: 0 | 1 | 2 | null
  readonly maxWork: 1 | 50
  readonly hits: `growing` | `tiny` | `ten` | `zero-at-largest`
  readonly warmup: `steady` | `collapsed` | `edge` | `absent`
  readonly cold: boolean
  readonly sizes: 0 | 1 | 2 | 4
}

const measuredArb: fc.Arbitrary<ReadonlyArray<MeasuredWorkloadPlan>> = fc.array(
  fc.record({
    inLadders: fc.boolean(),
    inPass0: fc.boolean(),
    bWall: fc.constantFrom<0 | 1 | 2>(0, 1, 2),
    bAlloc: fc.constantFrom<1 | 2 | null>(1, 2, null),
    bWork: fc.constantFrom<0 | 1 | 2 | null>(0, 1, 2, null),
    maxWork: fc.constantFrom<1 | 50>(1, 50),
    hits: fc.constantFrom<MeasuredWorkloadPlan[`hits`]>(
      `growing`,
      `tiny`,
      `ten`,
      `zero-at-largest`,
    ),
    warmup: fc.constantFrom<MeasuredWorkloadPlan[`warmup`]>(
      `steady`,
      `collapsed`,
      `edge`,
      `absent`,
    ),
    cold: fc.boolean(),
    sizes: fc.constantFrom<0 | 1 | 2 | 4>(4, 4, 2, 1, 0),
  }),
  { minLength: 1, maxLength: 6 },
)

const MEASURED_SIZES = [10, 20, 40, 80]

const HITS: Record<MeasuredWorkloadPlan[`hits`], Array<number>> = {
  growing: [100, 400, 1600, 6400],
  tiny: [2, 3, 4, 9],
  ten: [2, 4, 8, 10],
  'zero-at-largest': [5, 3, 1, 0],
}

/** Head and tail sample means: a collapse is a tail below a tenth of the head. */
const WARMUP: Record<
  MeasuredWorkloadPlan[`warmup`],
  { head: number; tail: number } | null
> = {
  steady: { head: 1, tail: 0.9 },
  collapsed: { head: 1, tail: 0.05 },
  edge: { head: 1, tail: 0.1 },
  absent: null,
}

function measuredInputs(plan: ReadonlyArray<MeasuredWorkloadPlan>) {
  const pass0Results: Array<Pass0Result> = []
  const ladders: Record<string, unknown> = {}
  plan.forEach((w, i) => {
    const id = `m${i}`
    const sizes = MEASURED_SIZES.slice(0, w.sizes)
    if (w.inPass0) {
      const top =
        w.bWork === null
          ? null
          : { ...finding(id, w.bWork), counts: [1, 1, 1, w.maxWork] }
      pass0Results.push({
        id,
        desc: undefined,
        sizes,
        expectedMaxSlope: null,
        maxObserved: top,
        totalHits: HITS[w.hits].slice(0, w.sizes),
        topSuperLinear: [],
        topLogLinear: [],
        topLinear: [],
        blockClusters: [],
        pairsWith: null,
        blocks: [],
      })
    }
    if (w.inLadders) {
      const warm = WARMUP[w.warmup]
      ladders[id] = {
        bWall: w.bWall,
        bAlloc: w.bAlloc,
        cold: w.cold,
        points: sizes.map((n) => ({
          n,
          medianMs: 1,
          ...(warm ? { warmup: { headMs: warm.head, tailMs: warm.tail } } : {}),
        })),
      }
    }
  })
  return { pass0Results, ladders }
}

/** Theil–Sen slope of log(hits) on log(N): the model's own median of pairwise slopes. */
function logLogTheilSen(ys: ReadonlyArray<number>): number {
  const slopes: Array<number> = []
  for (let a = 0; a < ys.length; a++) {
    for (let b = a + 1; b < ys.length; b++) {
      slopes.push(
        (Math.log(ys[b]!) - Math.log(ys[a]!)) /
          (Math.log(MEASURED_SIZES[b]!) - Math.log(MEASURED_SIZES[a]!)),
      )
    }
  }
  slopes.sort((x, z) => x - z)
  const mid = slopes.length >> 1
  return slopes.length % 2
    ? slopes[mid]!
    : (slopes[mid - 1]! + slopes[mid]!) / 2
}

function predictMeasured(plan: ReadonlyArray<MeasuredWorkloadPlan>) {
  const divergenceInputs: Array<unknown> = []
  const collapses: Array<unknown> = []
  const lowActivity: Array<unknown> = []
  plan.forEach((w, i) => {
    const id = `m${i}`
    const p0 = w.inPass0
    const hits = HITS[w.hits].slice(0, w.sizes)
    if (w.inLadders) {
      divergenceInputs.push([
        id,
        {
          bWall: w.bWall,
          bAlloc: w.bAlloc,
          bWork: p0 && w.bWork !== null ? w.bWork : null,
          bBlocks:
            p0 && hits.length >= 2 && hits.every((h) => h > 0)
              ? Number(logLogTheilSen(hits).toFixed(2))
              : null,
          maxWork: p0 && w.bWork !== null ? w.maxWork : null,
          isCold: w.cold,
        },
      ])
      const warm = WARMUP[w.warmup]
      const largest = MEASURED_SIZES[w.sizes - 1]
      if (largest !== undefined && warm && warm.tail < 0.1 * warm.head) {
        collapses.push([id, largest, warm.head, warm.tail])
      }
    }
    // No sizes recorded counts as no hits.
    const maxHits = Math.max(0, ...hits)
    if (p0 && maxHits < 10) lowActivity.push([id, maxHits])
  })
  return {
    crashed: false,
    divergenceInputs,
    flagsAreClassified: true,
    collapses,
    lowActivity,
  }
}

oracleProperty({
  id: `perf-run-findings.measurement-checks`,
  owns: [
    `src/perf-run-findings.ts#findDivergences`,
    `src/perf-run-findings.ts#findWarmupCollapses`,
    `src/perf-run-findings.ts#findLowActivity`,
  ],
  law: {
    statement: `For every set of measured workloads: each workload with a Node ladder gets a divergence report whose input is its ladder's wall and allocation slopes, its Pass 0 steepest-block slope and that block's final count (null without a Pass 0 result), the Theil–Sen log-log slope of its Pass 0 total hits (2 decimals; null with fewer than two sizes or when any total is 0) and its cold flag, and whose flags are classifyDivergences of that input; a ladder whose largest point's sample tail is below a tenth of its head is a warmup collapse; a Pass 0 workload with fewer than 10 block hits at every size (or no sizes) is low activity, reported with its largest total (0 without sizes).`,
    authority: `skills/oracles-performance/SKILL.md (cross-instrument divergence is mandatory; check WARMUP_COLLAPSE / LOW_OR_ZERO_ACTIVITY); decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-17 (A-4): agents must not have to wire anything; the runner does all of these`,
    limits: `classifyDivergences thresholds are judged by the perf-analyzer oracle; a constant-work workload is not low activity unless it ran fewer than 10 blocks.`,
  },
  histories: {
    arbitrary: measuredArb,
    runs: 100,
    fixedSeeds: [20261217],
    states: [
      `paired-instruments`,
      `ladder-without-pass0`,
      `warmup-collapse`,
      `collapse-edge`,
      `low-activity`,
      `zero-total-hits`,
      `single-size`,
      `two-sizes`,
      `ladder-without-points`,
      `hits-at-threshold`,
    ],
    constructed: [
      {
        name: `every-check`,
        enters: [
          `paired-instruments`,
          `ladder-without-pass0`,
          `warmup-collapse`,
          `collapse-edge`,
          `low-activity`,
          `zero-total-hits`,
        ],
        build: (
          base: ReadonlyArray<MeasuredWorkloadPlan>,
        ): ReadonlyArray<MeasuredWorkloadPlan> => [
          {
            ...base[0]!,
            inLadders: true,
            inPass0: true,
            bWork: 0,
            bWall: 2,
            hits: `growing`,
            warmup: `collapsed`,
            sizes: 4,
          },
          {
            ...base[0]!,
            inLadders: true,
            inPass0: false,
            warmup: `edge`,
            sizes: 4,
          },
          {
            ...base[0]!,
            inLadders: false,
            inPass0: true,
            hits: `tiny`,
            sizes: 4,
          },
          {
            ...base[0]!,
            inLadders: true,
            inPass0: true,
            bWork: 1,
            hits: `zero-at-largest`,
            sizes: 4,
          },
          ...base.slice(1, 3),
        ],
      },
      {
        name: `size-edges`,
        enters: [
          `single-size`,
          `two-sizes`,
          `ladder-without-points`,
          `hits-at-threshold`,
        ],
        build: (
          base: ReadonlyArray<MeasuredWorkloadPlan>,
        ): ReadonlyArray<MeasuredWorkloadPlan> => [
          {
            ...base[0]!,
            inLadders: true,
            inPass0: true,
            hits: `growing`,
            sizes: 1,
          },
          {
            ...base[0]!,
            inLadders: true,
            inPass0: true,
            hits: `growing`,
            sizes: 2,
          },
          {
            ...base[0]!,
            inLadders: true,
            inPass0: true,
            warmup: `collapsed`,
            sizes: 0,
          },
          { ...base[0]!, inPass0: true, hits: `ten`, sizes: 4 },
          ...base.slice(1, 3),
        ],
      },
    ],
  },
  reached: (plan) => {
    const st: Array<string> = []
    if (plan.some((w) => w.inLadders && w.inPass0 && w.bWork !== null))
      st.push(`paired-instruments`)
    if (plan.some((w) => w.inLadders && !w.inPass0))
      st.push(`ladder-without-pass0`)
    const measured = (w: MeasuredWorkloadPlan): boolean =>
      w.inLadders && w.sizes > 0
    if (plan.some((w) => measured(w) && w.warmup === `collapsed`))
      st.push(`warmup-collapse`)
    if (plan.some((w) => measured(w) && w.warmup === `edge`))
      st.push(`collapse-edge`)
    if (plan.some((w) => w.inPass0 && w.hits === `tiny` && w.sizes > 0))
      st.push(`low-activity`)
    if (
      plan.some(
        (w) =>
          measured(w) &&
          w.inPass0 &&
          w.hits === `zero-at-largest` &&
          w.sizes === 4,
      )
    ) {
      st.push(`zero-total-hits`)
    }
    const paired = (w: MeasuredWorkloadPlan): boolean =>
      w.inLadders && w.inPass0 && w.hits !== `zero-at-largest`
    if (plan.some((w) => paired(w) && w.sizes === 1)) st.push(`single-size`)
    if (plan.some((w) => paired(w) && w.sizes === 2)) st.push(`two-sizes`)
    if (plan.some((w) => w.inLadders && w.sizes === 0))
      st.push(`ladder-without-points`)
    if (plan.some((w) => w.inPass0 && w.hits === `ten` && w.sizes === 4))
      st.push(`hits-at-threshold`)
    return st
  },
  model: (plan) => predictMeasured(plan),
  driver: (plan, observe) => {
    const { pass0Results, ladders } = measuredInputs(plan)
    try {
      const reports = findDivergences(
        pass0Results,
        ladders as Parameters<typeof findDivergences>[1],
      )
      observe(`result`, {
        crashed: false,
        divergenceInputs: reports.map((r) => [r.id, r.input]),
        flagsAreClassified: reports.every(
          (r) =>
            JSON.stringify(r.flags) ===
            JSON.stringify(classifyDivergences(r.input)),
        ),
        collapses: findWarmupCollapses(
          ladders as Parameters<typeof findWarmupCollapses>[0],
        ).map((c) => [c.id, c.n, c.headMs, c.tailMs]),
        lowActivity: findLowActivity(pass0Results).map((l) => [
          l.id,
          l.maxHits,
        ]),
      })
    } catch (error) {
      observe(`result`, { crashed: true, error: String(error) })
    }
  },
  check: (_plan, trace, expected) =>
    differs(`result`, `measurement-checks`, readResult(trace), expected) ??
    pass,
  calibrations: [
    {
      name: `checks-not-run`,
      history: { constructed: `every-check` },
      law: `measurement-checks`,
      corrupt: () =>
        replaceResult({
          crashed: false,
          divergenceInputs: [],
          flagsAreClassified: true,
          collapses: [],
          lowActivity: [],
        }),
    },
  ],
})

// ============================================================================
// Law: a sampled heap profile as profile nodes
// ============================================================================

/**
 * V8's sampling heap profiler records a call tree whose nodes carry the
 * bytes allocated in that frame (selfSize). Allocation attribution reads it
 * with the CPU profile summary, so the tree becomes profile nodes: one per
 * tree node, depth first, with the node's call frame and its selfSize as its
 * weight (hitCount). The runner only records the tree; this is analysis.
 */
interface HeapTreePlan {
  readonly fn: `a` | `b` | ``
  readonly selfSize: 0 | 1024 | 4096
  readonly children: ReadonlyArray<HeapTreePlan>
}

/** Trees at most 4 levels deep: real allocation stacks, small enough to read. */
const heapLevel = (depth: number): fc.Arbitrary<HeapTreePlan> =>
  fc.record({
    fn: fc.constantFrom<HeapTreePlan[`fn`]>(`a`, `b`, ``),
    selfSize: fc.constantFrom<HeapTreePlan[`selfSize`]>(0, 1024, 4096),
    children:
      depth >= 3
        ? fc.constant([])
        : fc.array(heapLevel(depth + 1), { maxLength: 3 }),
  })
const heapTreeArb = heapLevel(0)

let heapIds = 0
function heapTreeOf(p: HeapTreePlan, depth = 0): unknown {
  heapIds++
  return {
    id: heapIds,
    selfSize: p.selfSize,
    callFrame: {
      functionName: p.fn,
      url: `x.mjs`,
      lineNumber: depth,
      columnNumber: 0,
    },
    children: p.children.map((c) => heapTreeOf(c, depth + 1)),
  }
}

function predictFlat(p: HeapTreePlan, depth = 0): Array<unknown> {
  return [
    [p.fn, depth, p.selfSize],
    ...p.children.flatMap((c) => predictFlat(c, depth + 1)),
  ]
}

const countNodes = (p: HeapTreePlan): number =>
  1 + p.children.reduce((a, c) => a + countNodes(c), 0)

oracleProperty({
  id: `perf-run-findings.heap-profile-nodes`,
  owns: [`src/perf-run-findings.ts#flattenHeapProfile`],
  law: {
    statement: `For every sampled heap profile tree, flattenHeapProfile returns one profile node per tree node, depth first (a node before its children, children in order), each with the node's call frame and its selfSize as hitCount, so summarizeCpuProfile attributes bytes the way it attributes samples.`,
    authority: `${AUTHORITY}; Kyle Mathews 2026-12-17: "the runner should never process any data — just record" (the heap tree is recorded raw; attribution is analysis)`,
    limits: `Heap samples name a function, not a line: allocation attribution has no hot lines.`,
  },
  histories: {
    arbitrary: heapTreeArb,
    runs: 100,
    fixedSeeds: [20261217],
    states: [`nested-tree`, `zero-byte-nodes`],
    constructed: [
      {
        name: `nested-tree`,
        enters: [`nested-tree`, `zero-byte-nodes`],
        build: (): HeapTreePlan => ({
          fn: ``,
          selfSize: 0,
          children: [
            {
              fn: `a`,
              selfSize: 4096,
              children: [{ fn: `b`, selfSize: 1024, children: [] }],
            },
            { fn: `b`, selfSize: 1024, children: [] },
          ],
        }),
      },
    ],
  },
  reached: (p) => [
    ...(p.children.some((c) => c.children.length > 0) ? [`nested-tree`] : []),
    ...(JSON.stringify(p).includes(`"selfSize":0`) ? [`zero-byte-nodes`] : []),
  ],
  model: (p) => ({
    crashed: false,
    nodes: predictFlat(p),
    count: countNodes(p),
  }),
  driver: (p, observe) => {
    try {
      const nodes = flattenHeapProfile(heapTreeOf(p) as never)
      observe(`result`, {
        crashed: false,
        nodes: nodes.map((n) => [
          n.callFrame.functionName,
          n.callFrame.lineNumber,
          n.hitCount,
        ]),
        count: nodes.length,
      })
    } catch (error) {
      observe(`result`, { crashed: true, error: String(error) })
    }
  },
  check: (_p, trace, expected) =>
    differs(`result`, `heap-profile-nodes`, readResult(trace), expected) ??
    pass,
  calibrations: [
    {
      name: `children-dropped`,
      history: { constructed: `nested-tree` },
      law: `heap-profile-nodes`,
      corrupt: (trace) => {
        const cur = readResult<{ nodes: Array<unknown> }>(trace)
        return replaceResult({ ...cur, nodes: cur.nodes.slice(0, 1), count: 1 })
      },
    },
  ],
})
