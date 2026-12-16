# Algorithmic Atlas Playbook

Use this playbook after Phase 1/2 sweeps to summarize the true algorithmic
character of a library across `API × mode flags × container × scale (N, Δ/N, D)
× runtime internals`, using the zero-gap functions in `src/perf-analyzer.ts` and
`src/combinators.ts`.

## The 6 Validated Atlas Views

Feed all views from one unified `HypercubeCell` schema:
`{ op, flags, wallMs, allocBytes, complexityClass, status: 'ok' | 'crash' }`.

1. **Gray-Code `2^k` Mode-Flag Hypercube** (`grayCodeHypercube`)
   - Order all `2^k` flag combinations by Gray code so adjacent columns flip
     **exactly one flag**. Render with an UpSet-style dot header and operation
     rows: sharp vertical color walls pinpoint the exact causal flag immediately.
2. **Exact Pairwise fANOVA Matrix + PRIM Bump-Hunting Failure Boxes**
   (`fanovaPairwise`, `primBumpHunt`)
   - Upper-triangular `%` variance matrix isolates pairwise mode collisions that
     1D sensitivity bars miss (e.g. `op × ArrayMethods`).
   - Run `primBumpHunt` on the hypercube cells to emit plain-English conjunctive
     failure rules (`op ∈ {...} ∧ flag = ...`) with exact verified `density` and
     `coverage`.
3. **Alluvial Before → After Class-Migration + Paired Dolan–Moré Profiles**
   (`dolanMoreProfile`)
   - Alluvial flow across complexity classes (`O(1)`, `O(log N)`, `O(N)`,
     `O(N²)`, `STACK`) makes regressions visually impossible to hide.
   - Paired **Dolan–Moré step curves** — **one panel for Wall, one separate
     panel for GC-inclusive Allocs (never dual y-axes!)** — measure robustness
     across all cells and **cap crashing variants honestly below 100%** at
     `nonCrashCount / totalCells`.
4. **2D Regime Phase Map (`N × Δ/N` Incremental-vs-Recompute Frontier)**
   (`regimeGrid`)
   - Diverging heatmap comparing the library against a naive fresh rebuild to
     map concrete operating zones (incremental win zone vs. bulk-rebuild zone).
5. **Runtime Cliff Radar (Fine Log-Spaced Sweep Around Engine Boundaries)**
   (`CLIFF_ATTRACTORS`, `logLadder`)
   - Paired log-log Wall & Allocation panels with vertical reference lines at
     probed engine boundaries (e.g. V8 `N = 64` and `N = 1,024` fast-property
     → dictionary transitions).
6. **Promise vs. Reality Triage Ledger**
   - Classify every empirical finding cleanly into:
     - **Enforced Laws** (fixed & mutant-calibrated in CI)
     - **Open Design Decisions** (contract-changing optimizations requiring
       maintainer approval)
     - **Documented Runtime Limits** (known engine or architectural boundaries).

## Rejected Visual Forms (Never Emit)

- 3D scatter plots
- Radar / spider charts
- Chernoff faces
- t-SNE / UMAP projections (distances distort cost surfaces)
- Dual y-axes on the same panel
