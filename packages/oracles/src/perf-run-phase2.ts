import { dolanMoreProfile, fanovaPairwise, primBumpHunt } from './perf-analyzer'
import type {
  DolanMoreCell,
  DolanMoreProfile,
  FactorialCell,
  PairwiseFanovaResult,
  PrimBoxResult,
} from './perf-analyzer'

export type FlagLevels = Readonly<Record<string, string | boolean | number>>

/** One measured hypercube cell: a runtime (subject or twin) running one op under one flag setting. */
export interface HypercubeCellInput {
  readonly runtime: string
  readonly op: string
  readonly flags: FlagLevels
  readonly status: string
  readonly medianMs?: number
}

export interface AllocCellInput {
  readonly runtime: string
  readonly op: string
  readonly flags: FlagLevels
  readonly status: string
  readonly allocB?: number
}

export interface HypercubeSource {
  readonly hypercubeFlags: ReadonlyArray<FlagLevels>
  readonly ops: ReadonlyArray<string>
  readonly hypercubeCells: ReadonlyArray<HypercubeCellInput>
  readonly subjectKey?: string
  readonly twinKey?: string
  readonly regimeGrid?: ReadonlyArray<unknown>
}

export interface HypercubeMatrixCol {
  readonly flags: FlagLevels
  readonly subjectStatus: string
  readonly twinStatus: string
  readonly subjectWallMs: number | null
  readonly twinWallMs: number | null
  readonly wallRatio: number | null
  readonly subjectAllocKB: number | null
  readonly twinAllocKB: number | null
  readonly allocRatio: number | null
}

export interface AtlasPhase2 {
  readonly subjectKey: string
  readonly twinKey: string
  readonly flagNames: ReadonlyArray<string>
  readonly hypercubeFlags: ReadonlyArray<FlagLevels>
  readonly hypercubeMatrix: ReadonlyArray<{
    readonly op: string
    readonly cols: ReadonlyArray<HypercubeMatrixCol>
  }>
  readonly fanovaWall: PairwiseFanovaResult
  readonly prim: {
    readonly crashBox: PrimBoxResult
    readonly slowBox: PrimBoxResult
    readonly winBox: PrimBoxResult
  }
  readonly dolanMore: {
    readonly subjectKey: string
    readonly twinKey: string
    readonly wall: DolanMoreProfile
    readonly alloc: DolanMoreProfile | null
  }
  readonly regimeGrid: ReadonlyArray<unknown>
}

export interface PrimCell extends FactorialCell {
  readonly crashed: boolean
}

/** The paired hypercube: the matrix and the cells each Phase 2 analysis reads. */
export interface HypercubePairing {
  readonly subjectKey: string
  readonly twinKey: string
  readonly flagNames: ReadonlyArray<string>
  readonly factorNames: ReadonlyArray<string>
  readonly hypercubeMatrix: ReadonlyArray<{
    readonly op: string
    readonly cols: ReadonlyArray<HypercubeMatrixCol>
  }>
  /** log2 wall ratio of every cell where the subject ran and a ratio exists. */
  readonly fanovaCells: ReadonlyArray<FactorialCell>
  readonly primCells: ReadonlyArray<PrimCell>
  readonly dmWallCells: ReadonlyArray<DolanMoreCell>
  readonly dmAllocCells: ReadonlyArray<DolanMoreCell>
}

/** Performance-ratio thresholds of the Dolan–Moré profiles. */
/** Friedman & Fisher (1999) minimum support β₀ for the slow box. */
const SLOW_BOX_MIN_SUPPORT = 0.05

export const DOLAN_MORE_TAUS: ReadonlyArray<number> = [
  1.0, 1.1, 1.25, 1.5, 2.0, 3.0, 5.0, 10.0,
]

/** Pairs every subject cell with its twin under the same op and flags. */
export function pairHypercube(
  source: HypercubeSource,
  allocCells: ReadonlyArray<AllocCellInput>,
): HypercubePairing {
  const { hypercubeFlags, ops, hypercubeCells } = source
  // A side that ran reports a positive, finite median; zero is what a measure
  // that never ran its function returns, not a measurement.
  for (const c of hypercubeCells) {
    if (
      c.status === `ok` &&
      !(Number.isFinite(c.medianMs) && (c.medianMs ?? 0) > 0)
    ) {
      throw new RangeError(
        `hypercube cell ${c.runtime}/${c.op} ran (status ok) but reports medianMs ${c.medianMs}: not a measurement`,
      )
    }
  }
  const flagNames = Object.keys(hypercubeFlags[0] ?? {})
  const factorNames = [`op`, ...flagNames]
  const runtimeKeys = [...new Set(hypercubeCells.map((c) => c.runtime))]
  const subjectKey = source.subjectKey ?? runtimeKeys[0] ?? `subject`
  // The twin is another runtime: with only one measured, every twin side is
  // missing, never the subject compared with itself.
  const twinKey =
    source.twinKey ??
    runtimeKeys.find((k) => k !== subjectKey) ??
    `${subjectKey} (no twin)`
  const cellKey = (runtime: string, op: string, flags: FlagLevels): string =>
    `${runtime}|${op}|${flagNames.map((f) => String(flags[f])).join(`|`)}`

  const byKey = new Map<string, HypercubeCellInput>()
  for (const c of hypercubeCells)
    byKey.set(cellKey(c.runtime, c.op, c.flags), c)
  const allocByKey = new Map<string, AllocCellInput>()
  for (const c of allocCells)
    allocByKey.set(cellKey(c.runtime, c.op, c.flags), c)

  const hypercubeMatrix: Array<{
    op: string
    cols: Array<HypercubeMatrixCol>
  }> = []
  const fanovaCells: Array<FactorialCell> = []
  const primCells: Array<PrimCell> = []
  const dmWallCells: Array<DolanMoreCell> = []
  const dmAllocCells: Array<DolanMoreCell> = []

  for (const op of ops) {
    const row = { op, cols: [] as Array<HypercubeMatrixCol> }
    for (const flags of hypercubeFlags) {
      const kA = cellKey(subjectKey, op, flags)
      const kB = cellKey(twinKey, op, flags)
      const chA = byKey.get(kA)
      const chB = byKey.get(kB)
      const alA = allocByKey.get(kA)
      const alB = allocByKey.get(kB)
      const wallRatio =
        chA?.status === `ok` && chB?.status === `ok`
          ? Number(
              (
                (chA.medianMs ?? 0) / Math.max(chB.medianMs ?? 0, 0.001)
              ).toFixed(2),
            )
          : null
      const allocRatio =
        alA?.status === `ok` && alB?.status === `ok`
          ? Number(
              ((alA.allocB ?? 0) / Math.max(alB.allocB ?? 0, 1)).toFixed(2),
            )
          : null
      const factors: Record<string, string | boolean | number> = { op }
      for (const f of flagNames) factors[f] = flags[f]!
      row.cols.push({
        flags,
        subjectStatus: chA?.status ?? `missing`,
        twinStatus: chB?.status ?? `missing`,
        subjectWallMs: chA?.medianMs ?? null,
        twinWallMs: chB?.medianMs ?? null,
        wallRatio,
        subjectAllocKB:
          alA?.allocB != null ? Number((alA.allocB / 1024).toFixed(1)) : null,
        twinAllocKB:
          alB?.allocB != null ? Number((alB.allocB / 1024).toFixed(1)) : null,
        allocRatio,
      })
      primCells.push({
        factors,
        crashed: chA?.status === `crash`,
        value: wallRatio ?? 1,
      })
      if (chA?.status === `ok` && wallRatio !== null) {
        fanovaCells.push({
          factors,
          value: Math.log2(Math.max(wallRatio, 0.01)),
        })
      }
      dmWallCells.push({
        costs: {
          [subjectKey]:
            chA?.status === `ok` ? Math.max(chA.medianMs ?? 0, 0.001) : null,
          [twinKey]:
            chB?.status === `ok` ? Math.max(chB.medianMs ?? 0, 0.001) : null,
        },
      })
      if (alA && alB) {
        dmAllocCells.push({
          costs: {
            [subjectKey]:
              alA.allocB != null ? Math.max(alA.allocB / 1024, 0.1) : null,
            [twinKey]:
              alB.allocB != null ? Math.max(alB.allocB / 1024, 0.1) : null,
          },
        })
      }
    }
    hypercubeMatrix.push(row)
  }

  return {
    subjectKey,
    twinKey,
    flagNames,
    factorNames,
    hypercubeMatrix,
    fanovaCells,
    primCells,
    dmWallCells,
    dmAllocCells,
  }
}

/**
 * The Phase 2 analyses over the paired hypercube: fANOVA on the log wall
 * ratio, PRIM boxes (crash cells; slow and win among the cells that ran),
 * and Dolan–Moré profiles for wall time and allocation.
 */
export function buildAtlasPhase2(
  source: HypercubeSource,
  allocCells: ReadonlyArray<AllocCellInput>,
): AtlasPhase2 {
  const {
    subjectKey,
    twinKey,
    flagNames,
    factorNames,
    hypercubeMatrix,
    fanovaCells,
    primCells,
    dmWallCells,
    dmAllocCells,
  } = pairHypercube(source, allocCells)
  const ran = primCells.filter((c) => !c.crashed)
  return {
    subjectKey,
    twinKey,
    flagNames,
    hypercubeFlags: source.hypercubeFlags,
    hypercubeMatrix,
    fanovaWall: fanovaPairwise(fanovaCells, factorNames),
    prim: {
      crashBox: primBumpHunt(primCells, (c) => c.crashed, factorNames),
      // A slow box is a statistical claim: Friedman & Fisher's minimum
      // support (5%). One crash is evidence enough, so the crash box has none.
      slowBox: primBumpHunt(
        ran,
        (c) => c.value >= 1.75,
        factorNames,
        SLOW_BOX_MIN_SUPPORT,
      ),
      winBox: primBumpHunt(ran, (c) => c.value <= 0.5, factorNames),
    },
    dolanMore: {
      subjectKey,
      twinKey,
      wall: dolanMoreProfile(
        [subjectKey, twinKey],
        dmWallCells,
        DOLAN_MORE_TAUS,
      ),
      alloc:
        dmAllocCells.length > 0
          ? dolanMoreProfile(
              [subjectKey, twinKey],
              dmAllocCells,
              DOLAN_MORE_TAUS,
            )
          : null,
    },
    regimeGrid: source.regimeGrid ?? [],
  }
}
