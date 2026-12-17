/**
 * This oracle owns how Phase 2 turns a measured hypercube into the matrix,
 * the analysis inputs and the PRIM failure boxes an agent reads. It is
 * checked on what `pairHypercube(source, allocCells)` and
 * `buildAtlasPhase2(source, allocCells)` return, and it owns
 * `src/perf-run-phase2.ts`.
 *
 * ```ts
 * pairHypercube({ hypercubeFlags, ops, hypercubeCells }, allocCells)
 * // → hypercubeMatrix[op].cols[flags]: subject and twin statuses, wall ms, alloc KB, ratios
 * // → fanovaCells, primCells, Dolan–Moré cells: what each analysis reads
 * buildAtlasPhase2(source, allocCells).prim.crashBox // → cells where the subject crashed
 * buildAtlasPhase2(source, allocCells).prim.slowBox  // → cells that ran with the subject ≥ 1.75× its twin
 * buildAtlasPhase2(source, allocCells).prim.winBox   // → cells that ran with the subject ≤ 0.5× its twin
 * ```
 *
 * The hook: a cell 400× slower than its twin is the most important slow
 * cell, not a crash. An earlier encoding stored a crash as the ratio 999 and
 * called any cell ≥ 100× a crash, so the worst slowdowns vanished from the
 * slow box and showed up as crashes.
 *
 * Each cell is one op under one flag setting, measured on the subject and on
 * its twin. A side that is absent is `missing`. The wall ratio is
 * subject ÷ twin median, rounded to 2 decimals, when both sides ran (`ok`),
 * and null otherwise. Allocation is the same over allocated bytes, reported
 * in KB (1 decimal), and needs an allocation measurement for both sides. A
 * crash is the subject's status, never a ratio. fANOVA reads the log2 wall
 * ratio of every cell where the subject ran and a ratio exists. PRIM reads
 * every cell, valued at its wall ratio (1 when there is none). Dolan–Moré
 * reads each side's cost, floored at 0.001 ms or 0.1 KB, null for a side
 * that did not run, and allocation only where both sides were measured. A
 * source that names no subject and twin takes the first two runtimes in cell
 * order, so a first cell measured only on the twin swaps the roles. With one
 * runtime there is no twin: every twin side is missing, and the subject is
 * never compared with itself.
 *
 * The model reads the plan (each cell's side outcomes, allocation, the keys
 * and flags) and predicts the whole pairing and the number of bad cells each
 * PRIM box judges. The driver reads that number back from a box as
 * badMatchedCount ÷ coverage. `buildAtlasPhase2` composes the analyses over
 * the pairing; the driver checks the composition by running fANOVA and
 * Dolan–Moré on the observed pairing. Their mathematics, and PRIM's rule
 * peeling, are judged by the perf-analyzer oracle.
 *
 * Limits: boolean flags only (up to 3), up to 3 ops, one alloc measurement
 * per side.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property'
import { dolanMoreProfile, fanovaPairwise } from '../src/perf-analyzer'
import {
  DOLAN_MORE_TAUS,
  buildAtlasPhase2,
  pairHypercube,
} from '../src/perf-run-phase2'
import type { Observation } from '../src/oracle-property'
import type { AllocCellInput, HypercubeCellInput } from '../src/perf-run-phase2'

const AUTHORITY = `skills/oracles-performance/ATLAS.md §2 (PRIM bump-hunting failure boxes over the hypercube with verified density and coverage); decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-17: design-grammar form C moves Phase 2 into a pure module with its own oracle`

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  return trace.find((entry) => entry.checkpoint === `result`)?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

// ============================================================================
// History grammar: a measured hypercube
// ============================================================================

type Side =
  | `ok-fast`
  | `ok-even`
  | `ok-175`
  | `ok-slow`
  | `ok-extreme`
  | `crash`
  | `absent`

const SIDE_MS: Record<Side, number | null> = {
  'ok-fast': 0.5,
  'ok-even': 1,
  'ok-175': 1.75,
  'ok-slow': 2,
  'ok-extreme': 400,
  crash: null,
  absent: null,
}

interface CellPlan {
  readonly subject: Side
  readonly twin: Side
  readonly subjectAllocB: number
  readonly twinAllocB: number
  readonly allocMeasured: boolean
}

interface CubePlan {
  readonly flagCount: number
  readonly opCount: number
  readonly namedKeys: boolean
  readonly regimeGrid: boolean
  /**
   * A runtime side reports `ok` with a zero median: what a measure that never
   * ran its function returns. It is not a measurement, so Phase 2 rejects it.
   */
  readonly unmeasuredCell: boolean
  readonly cells: ReadonlyArray<CellPlan>
}

const sideArb = fc.constantFrom<Side>(
  `ok-fast`,
  `ok-even`,
  `ok-175`,
  `ok-slow`,
  `ok-extreme`,
  `crash`,
  `absent`,
)

const cellArb: fc.Arbitrary<CellPlan> = fc.record({
  subject: sideArb,
  twin: sideArb,
  subjectAllocB: fc.constantFrom(50, 512, 2048, 8192),
  twinAllocB: fc.constantFrom(50, 512, 2048, 8192),
  allocMeasured: fc.boolean(),
})

const cubeArb: fc.Arbitrary<CubePlan> = fc.record({
  flagCount: fc.integer({ min: 1, max: 3 }),
  opCount: fc.integer({ min: 1, max: 3 }),
  namedKeys: fc.boolean(),
  regimeGrid: fc.boolean(),
  unmeasuredCell: fc.constantFrom(false, false, false, true),
  cells: fc.array(cellArb, { minLength: 24, maxLength: 24 }),
})

/** The flag settings of a plan: every combination of its boolean flags. */
function flagSettingsOf(plan: CubePlan): Array<Record<string, boolean>> {
  const names = Array.from({ length: plan.flagCount }, (_, i) => `f${i}`)
  return Array.from({ length: 2 ** plan.flagCount }, (_, mask) =>
    Object.fromEntries(names.map((n, i) => [n, Boolean((mask >> i) & 1)])),
  )
}

/** Cell plans in matrix order (op-major, then flag setting); cycles the generated list. */
function cellsInOrder(plan: CubePlan) {
  const settings = flagSettingsOf(plan)
  const out: Array<{
    op: string
    flags: Record<string, boolean>
    cell: CellPlan
  }> = []
  for (let o = 0; o < plan.opCount; o++) {
    for (const flags of settings) {
      out.push({
        op: `op${o}`,
        flags,
        cell: plan.cells[out.length % plan.cells.length]!,
      })
    }
  }
  return out
}

const statusOf = (side: Side): string =>
  side === `absent` ? `missing` : side === `crash` ? `crash` : `ok`

const REGIME_GRID = [{ n: 100, deltaFrac: 0.05 }]

function buildSource(plan: CubePlan) {
  const hypercubeCells: Array<HypercubeCellInput> = []
  const allocCells: Array<AllocCellInput> = []
  for (const [i, { op, flags, cell }] of cellsInOrder(plan).entries()) {
    if (plan.unmeasuredCell && i === 0) {
      hypercubeCells.push({
        runtime: `subject`,
        op,
        flags,
        status: `ok`,
        medianMs: 0,
      })
    }
    for (const [runtime, side, allocB] of [
      [`subject`, cell.subject, cell.subjectAllocB],
      [`twin`, cell.twin, cell.twinAllocB],
    ] as const) {
      if (side === `absent`) continue
      if (plan.unmeasuredCell && i === 0 && runtime === `subject`) continue
      hypercubeCells.push({
        runtime,
        op,
        flags,
        status: statusOf(side),
        ...(SIDE_MS[side] === null ? {} : { medianMs: SIDE_MS[side] }),
      })
      if (cell.allocMeasured) {
        allocCells.push({ runtime, op, flags, status: statusOf(side), allocB })
      }
    }
  }
  return {
    source: {
      hypercubeFlags: flagSettingsOf(plan),
      ops: Array.from({ length: plan.opCount }, (_, o) => `op${o}`),
      hypercubeCells,
      ...(plan.namedKeys ? { subjectKey: `subject`, twinKey: `twin` } : {}),
      ...(plan.regimeGrid ? { regimeGrid: REGIME_GRID } : {}),
    },
    allocCells,
  }
}

// ============================================================================
// Model
// ============================================================================

/**
 * The runtimes in the roles. A source that names no keys takes the first two
 * runtimes in cell order (added rule: the runner's default, with no
 * documented source).
 */
function rolesOf(plan: CubePlan) {
  if (plan.namedKeys) {
    return { subjectKey: `subject`, twinKey: `twin`, subjectIsTwin: false }
  }
  const seen: Array<string> = []
  for (const { cell } of cellsInOrder(plan)) {
    if (cell.subject !== `absent` && !seen.includes(`subject`)) {
      seen.push(`subject`)
    }
    if (cell.twin !== `absent` && !seen.includes(`twin`)) seen.push(`twin`)
  }
  const subjectKey = seen[0] ?? `subject`
  return {
    subjectKey,
    twinKey: seen[1] ?? `${subjectKey} (no twin)`,
    subjectIsTwin: seen[0] === `twin`,
  }
}

const round = (x: number, digits: number): number => Number(x.toFixed(digits))

function predictPairing(plan: CubePlan) {
  const { subjectKey, twinKey, subjectIsTwin } = rolesOf(plan)
  const flagNames = Array.from({ length: plan.flagCount }, (_, i) => `f${i}`)
  const factorNames = [`op`, ...flagNames]
  const matrix: Array<{ op: string; cols: Array<unknown> }> = []
  const fanovaCells: Array<unknown> = []
  const primCells: Array<unknown> = []
  const dmWallCells: Array<unknown> = []
  const dmAllocCells: Array<unknown> = []
  for (const { op, flags, cell: planned } of cellsInOrder(plan)) {
    const cell = subjectIsTwin
      ? {
          ...planned,
          subject: planned.twin,
          twin: planned.subject,
          subjectAllocB: planned.twinAllocB,
          twinAllocB: planned.subjectAllocB,
        }
      : planned
    const sOk = statusOf(cell.subject) === `ok`
    const tOk = statusOf(cell.twin) === `ok`
    const sMs = sOk ? SIDE_MS[cell.subject]! : null
    const tMs = tOk ? SIDE_MS[cell.twin]! : null
    const wallRatio = sOk && tOk ? round(sMs! / tMs!, 2) : null
    const sAlloc = cell.allocMeasured && cell.subject !== `absent`
    const tAlloc = cell.allocMeasured && cell.twin !== `absent`
    const allocRatio =
      sAlloc && tAlloc && sOk && tOk
        ? round(cell.subjectAllocB / cell.twinAllocB, 2)
        : null
    if (matrix.at(-1)?.op !== op) matrix.push({ op, cols: [] })
    matrix.at(-1)!.cols.push({
      flags,
      subjectStatus: statusOf(cell.subject),
      twinStatus: statusOf(cell.twin),
      subjectWallMs: sMs,
      twinWallMs: tMs,
      wallRatio,
      subjectAllocKB: sAlloc ? round(cell.subjectAllocB / 1024, 1) : null,
      twinAllocKB: tAlloc ? round(cell.twinAllocB / 1024, 1) : null,
      allocRatio,
    })
    const factors = { op, ...flags }
    primCells.push({
      factors,
      crashed: cell.subject === `crash`,
      value: wallRatio ?? 1,
    })
    if (sOk && wallRatio !== null) {
      fanovaCells.push({ factors, value: Math.log2(Math.max(wallRatio, 0.01)) })
    }
    dmWallCells.push({
      costs: {
        [subjectKey]: sOk ? Math.max(sMs!, 0.001) : null,
        [twinKey]: tOk ? Math.max(tMs!, 0.001) : null,
      },
    })
    if (sAlloc && tAlloc) {
      dmAllocCells.push({
        costs: {
          [subjectKey]: Math.max(cell.subjectAllocB / 1024, 0.1),
          [twinKey]: Math.max(cell.twinAllocB / 1024, 0.1),
        },
      })
    }
  }
  return {
    subjectKey,
    twinKey,
    flagNames,
    factorNames,
    hypercubeMatrix: matrix,
    fanovaCells,
    primCells,
    dmWallCells,
    dmAllocCells,
  }
}

function predictBoxes(plan: CubePlan) {
  let crash = 0
  let slow = 0
  let win = 0
  for (const cell of predictPairing(plan).primCells as Array<{
    crashed: boolean
    value: number
  }>) {
    if (cell.crashed) {
      crash++
      continue
    }
    if (cell.value >= 1.75) slow++
    if (cell.value <= 0.5) win++
  }
  return { crash, slow, win }
}

function boxTotal(box: { badMatchedCount: number; coverage: number }): number {
  return box.coverage > 0 ? Math.round(box.badMatchedCount / box.coverage) : 0
}

// ============================================================================
// Histories shared by both laws
// ============================================================================

const STATES = [
  `extreme-slow-cell`,
  `slow-edge-cell`,
  `subject-crash`,
  `missing-side`,
  `no-bad-cells`,
  `unnamed-roles-swap`,
  `single-runtime`,
  `alloc-unmeasured`,
  `no-alloc-at-all`,
  `regime-grid`,
  `lone-slow-cell`,
  `unmeasured-cell`,
]

function reachedCube(plan: CubePlan): Array<string> {
  const used = cellsInOrder(plan).map((x) => x.cell)
  const st: Array<string> = []
  const ran = (c: CellPlan) =>
    statusOf(c.subject) === `ok` && statusOf(c.twin) === `ok`
  if (used.some((c) => c.subject === `ok-extreme` && ran(c))) {
    st.push(`extreme-slow-cell`)
  }
  if (used.some((c) => c.subject === `ok-175` && c.twin === `ok-even`)) {
    st.push(`slow-edge-cell`)
  }
  if (used.some((c) => c.subject === `crash`)) st.push(`subject-crash`)
  if (used.some((c) => c.subject === `absent` || c.twin === `absent`)) {
    st.push(`missing-side`)
  }
  if (rolesOf(plan).subjectIsTwin) st.push(`unnamed-roles-swap`)
  if (!plan.namedKeys && used.every((c) => c.subject === `absent`)) {
    st.push(`single-runtime`)
  }
  const b = predictBoxes(plan)
  if (b.crash + b.slow + b.win === 0) st.push(`no-bad-cells`)
  if (used.some((c) => !c.allocMeasured)) st.push(`alloc-unmeasured`)
  if (used.every((c) => !c.allocMeasured)) st.push(`no-alloc-at-all`)
  if (plan.regimeGrid) st.push(`regime-grid`)
  if (plan.unmeasuredCell) st.push(`unmeasured-cell`)
  // One slow cell among at least 21 that ran: isolating it leaves under 5%.
  const ranCount = (
    predictPairing(plan).primCells as Array<{ crashed: boolean }>
  ).filter((c) => !c.crashed).length
  if (b.slow === 1 && ranCount >= 21) st.push(`lone-slow-cell`)
  return st
}

const CONSTRUCTED = [
  {
    name: `unmeasured-cell`,
    enters: [`unmeasured-cell`],
    build: (base: CubePlan): CubePlan => ({ ...base, unmeasuredCell: true }),
  },
  {
    name: `lone-slow-cell`,
    enters: [`lone-slow-cell`, `slow-edge-cell`],
    build: (base: CubePlan): CubePlan => ({
      ...base,
      unmeasuredCell: false,
      flagCount: 3,
      opCount: 3,
      cells: base.cells.map((c, i) => ({
        ...c,
        subject: i === 0 ? (`ok-175` as const) : (`ok-even` as const),
        twin: `ok-even` as const,
      })),
    }),
  },
  {
    name: `extreme-slow-and-crash`,
    enters: [`extreme-slow-cell`, `subject-crash`, `slow-edge-cell`],
    build: (base: CubePlan): CubePlan => ({
      ...base,
      unmeasuredCell: false,
      // At least four cells in the matrix, so all three planted cells are used.
      flagCount: Math.max(base.flagCount, 2),
      cells: [
        { ...base.cells[0]!, subject: `ok-extreme`, twin: `ok-even` },
        { ...base.cells[1]!, subject: `crash`, twin: `ok-even` },
        { ...base.cells[2]!, subject: `ok-175`, twin: `ok-even` },
        ...base.cells.slice(3),
      ],
    }),
  },
  {
    name: `unnamed-roles-swap`,
    enters: [`unnamed-roles-swap`, `missing-side`],
    build: (base: CubePlan): CubePlan => ({
      ...base,
      unmeasuredCell: false,
      namedKeys: false,
      cells: [
        { ...base.cells[0]!, subject: `absent`, twin: `ok-slow` },
        ...base.cells.slice(1),
      ],
    }),
  },
  {
    name: `single-runtime`,
    enters: [`single-runtime`, `unnamed-roles-swap`, `missing-side`],
    build: (base: CubePlan): CubePlan => ({
      ...base,
      unmeasuredCell: false,
      namedKeys: false,
      cells: base.cells.map((c) => ({
        ...c,
        subject: `absent` as const,
        twin: c.twin === `absent` ? (`ok-even` as const) : c.twin,
      })),
    }),
  },
  {
    name: `missing-side`,
    enters: [`missing-side`, `alloc-unmeasured`],
    build: (base: CubePlan): CubePlan => ({
      ...base,
      unmeasuredCell: false,
      cells: [
        { ...base.cells[0]!, twin: `absent`, allocMeasured: false },
        ...base.cells.slice(1),
      ],
    }),
  },
  {
    name: `no-alloc-and-grid`,
    enters: [`no-alloc-at-all`, `alloc-unmeasured`, `regime-grid`],
    build: (base: CubePlan): CubePlan => ({
      ...base,
      unmeasuredCell: false,
      regimeGrid: true,
      cells: base.cells.map((c) => ({ ...c, allocMeasured: false })),
    }),
  },
  {
    name: `no-bad-cells`,
    enters: [`no-bad-cells`],
    build: (base: CubePlan): CubePlan => ({
      ...base,
      unmeasuredCell: false,
      cells: base.cells.map((c) => ({
        ...c,
        subject: `ok-even` as const,
        twin: `ok-even` as const,
      })),
    }),
  },
]

// ============================================================================
// Law 1: the pairing
// ============================================================================

oracleProperty({
  id: `perf-run-phase2.pairing`,
  owns: [`src/perf-run-phase2.ts#pairHypercube`],
  law: {
    statement: `For every measured hypercube, pairHypercube pairs each subject cell with its twin under the same op and flags (absent sides are missing; an unnamed subject and twin are the first two runtimes in cell order; one runtime has no twin) and reports each side's wall ms (null unless it ran) and alloc KB (1 decimal, when measured), the wall and alloc ratios (2 decimals, when both sides ran and were measured), and the cells each analysis reads: fANOVA the log2 wall ratio where the subject ran, PRIM every cell at its wall ratio or 1 with its crash status, Dolan–Moré each side's floored cost and allocation only where both sides were measured.`,
    authority: AUTHORITY,
    limits: `Boolean flags only (up to 3) and up to 3 ops.`,
  },
  histories: {
    arbitrary: cubeArb,
    runs: 100,
    fixedSeeds: [20261217],
    states: STATES,
    constructed: CONSTRUCTED,
  },
  reached: reachedCube,
  model: (plan) =>
    plan.unmeasuredCell
      ? { crashed: true, errorName: `RangeError` }
      : { crashed: false, pairing: predictPairing(plan) },
  driver: (plan, observe) => {
    const { source, allocCells } = buildSource(plan)
    try {
      observe(`result`, {
        crashed: false,
        pairing: pairHypercube(source, allocCells),
      })
    } catch (error) {
      observe(`result`, {
        crashed: true,
        errorName: error instanceof Error ? error.name : typeof error,
      })
    }
  },
  check: (_plan, trace, expected) =>
    differs(`result`, `hypercube-pairing`, readResult(trace), expected) ?? pass,
  calibrations: [
    {
      name: `twin-paired-with-itself`,
      history: { constructed: `single-runtime` },
      law: `hypercube-pairing`,
      corrupt: (trace) => {
        const cur = readResult<{ pairing: { twinKey: string } }>(trace)
        return replaceResult({
          ...cur,
          pairing: {
            ...cur.pairing,
            twinKey: cur.pairing.twinKey.replace(` (no twin)`, ``),
          },
        })
      },
    },
  ],
})

// ============================================================================
// Law 2: the analyses over the pairing
// ============================================================================

oracleProperty({
  id: `perf-run-phase2.hypercube-and-prim`,
  owns: [`src/perf-run-phase2.ts#buildAtlasPhase2`],
  law: {
    statement: `For every measured hypercube, buildAtlasPhase2 reports the pairing's keys, flags, matrix and the source's regime grid (empty when absent); its fANOVA and Dolan–Moré results are those analyses over the pairing's cells (allocation null when no cell was measured on both sides); and its PRIM boxes' bad cells are exactly the subject crashes (crash box), the cells that ran at least 1.75× slower than the twin (slow box), and the cells that ran at most 0.5× the twin (win box), however extreme the ratio; the slow box keeps at least 5% of the cells that ran (Friedman & Fisher's minimum support), while the crash box peels to crash cells however few.`,
    authority: AUTHORITY,
    limits: `PRIM rule peeling, fANOVA and Dolan–Moré mathematics are judged by the perf-analyzer oracle.`,
  },
  histories: {
    arbitrary: cubeArb,
    runs: 100,
    fixedSeeds: [20261217],
    states: STATES,
    constructed: CONSTRUCTED,
  },
  reached: reachedCube,
  model: (plan) =>
    plan.unmeasuredCell
      ? { crashed: true, errorName: `RangeError` }
      : {
          crashed: false,
          boxBad: predictBoxes(plan),
          // Friedman & Fisher's minimum support, for the slow box only (decision
          // 2026-12-17): it keeps at least 5% of the cells that ran.
          slowBoxSupported: true,
          echoesPairing: true,
          regimeGrid: plan.regimeGrid ? REGIME_GRID : [],
          hypercubeFlags: flagSettingsOf(plan),
          analysesOverPairing: true,
          allocProfile: cellsInOrder(plan).some(
            ({ cell }) =>
              cell.allocMeasured &&
              cell.subject !== `absent` &&
              cell.twin !== `absent`,
          ),
        },
  driver: (plan, observe) => {
    const { source, allocCells } = buildSource(plan)
    try {
      const a = buildAtlasPhase2(source, allocCells)
      const p = pairHypercube(source, allocCells)
      const keys = [p.subjectKey, p.twinKey]
      observe(`result`, {
        crashed: false,
        slowBoxSupported:
          a.prim.slowBox.matchedCount >=
          0.05 * p.primCells.filter((c) => !c.crashed).length,
        boxBad: {
          crash: boxTotal(a.prim.crashBox),
          slow: boxTotal(a.prim.slowBox),
          win: boxTotal(a.prim.winBox),
        },
        echoesPairing:
          differs(
            `result`,
            `echo`,
            {
              subjectKey: a.subjectKey,
              twinKey: a.twinKey,
              flagNames: a.flagNames,
              hypercubeMatrix: a.hypercubeMatrix,
              dmKeys: [a.dolanMore.subjectKey, a.dolanMore.twinKey],
            },
            {
              subjectKey: p.subjectKey,
              twinKey: p.twinKey,
              flagNames: p.flagNames,
              hypercubeMatrix: p.hypercubeMatrix,
              dmKeys: keys,
            },
          ) === undefined,
        regimeGrid: a.regimeGrid,
        hypercubeFlags: a.hypercubeFlags,
        analysesOverPairing:
          differs(
            `result`,
            `analyses`,
            {
              fanova: a.fanovaWall,
              wall: a.dolanMore.wall,
              alloc: a.dolanMore.alloc,
            },
            {
              fanova: fanovaPairwise(p.fanovaCells, p.factorNames),
              wall: dolanMoreProfile(keys, p.dmWallCells, DOLAN_MORE_TAUS),
              alloc:
                p.dmAllocCells.length > 0
                  ? dolanMoreProfile(keys, p.dmAllocCells, DOLAN_MORE_TAUS)
                  : null,
            },
          ) === undefined,
        allocProfile: a.dolanMore.alloc !== null,
      })
    } catch (error) {
      observe(`result`, {
        crashed: true,
        errorName: error instanceof Error ? error.name : typeof error,
      })
    }
  },
  check: (_plan, trace, expected) =>
    differs(`result`, `hypercube-and-prim`, readResult(trace), expected) ??
    pass,
  calibrations: [
    {
      name: `extreme-slow-counted-as-crash`,
      history: { constructed: `extreme-slow-and-crash` },
      law: `hypercube-and-prim`,
      corrupt: (trace) => {
        const cur = readResult<{
          boxBad: { crash: number; slow: number; win: number }
        }>(trace)
        return replaceResult({
          ...cur,
          boxBad: {
            ...cur.boxBad,
            crash: cur.boxBad.crash + 1,
            slow: cur.boxBad.slow - 1,
          },
        })
      },
    },
  ],
})
