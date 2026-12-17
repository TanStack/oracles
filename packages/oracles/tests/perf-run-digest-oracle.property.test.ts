/**
 * This oracle owns the agent digest, the one file an agent reads instead of
 * the raw report. It is checked on the object `buildPerfDigest(report)`
 * returns, and it owns `src/perf-run-digest.ts`. The digest promises every
 * anomaly with its evidence, one short line per clean workload, and a size
 * that stays proportionate however much the target and spec produced.
 *
 * ```ts
 * buildPerfDigest(report).superLinearClusters // → every super-linear workload, with its cluster and snippet
 * buildPerfDigest(report).linearHotspots      // → one line per linear workload: top block and its calls per element
 * buildPerfDigest(report).counters            // → small values verbatim, large ones as { omittedBytes }
 * JSON.stringify(buildPerfDigest(report)).length // → ≤ 8 KB + 400 B·workloads + 4 KB·anomalies + free-form budget
 * ```
 *
 * The hook: a spec with a hundred clean linear workloads should give a
 * digest of a hundred short lines, not a hundred code snippets. An earlier
 * digest embedded every linear workload's full block cluster and snippet,
 * so a 125-workload Immer run produced a 1 MB "compact" digest.
 *
 * An anomaly is a workload with a super-linear or log-linear block, a slope
 * violation, a suspect unflushed ladder, a probe-calibration warning, an
 * escape, a Pass D profile, a metamorphic violation, or a compat divergence.
 * Each keeps its evidence. A linear workload with nothing else is clean: it
 * appears once in `linearHotspots` as its top block (the one with the most
 * calls per element), with no snippet and no cluster. Spec-defined counters
 * and compat probes are free-form, so a value over 512 bytes is replaced by
 * its size. At most 30 compat divergences are kept, and their count is
 * reported.
 *
 * The model reads the generated report plan: each workload's band, ladder,
 * snippet and cluster sizes, counter and probe values. It predicts which ids
 * appear in each section, which free-form values survive, and the size
 * budget. The driver builds the report from the plan, calls
 * `buildPerfDigest`, and observes the ids, the free-form values and the
 * serialized size.
 *
 * Limits: browser data, active search and Dolan–Moré pass through as the
 * runner produced them; their size is the runner's.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property'
import { buildPerfDigest } from '../src/perf-run-digest'
import type { Observation } from '../src/oracle-property'
import type { PerfReportForDigest } from '../src/perf-run-digest'
import type { Pass0Finding, Pass0Result } from '../src/perf-run-pass0'

const AUTHORITY = `skills/oracles-performance/SKILL.md (agents read the compact digest instead of raw dumps); decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-17 (A-5): the digest holds the anomalies with their evidence and one line per clean workload, and stays clean and concise under pathological specs`

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  return trace.find((entry) => entry.checkpoint === `result`)?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

type Band = `super` | `log` | `linear` | `none`

interface WorkloadPlan {
  readonly band: Band
  readonly snippetBytes: 40 | 2000
  readonly clusterMembers: 1 | 12
  readonly hasLadder: boolean
}

interface DigestPlan {
  readonly workloads: ReadonlyArray<WorkloadPlan>
  /** Extra copies of the clean linear workload: the pathological spec. */
  readonly cleanCopies: 0 | 40 | 200
  readonly counters: ReadonlyArray<`small` | `large`>
  readonly divergences: 0 | 3 | 45
  readonly divergenceBytes: 60 | 900
  readonly probeExtra: `small` | `large`
}

const workloadArb: fc.Arbitrary<WorkloadPlan> = fc.record({
  band: fc.constantFrom<Band>(`super`, `log`, `linear`, `none`),
  snippetBytes: fc.constantFrom<40 | 2000>(40, 2000),
  clusterMembers: fc.constantFrom<1 | 12>(1, 12),
  hasLadder: fc.boolean(),
})

const digestPlanArb: fc.Arbitrary<DigestPlan> = fc.record({
  workloads: fc.array(workloadArb, { minLength: 1, maxLength: 8 }),
  cleanCopies: fc.constantFrom<0 | 40 | 200>(0, 0, 40, 200),
  counters: fc.array(fc.constantFrom<`small` | `large`>(`small`, `large`), {
    maxLength: 4,
  }),
  divergences: fc.constantFrom<0 | 3 | 45>(0, 3, 45),
  divergenceBytes: fc.constantFrom<60 | 900>(60, 900),
  probeExtra: fc.constantFrom<`small` | `large`>(`small`, `large`),
})

const CLEAN_COPY: WorkloadPlan = {
  band: `linear`,
  snippetBytes: 2000,
  clusterMembers: 12,
  hasLadder: true,
}

function allWorkloads(plan: DigestPlan): Array<WorkloadPlan> {
  return [
    ...plan.workloads,
    ...Array.from({ length: plan.cleanCopies }, () => CLEAN_COPY),
  ]
}

const SLOPE: Record<Band, number> = { super: 2, log: 1.2, linear: 1, none: 0.5 }

function findingOf(id: string, band: Band, k: number): Pass0Finding {
  return {
    b: SLOPE[band],
    bHi: SLOPE[band],
    r2: 1,
    counts: [10, 20, 40],
    fnName: `${id}-fn${k}`,
    loc: `src/${id}.ts:${k + 1}:1`,
    callsPerElem: 3 - k * 0.5,
  }
}

const sizedValue = (bytes: number, tag: string): string =>
  `${tag}:`.padEnd(bytes, `x`)

function buildReport(plan: DigestPlan): PerfReportForDigest {
  const workloads = allWorkloads(plan)
  const pass0Results: Array<Pass0Result> = workloads.map((w, i) => {
    const id = `w${i}`
    const listed =
      w.band === `none`
        ? []
        : Array.from({ length: 3 }, (_, k) => findingOf(id, w.band, k))
    return {
      id,
      desc: undefined,
      sizes: [10, 20, 40],
      expectedMaxSlope: null,
      maxObserved: listed[0] ?? findingOf(id, `none`, 0),
      totalHits: [10, 20, 40],
      topSuperLinear: w.band === `super` ? listed : [],
      topLogLinear: w.band === `log` ? listed : [],
      topLinear: w.band === `linear` ? listed : [],
      blockClusters:
        w.band === `none`
          ? []
          : [
              {
                slopeBand: SLOPE[w.band],
                representative: {
                  loc: listed[0]!.loc,
                  fnName: listed[0]!.fnName,
                  b: SLOPE[w.band],
                  maxCount: 40,
                },
                members: Array.from({ length: w.clusterMembers }, (_, k) => ({
                  loc: `src/w${i}.ts:${k + 1}:1`,
                  fnName: `w${i}-member${k}`,
                  b: SLOPE[w.band],
                  maxCount: 40,
                })),
              },
            ],
    }
  })
  const autoSnippets = Object.fromEntries(
    workloads.map((w, i) => [
      `w${i}`,
      { code: sizedValue(w.snippetBytes, `w${i}`) },
    ]),
  )
  const nodeLadders = Object.fromEntries(
    workloads.flatMap((w, i) =>
      w.hasLadder
        ? [
            [
              `w${i}`,
              {
                desc: `w${i}`,
                bWall: 1,
                bTwin: 1,
                warmupRegime: `flat`,
                points: [
                  { n: 40, medianMs: 1, p95Ms: 1, allocKB: 1, twin: null },
                ],
              },
            ],
          ]
        : [],
    ),
  )
  return {
    name: `digest-oracle`,
    elapsedSec: 1,
    pass0: {
      pass0Results,
      stackCeilings: {},
      uncaughtEscapes: [],
      errorPathEscapes: [],
    },
    node1: {
      nodeLadders,
      retention: {},
      counters: Object.fromEntries(
        plan.counters.map((c, k) => [
          `counter${k}`,
          c === `small` ? k : { samples: sizedValue(3000, `counter${k}`) },
        ]),
      ),
      compatProbes: {
        divergences: Array.from({ length: plan.divergences }, (_, k) => ({
          id: `div${k}`,
          detail: sizedValue(plan.divergenceBytes, `div${k}`),
        })),
        examples:
          plan.probeExtra === `small` ? `few` : sizedValue(50000, `examples`),
      },
    },
    browserLadders: {},
    browserFrameMetrics: null,
    browserProbes: null,
    trustedClick: null,
    retainedHeap: null,
    devResults: null,
    atlasPhase2: null,
    activeSearch: null,
    autoSnippets,
    coverageLedger: null,
    suspectUnflushedAsync: [],
    probeCalibrationWarnings: [],
    slopeViolations: [],
    passDCpuAttribution: [],
    metamorphicSuite: null,
  }
}

const jsonBytes = (v: unknown): number => JSON.stringify(v).length

/** A free-form value as the digest keeps it: verbatim up to 512 bytes, else its size. */
function keptFreeForm(v: unknown): unknown {
  const bytes = jsonBytes(v)
  return bytes <= 512 ? v : { omittedBytes: bytes }
}

function predictDigest(plan: DigestPlan) {
  const report = buildReport(plan)
  const workloads = allWorkloads(plan)
  const ids = (band: Band) =>
    workloads.flatMap((w, i) => (w.band === band ? [`w${i}`] : []))
  const counters = report.node1.counters as Record<string, unknown>
  const probes = report.node1.compatProbes as {
    divergences: Array<unknown>
    examples: unknown
  }
  const anomalies =
    ids(`super`).length + ids(`log`).length + Math.min(plan.divergences, 30)
  const budget =
    8192 +
    400 * workloads.length +
    4096 * anomalies +
    512 * (Object.keys(counters).length + 2)
  return {
    crashed: false,
    superLinear: ids(`super`),
    logLinear: ids(`log`),
    linearHotspots: ids(`linear`).map((id) => [
      id,
      `${id}-fn0`,
      `src/${id}.ts:1:1`,
      3,
    ]),
    ladderVerdicts: workloads.flatMap((w, i) => (w.hasLadder ? [`w${i}`] : [])),
    counters: Object.fromEntries(
      Object.entries(counters).map(([k, v]) => [k, keptFreeForm(v)]),
    ),
    compatProbes: {
      divergenceCount: plan.divergences,
      divergences: probes.divergences.slice(0, 30).map(keptFreeForm),
      examples: keptFreeForm(probes.examples),
    },
    withinBudget: true,
    budget,
  }
}

function reachedDigest(plan: DigestPlan): Array<string> {
  const st: Array<string> = []
  if (plan.cleanCopies >= 200) st.push(`pathological-clean-spec`)
  if (plan.counters.includes(`large`)) st.push(`large-counter`)
  if (plan.divergences > 30) st.push(`divergences-capped`)
  if (plan.divergenceBytes > 512 && plan.divergences > 0)
    st.push(`large-divergence`)
  if (plan.probeExtra === `large`) st.push(`large-probe-field`)
  if (plan.workloads.some((w) => w.band === `super`))
    st.push(`super-linear-anomaly`)
  if (plan.workloads.some((w) => w.band === `linear` && w.snippetBytes > 512)) {
    st.push(`clean-workload-with-long-snippet`)
  }
  return st
}

oracleProperty({
  id: `perf-run-digest.anomalies-and-concision`,
  owns: [`src/perf-run-digest.ts`],
  law: {
    statement: `For every report, buildPerfDigest keeps every super-linear and log-linear workload with its cluster and snippet, gives every linear-only workload exactly one linearHotspots line (id, fnName, location and callsPerElem of its top linear block, no snippet or cluster), keeps a verdict per measured ladder, keeps each spec-defined counter and compat-probe value verbatim when it serializes to at most 512 bytes and otherwise as { omittedBytes }, keeps at most 30 compat divergences with their count, and serializes to at most 8 KB + 400 B per workload + 4 KB per anomaly + 512 B per free-form value.`,
    authority: AUTHORITY,
    limits: `Browser data, active search and Dolan–Moré pass through unchanged; the budget counts them as the runner produced them.`,
  },
  histories: {
    arbitrary: digestPlanArb,
    runs: 60,
    fixedSeeds: [20261217],
    states: [
      `pathological-clean-spec`,
      `large-counter`,
      `divergences-capped`,
      `large-divergence`,
      `large-probe-field`,
      `super-linear-anomaly`,
      `clean-workload-with-long-snippet`,
    ],
    constructed: [
      {
        name: `pathological-clean-spec`,
        enters: [
          `pathological-clean-spec`,
          `clean-workload-with-long-snippet`,
          `super-linear-anomaly`,
        ],
        build: (base: DigestPlan): DigestPlan => ({
          ...base,
          workloads: [
            {
              band: `super`,
              snippetBytes: 2000,
              clusterMembers: 12,
              hasLadder: true,
            },
            CLEAN_COPY,
            ...base.workloads.slice(0, 2),
          ],
          cleanCopies: 200,
        }),
      },
      {
        name: `large-free-form`,
        enters: [
          `large-counter`,
          `divergences-capped`,
          `large-divergence`,
          `large-probe-field`,
        ],
        build: (base: DigestPlan): DigestPlan => ({
          ...base,
          counters: [`small`, `large`],
          divergences: 45,
          divergenceBytes: 900,
          probeExtra: `large`,
        }),
      },
    ],
  },
  reached: reachedDigest,
  model: (plan) => predictDigest(plan),
  driver: (plan, observe) => {
    try {
      const d = buildPerfDigest(buildReport(plan))
      const budget = predictDigest(plan).budget
      const bytes = jsonBytes(d)
      observe(`result`, {
        crashed: false,
        superLinear: (
          (d.superLinearClusters ?? []) as Array<{ id: string }>
        ).map((c) => c.id),
        logLinear: ((d.logLinearClusters ?? []) as Array<{ id: string }>).map(
          (c) => c.id,
        ),
        linearHotspots: (
          (d.linearHotspots ?? []) as Array<{
            id: string
            fnName: string
            loc: string
            callsPerElem: number
          }>
        ).map((h) => [h.id, h.fnName, h.loc, h.callsPerElem]),
        ladderVerdicts: Object.keys(d.nodeLadderVerdicts ?? {}),
        counters: d.counters,
        compatProbes: d.compatProbes,
        withinBudget: bytes <= budget,
        budget,
      })
    } catch (error) {
      observe(`result`, { crashed: true, error: String(error) })
    }
  },
  check: (_plan, trace, expected) =>
    differs(`result`, `digest`, readResult(trace), expected) ?? pass,
  calibrations: [
    {
      name: `snippets-for-clean-workloads`,
      history: { constructed: `pathological-clean-spec` },
      law: `digest`,
      corrupt: (trace) =>
        replaceResult({ ...readResult<object>(trace), withinBudget: false }),
    },
  ],
})
