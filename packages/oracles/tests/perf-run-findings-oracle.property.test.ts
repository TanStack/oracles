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
 * summarizeCpuProfile(nodes, resolveFrame) // → the five functions-at-a-position with the most self samples, as %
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
import {
  findProbeCalibrationWarnings,
  findSlopeViolations,
  findSuspectUnflushedAsync,
  flaggedWorkloadIds,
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

interface ProfilePlan {
  /** Self samples per frame; frames that share fn, url and line merge. */
  readonly frames: ReadonlyArray<{
    readonly fn: `a` | `b` | `` | `c`
    readonly url: `x.mjs` | ``
    readonly line: 0 | 4 | 9
    /** Minified bundles put everything on one line; the column tells functions apart. */
    readonly col: 0 | 7 | 30
    readonly hits: number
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
        url: fc.constantFrom<`x.mjs` | ``>(`x.mjs`, ``),
        line: fc.constantFrom<0 | 4 | 9>(0, 4, 9),
        col: fc.constantFrom<0 | 7 | 30>(0, 7, 30),
        hits: fc.integer({ min: 0, max: 40 }),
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
        r === `null` ? null : { d1Freed: r === `freed` },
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
    { key: Array<string | number>; hits: number; order: number }
  >()
  let total = 0
  for (const f of plan.profile.frames) {
    if (f.hits <= 0) continue
    total += f.hits
    // Grouped by function and location; the group reports its first frame's
    // script and line (frames without a script share the location (native)).
    const key = [
      f.fn || `(anon)`,
      f.url || `(native)`,
      f.line + 1,
      positionOf(f.url, f.line, f.col),
    ]
    const k = `${key[0]}|${key[3]}`
    const g = groups.get(k)
    if (g) g.hits += f.hits
    else groups.set(k, { key, hits: f.hits, order: groups.size })
  }
  const top = [...groups.values()]
    .sort((a, z) => z.hits - a.hits || a.order - z.order)
    .slice(0, 5)
    .map((g) => [
      ...g.key,
      total > 0 ? Number(((g.hits / total) * 100).toFixed(1)) : 0,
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
  const merged = new Set(
    plan.profile.frames
      .filter((f) => f.hits > 0)
      .map((f) => `${f.fn}|${positionOf(f.url, f.line, f.col)}`),
  )
  if (merged.size < plan.profile.frames.filter((f) => f.hits > 0).length) {
    st.push(`profile-frames-merge`)
  }
  if (merged.size > 5) st.push(`profile-capped`)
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
    statement: `For every measurement campaign: a ladder whose largest point has N ≥ 100 and a median under 0.0005 ms is a suspect unflushed async workload; a retention check whose control (d1) was not freed and a counter whose name mentions mutation and reads 0 each give one probe-calibration warning; a workload whose steepest valid fit (maxObserved, else its first listed block) exceeds its declared expectedMaxSlope is a slope violation carrying that fit (slope, fnName, location, counts) and the workload's snippet, and a fit equal to the declared slope is not; Pass D profiles every super-linear workload and every slope violation; a CPU profile summary resolves each frame's line and column with the injected resolver, groups self samples by function name (empty: (anon)) and resolved location, so two functions on one minified line stay apart, and reports the five largest groups with their script (empty: (native)), 1-based line and location as a percentage of all samples, 1 decimal, ties in first-seen order.`,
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
        ],
        build: (base: FindingsPlan): FindingsPlan => ({
          ...base,
          profile: {
            frames: [
              { fn: `a`, url: `x.mjs`, line: 0, col: 7, hits: 9 },
              { fn: `a`, url: `x.mjs`, line: 0, col: 7, hits: 3 },
              { fn: `a`, url: `x.mjs`, line: 0, col: 30, hits: 4 },
              { fn: `b`, url: `x.mjs`, line: 9, col: 0, hits: 5 },
              { fn: ``, url: ``, line: 0, col: 0, hits: 5 },
              { fn: `c`, url: `x.mjs`, line: 0, col: 0, hits: 2 },
              { fn: `b`, url: `x.mjs`, line: 0, col: 0, hits: 1 },
              { fn: `c`, url: ``, line: 9, col: 7, hits: 1 },
              { fn: `a`, url: ``, line: 9, col: 0, hits: 0 },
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
      const profile = summarizeCpuProfile(i.profileNodes, positionOf)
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
