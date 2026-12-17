/**
 * This oracle owns how Phase 2 pairs a measured hypercube into the matrix
 * and the PRIM failure boxes an agent reads, checked on the `AtlasPhase2`
 * that `buildAtlasPhase2(source, allocCells)` returns. It owns
 * `src/perf-run-phase2.ts`.
 *
 * ```ts
 * buildAtlasPhase2({ hypercubeFlags, ops, hypercubeCells }, allocCells)
 * // → hypercubeMatrix[op].cols[flags]: subject vs twin statuses, wallRatio, allocRatio
 * // → prim.crashBox: cells where the subject crashed
 * // → prim.slowBox: cells that ran with the subject ≥ 1.75× slower than its twin
 * // → prim.winBox: cells that ran with the subject ≤ 0.5× its twin
 * ```
 *
 * The hook: a cell 400× slower than its twin is the most important slow
 * cell, not a crash. An earlier encoding stored a crash as the ratio 999
 * and called any cell ≥ 100× a crash, so the worst slowdowns vanished from
 * the slow box and showed up as crashes.
 *
 * Each cell is one op under one flag setting, measured on the subject and on
 * its twin. A side that is absent is `missing`. The wall ratio is
 * subject ÷ twin median, rounded to 2 decimals, when both sides ran (`ok`);
 * otherwise it is null. The allocation ratio is the same over allocated
 * bytes. A crash is the subject's status, never a ratio. The slow and win
 * boxes judge only cells the subject did not crash; a cell without a wall
 * ratio counts as ratio 1, neither slow nor a win.
 *
 * The model pairs subject and twin cells by op and flags from the plan and
 * predicts every matrix cell and the number of bad cells each box judges.
 * The driver reads that number back from a box as badMatchedCount ÷
 * coverage, which PRIM reports for any box it finds. Which rules PRIM
 * peels is judged by the perf-analyzer oracle.
 *
 * A source that names no subject and twin takes the first two runtimes in
 * cell order, so a first cell measured only on the twin swaps the roles.
 * With one runtime there is no twin: every cell's twin is missing, never
 * the subject compared with itself.
 *
 * Limits: fANOVA and Dolan–Moré values are judged by the perf-analyzer oracle; this
 * oracle checks which cells feed them only through the matrix.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property'
import { buildAtlasPhase2 } from '../src/perf-run-phase2'
import type { Observation } from '../src/oracle-property'
import type { AllocCellInput, HypercubeCellInput } from '../src/perf-run-phase2'

const AUTHORITY = `skills/oracles-performance/ATLAS.md §2 (PRIM bump-hunting failure boxes over the hypercube with verified density and coverage); decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-17: design-grammar form C moves Phase 2 into a pure module with its own oracle`

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  return trace.find((entry) => entry.checkpoint === `result`)?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

type Side =
  `ok-fast` | `ok-even` | `ok-slow` | `ok-extreme` | `crash` | `absent`

const SIDE_MS: Record<Side, number | null> = {
  'ok-fast': 0.5,
  'ok-even': 1,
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
}

interface CubePlan {
  readonly flagCount: number
  readonly opCount: number
  readonly namedKeys: boolean
  readonly cells: ReadonlyArray<CellPlan>
}

const sideArb = fc.constantFrom<Side>(
  `ok-fast`,
  `ok-even`,
  `ok-slow`,
  `ok-extreme`,
  `crash`,
  `absent`,
)

const cellArb: fc.Arbitrary<CellPlan> = fc.record({
  subject: sideArb,
  twin: sideArb,
  subjectAllocB: fc.constantFrom(512, 2048, 8192),
  twinAllocB: fc.constantFrom(512, 2048, 8192),
})

const cubeArb: fc.Arbitrary<CubePlan> = fc.record({
  flagCount: fc.integer({ min: 1, max: 3 }),
  opCount: fc.integer({ min: 1, max: 3 }),
  namedKeys: fc.boolean(),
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

function buildSource(plan: CubePlan) {
  const hypercubeCells: Array<HypercubeCellInput> = []
  const allocCells: Array<AllocCellInput> = []
  for (const { op, flags, cell } of cellsInOrder(plan)) {
    for (const [runtime, side, allocB] of [
      [`subject`, cell.subject, cell.subjectAllocB],
      [`twin`, cell.twin, cell.twinAllocB],
    ] as const) {
      if (side === `absent`) continue
      hypercubeCells.push({
        runtime,
        op,
        flags,
        status: statusOf(side),
        ...(SIDE_MS[side] === null ? {} : { medianMs: SIDE_MS[side] }),
      })
      allocCells.push({ runtime, op, flags, status: statusOf(side), allocB })
    }
  }
  return {
    source: {
      hypercubeFlags: flagSettingsOf(plan),
      ops: Array.from({ length: plan.opCount }, (_, o) => `op${o}`),
      hypercubeCells,
      ...(plan.namedKeys ? { subjectKey: `subject`, twinKey: `twin` } : {}),
    },
    allocCells,
  }
}

/**
 * Which runtime plays the subject. A source that names no keys takes the
 * first two runtimes in cell order (added rule: the runner's default, with
 * no documented source), so a first cell without a subject swaps the roles.
 */
function rolesOf(plan: CubePlan): { subjectIsTwin: boolean } {
  if (plan.namedKeys) return { subjectIsTwin: false }
  const seen: Array<string> = []
  for (const { cell } of cellsInOrder(plan)) {
    if (cell.subject !== `absent` && !seen.includes(`subject`))
      seen.push(`subject`)
    if (cell.twin !== `absent` && !seen.includes(`twin`)) seen.push(`twin`)
  }
  return { subjectIsTwin: seen[0] === `twin` }
}

function predictPhase2(plan: CubePlan) {
  const { subjectIsTwin } = rolesOf(plan)
  const matrix: Array<unknown> = []
  let crash = 0
  let slow = 0
  let win = 0
  for (const { op, cell: planned } of cellsInOrder(plan)) {
    const cell = subjectIsTwin
      ? {
          subject: planned.twin,
          twin: planned.subject,
          subjectAllocB: planned.twinAllocB,
          twinAllocB: planned.subjectAllocB,
        }
      : planned
    const ran = statusOf(cell.subject) === `ok` && statusOf(cell.twin) === `ok`
    const wallRatio = ran
      ? Number((SIDE_MS[cell.subject]! / SIDE_MS[cell.twin]!).toFixed(2))
      : null
    const allocRatio = ran
      ? Number((cell.subjectAllocB / cell.twinAllocB).toFixed(2))
      : null
    matrix.push([
      op,
      statusOf(cell.subject),
      statusOf(cell.twin),
      wallRatio,
      allocRatio,
    ])
    if (cell.subject === `crash`) {
      crash++
      continue
    }
    const value = wallRatio ?? 1
    if (value >= 1.75) slow++
    if (value <= 0.5) win++
  }
  return { crashed: false, matrix, boxBad: { crash, slow, win } }
}

function boxTotal(box: { badMatchedCount: number; coverage: number }): number {
  return box.coverage > 0 ? Math.round(box.badMatchedCount / box.coverage) : 0
}

oracleProperty({
  id: `perf-run-phase2.hypercube-and-prim`,
  owns: [`src/perf-run-phase2.ts`],
  law: {
    statement: `For every measured hypercube, buildAtlasPhase2 pairs each subject cell with its twin under the same op and flags (absent sides are missing), reports the wall and allocation ratios rounded to 2 decimals when both sides ran and null otherwise, and builds PRIM boxes whose bad cells are exactly the subject crashes (crash box), the non-crash cells at least 1.75× slower than the twin (slow box), and the non-crash cells at most 0.5× the twin (win box), however extreme the ratio.`,
    authority: AUTHORITY,
    limits: `Boolean flags only (up to 3) and up to 3 ops per history; rule peeling, fANOVA and Dolan–Moré values are judged by the perf-analyzer oracle.`,
  },
  histories: {
    arbitrary: cubeArb,
    runs: 100,
    fixedSeeds: [20261217],
    states: [
      `extreme-slow-cell`,
      `subject-crash`,
      `missing-side`,
      `no-bad-cells`,
      `unnamed-roles-swap`,
      `single-runtime`,
    ],
    constructed: [
      {
        name: `extreme-slow-and-crash`,
        enters: [`extreme-slow-cell`, `subject-crash`],
        build: (base: CubePlan): CubePlan => ({
          ...base,
          cells: [
            { ...base.cells[0]!, subject: `ok-extreme`, twin: `ok-even` },
            { ...base.cells[1]!, subject: `crash`, twin: `ok-even` },
            ...base.cells.slice(2),
          ],
        }),
      },
      {
        name: `unnamed-roles-swap`,
        enters: [`unnamed-roles-swap`, `missing-side`],
        build: (base: CubePlan): CubePlan => ({
          ...base,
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
          namedKeys: false,
          cells: base.cells.map((c) => ({
            ...c,
            subject: `absent`,
            twin: c.twin === `absent` ? `ok-even` : c.twin,
          })),
        }),
      },
      {
        name: `missing-side`,
        enters: [`missing-side`],
        build: (base: CubePlan): CubePlan => ({
          ...base,
          cells: [
            { ...base.cells[0]!, twin: `absent` },
            ...base.cells.slice(1),
          ],
        }),
      },
      {
        name: `no-bad-cells`,
        enters: [`no-bad-cells`],
        build: (base: CubePlan): CubePlan => ({
          ...base,
          cells: base.cells.map((c) => ({
            ...c,
            subject: `ok-even`,
            twin: `ok-even`,
          })),
        }),
      },
    ],
  },
  reached: (plan) => {
    const used = cellsInOrder(plan).map((x) => x.cell)
    const st: Array<string> = []
    if (
      used.some((c) => c.subject === `ok-extreme` && statusOf(c.twin) === `ok`)
    ) {
      st.push(`extreme-slow-cell`)
    }
    if (used.some((c) => c.subject === `crash`)) st.push(`subject-crash`)
    if (used.some((c) => c.subject === `absent` || c.twin === `absent`)) {
      st.push(`missing-side`)
    }
    if (rolesOf(plan).subjectIsTwin) st.push(`unnamed-roles-swap`)
    if (!plan.namedKeys && used.every((c) => c.subject === `absent`)) {
      st.push(`single-runtime`)
    }
    const p = predictPhase2(plan)
    if (p.boxBad.crash + p.boxBad.slow + p.boxBad.win === 0) {
      st.push(`no-bad-cells`)
    }
    return st
  },
  model: (plan) => predictPhase2(plan),
  driver: (plan, observe) => {
    const { source, allocCells } = buildSource(plan)
    try {
      const a = buildAtlasPhase2(source, allocCells)
      observe(`result`, {
        crashed: false,
        matrix: a.hypercubeMatrix.flatMap((row) =>
          row.cols.map((c) => [
            row.op,
            c.subjectStatus,
            c.twinStatus,
            c.wallRatio,
            c.allocRatio,
          ]),
        ),
        boxBad: {
          crash: boxTotal(a.prim.crashBox),
          slow: boxTotal(a.prim.slowBox),
          win: boxTotal(a.prim.winBox),
        },
      })
    } catch (error) {
      observe(`result`, { crashed: true, error: String(error) })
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
