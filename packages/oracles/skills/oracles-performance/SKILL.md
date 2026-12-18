---
name: oracles-performance
description: Discover, deterministically localize, statistically verify, shrink, and promote performance laws for any JavaScript/TypeScript library using @tanstack/oracles (Surface Cartography swarm, broad Pass 0 V8 block-slope scanning, observer-isolated multi-instrument sweeps, pure-TS statistical & Algorithmic Atlas analysis, real performance mutants, and zero-monkeypatch metamorphic CI counter laws).
---

# Performance Oracles (v5 — Cartography-First, Deterministic-First)

Apply `@tanstack/oracles` to **performance** across any JS/TS library.

## Mental model: why this method works

**Benchmarks are unit tests for performance.** A hand-written benchmark suite
only shows the handful of points someone already thought to measure. TanStack
Oracles widens what an agent can see by replacing hand-picked examples with
generated inputs, stateful histories, independent models, and mutant gap checks.
Performance oracles make the same move with **two twists**:

1. **No absolute reference model → metamorphic (relational) laws.** There is no
   portable `expectedMs`. Sweep generated sizes, shapes, modes, and histories
   and judge **how related runs behave relative to each other** (`cost(4N)` vs
   `cost(N)`, `batched` vs `separate`, `twinA` vs `twinB`, `op_k` vs `op_1`,
   `roundTrip → baseline`).
2. **Thousands of runs create a triage problem → two reinforcing lenses + bridge.**
   - **Statistical radar (_where to look_):** A/A-calibrated nonparametric
     statistics (Theil-Sen, Wilcoxon + Holm-Bonferroni, exact 1D E-Divisive,
     circular-block perm `CUSUM+`, pairwise fANOVA, PRIM bump-hunting,
     Dolan–Moré profiles) separate structural cliffs from JIT/GC noise.
   - **Deterministic X-ray (_which line is broken, shrink, lock into CI_):**
     Exact integer counters on unmodified code — V8 Precise Coverage block
     slopes (`file:line:col` in `< 200 ms`) and zero-monkeypatch input probes
     (`Proxy` element probes, `CountingMap`/`CountingSet`, callbacks,
     `WeakRef`s) — pinpoint lines, shrink cleanly with `fast-check`, kill real
     performance mutants, and run in CI in milliseconds with zero flake.
   - **Cross-instrument divergence (_the bridge_):** Comparing wall/alloc slopes
     against JS block/work counts immediately exposes quadratic work hiding
     inside native C++ builtins (`new Map(base)`, `URLSearchParams.set`,
     `Array.shift`, V8 hidden-class transition overflows).

**4-beat loop:** **Cartography Swarm → Broad Pass 0 Battery → Statistical &
Atlas Triage → Mutant-Calibrated Zero-Monkeypatch CI Promotion.**

**Shipped zero-gap modules in `@tanstack/oracles` (use these — do not hand-roll!):**

- `src/combinators.ts` — `CLIFF_ATTRACTORS`, `withCliffs`, `edgeNumbers`,
  `edgeStrings`, `edgeKeys`, `positionalEdit`, `metamorphicTwinPlan`,
  `materializeTwin`, `grayCodeHypercube`, `logLadder`, `regimeGrid`,
  `makeFixturePool`.
- `src/cartography.ts` — `validateCartographyPackage` (8 mechanical gates).
- `src/perf-scanner-core.ts` — Source Map v3 VLQ decoder, V8 nested range
  inheritance, `fitScalingModels` (rejects JIT interior zero-dropouts).
- `src/perf-analyzer.ts` — `energyDistance1d`, `edivisive1dExact`,
  `cusumPlusStat`, `testStationaryTwinDiff`, `holmBonferroni`, `theilSenSlope`,
  `classifyDivergences`, `fanovaPairwise`, `primBumpHunt`, `dolanMoreProfile`.
- Companion docs: [`../oracles-cartography/SKILL.md`](../oracles-cartography/SKILL.md)
  and [`ATLAS.md`](./ATLAS.md).

---

## Core invariants (never violate)

1. **Relations, not absolute thresholds.** Never assert `elapsedMs < 5` or
   single-run constants (`calls <= 15`). Every law compares `>= 2` related
   inputs.
2. **Zero-mutation 2-tier deterministic observation:**
   - **Tier 1 (Pass 0 & deep localization):** `NODE_ENV=production node --jitless`
     V8 Precise Coverage on unmodified production bundles.
   - **Tier 2 (normal-JIT CI runners):** Zero-monkeypatch **input-only probes**
     (`Proxy` `getPrototypeOf`/`isExtensible` element probes on test inputs
     only, `CountingSet`/`CountingMap`, property getters, callback counters,
     `WeakRef` + macrotask checks, stack-depth checks). Never patch globals.
3. **Cross-instrument divergence is mandatory.** Pair work/block counts with
   clean wall-time and GC-inclusive `HeapProfiler` allocations through
   `classifyDivergences`. `perf-run.mjs` does this for every Node ladder and
   writes `divergences` (each ladder's slopes and flags; the digest keeps the
   flagged ones):
   - `UNCOUNTED_INTERNAL_SCAN`: `b_work === 0 && b_wall > 0.45`
   - `WORK_WALL_DIV`: `b_work !== 0 && |b_work - b_wall| > 0.35`
   - `HIDDEN_CLONE`: `b_alloc - b_work > 0.35`
   - `CPP_BUILTIN_DIV`: `b_wall - b_blocks > 0.35 || b_alloc - b_blocks > 0.35`
   - `SUSPECT_COLD_CACHE_HIT`: `isCold && b_work === 0 && maxWork <= 2`
4. **Strict 4-pass observer isolation.** Never time wall-clock latency while
   `HeapProfiler`, `PreciseCoverage`, or heavy proxies are attached.
5. **Mandatory A/A null controls & per-arm activation.** Pass an identical A/A
   twin (`p_holm >= 0.01`) AND a stationary fixed-base twin-difference control
   (`p_edivisive >= 0.01 && p_cusum >= 0.01`), and verify every A/B arm
   activates its target path.
6. **Raw per-iteration samples on disk.** Write JSONL to disk; never collapse
   before saving or dump raw tables into chat.

---

## Phase 0 — Surface Cartography & Environment Audit

1. **Run the deterministic scan first** (`scripts/cartography-scan.mjs`,
   Round 0 of `oracles-cartography`): surface, mode flags, benchmarks,
   authority, coupling clusters. The multi-agent swarm (Rounds 1–2) is
   optional when the perf spec encodes the input dimensions directly.
2. **Pin one exact production bundle across Pass 0, Phase 1, and Phase 4:**
   Check `package.json` `exports` **and** inspect `dist/` for `*.production.*`
   / `*.prod.*` even when `exports` omits `"production"`. Use
   `--conditions=browser` for client paths.
3. **Relations, not twins.** A performance law relates two of the target's
   own workloads: an arm `x@variant` (a plugin, option or mode turned on)
   against its base `x` (the id before the last `@`), related automatically, or any pair you declare in
   the spec's `relations` (`{ a, b, kind, expect }`, expect one of
   `a-slower`, `a-faster`, `no-difference`): batched against separate,
   cost(4N) against cost(N), op_k against op_1, a round trip against its
   baseline. Another library is rarely needed; when the target's docs
   compare against one, make it an ordinary workload `x@impl` on one side
   of a relation. `twinRun` is gone and fails validation.
4. **jsdom / Headless DOM Warning (critical!):** jsdom's `insertBefore` and
   event bubbling are artificially **`O(N²)`**. Always pair DOM ladders with a
   raw-DOM jsdom control or Pass 0 JS block scan before investigating wall-time
   exponents, and confirm DOM-heavy cliffs in real Chromium (Playwright) before
   classifying them as library defects. The reverse holds too: jsdom's own
   costs can hide a library cliff, so a DOM workload that measures fine in
   jsdom is unconfirmed until it also measures fine in Chromium.

---

## Phase 1 — Broad Pass 0 Battery → Observer-Isolated Sweeps

### Pass 0 — Broad V8 Block-Slope Battery FIRST (mandatory!)

Before running heavy wall-clock sweeps, run **one 2-second `--jitless` battery**
across **every** candidate workload from `cartography/candidate-laws.json`
(specifically including `positionalEdit` single-leaf updates & `0 → N-1` moves,
batching, canceling/round-trip, mode twins, and container/value-domain twins):

- Uses `decodeSourceMapV3` + `buildCoverageSnapshot`/`lookupInheritedCount` +
  `fitScalingModels` to pinpoint `O(N)`, `O(N²)`, `O(2^L)`, and `catch` storms
  to original `src/...:line:col` in `< 200 ms`, while separating real JS bugs
  from jsdom DOM quirks immediately.
- Set `freshCtxPerRun: true` on a Node workload whose target caches per
  context: every timed run then gets its own context, built off the clock,
  and the ladder is marked `cold` (what `SUSPECT_COLD_CACHE_HIT` needs). The
  runner reports `warmupCollapses` (a largest-size point whose last samples
  fell below a tenth of its first) and `lowActivity` (a Pass 0 workload with
  fewer than 10 block hits at every size: it barely ran the target). Read
  them in the digest; do not compute them by hand.
- **Depth checks** (`depthChecks`): `run(d)` builds a structure `d` deep;
  the runner bisects the largest `d` that neither throws nor fails
  `postCheck` (`stackCeilings`). An optional `errorPathRun(d)` builds the
  same structure near that ceiling and throws a deliberate user error from
  inside it; declare that error with `expectError: (err) => boolean`. The
  runner records an `errorPathEscapes` entry when another error arrives
  instead (the library's catch, cleanup or error boundary overflowed and
  replaced yours), when nothing arrives (`swallowed: true`), or when an
  error escapes as `uncaughtException`. Without `expectError`, every throw
  is recorded. Under the normal JIT a ceiling is not monotone in depth and
  moves between runs, so the Node pass also reports `jitStackCeilings`
  (`{ low, high }` over five bisections); quote that range, not one number.
- **CPU attribution (Pass D, `passDCpuAttribution`)**: the runner profiles
  every super-linear workload and every slope violation for 40 ms and lists
  the five target functions with the most self time (the runner's own frames
  and Node internals excluded), source-mapped. V8 charges a native builtin
  (`Array.prototype.shift`, `splice`, Map/Set operations) to its JavaScript
  caller, so read each function's `hotLines`: a large share on one line that
  calls a builtin is that builtin's time, not the function's own code.

### Phase 1 Sweeps — Experimental Design Split & Hygiene

- **Decompose harvested repo benchmarks into generator dimensions (never
  defer runtime workloads):** Map every workload, metric (`wall`, `p95`,
  `alloc`, `retainedHeap`, `domNodes`, `bundleFootprint`), and runtime mode
  (`NODE_ENV=development`, headful or cold browsers, trusted input, CPU
  throttling, and the target's own mode flags) from `scan.json` into composable
  `fast-check`/DoE axes and
  verify coverage via `reconcileBenchmarkCoverage` (only external non-runtime
  pipelines such as separate app bundlers or unavailable browsers belong in
  `scopeLimits`).
- **Ladder both size and edit count.** For every collection × operation family
  (and with patches, plugins or options on), ladder the base size `N` _and_
  the number of edits `k` per call (`regimeGrid` over `N × Δ/N`). A cost
  quadratic in `k` — one inverse patch `unshift`ed per Set add — is invisible
  to a ladder over `N` alone.
- **Name variant arms for the paired diff.** Give a flag/plugin/option-on
  workload the id `baseline@variant` (or `pairsWith: 'baseline'`). Pass 0 then
  reports `pairedArmDiffs`: the blocks the variant runs more or fewer times
  per element, which localizes a flag's cost even when every block is linear.
- **Module-global modes get a module instance per cell.** When a target's
  modes live in module state (`enablePatches()`, `setAutoFreeze()`), import it
  once per hypercube cell with `await import(freshModuleUrl(url, cellKey))`
  from `combinators`, so cells cannot leak into each other.
- **Structured DoE** (`logLadder`, `regimeGrid`, `grayCodeHypercube`) for Phase
  2 scaling, fANOVA, PRIM, and the Algorithmic Atlas + **large-`N` spot checks
  (`20k–150k`, depth `2k–10k`)**.
- **Cliff-Targeted PBT** (`withCliffs` × `CLIFF_ATTRACTORS` × `2^k` flags) for
  crashes, parity, and mode-interaction cliffs.
- **Stationary vs. Chained-History Drift:** Use interleaved `A, B, B, A` blocks
  on a **fixed base** for the A/A null gate; use **true state chaining
  `s_{k+1} = op(s_k)`** interleaved with a fixed-base twin to test history
  independence.
- **Harness hygiene (non-negotiable):**
  1. Batch `innerRepeats` until each timed sample exceeds `50–200 µs` on Node
     `hrtime.bigint()` — and **`>= 4.0 ms/sample` in browsers** (Chromium
     quantizes `performance.now()` to `0.1 ms` for Spectre mitigation; single
     sub-millisecond calls produce bogus `0.00× / 10.00×` ratios and inflated
     log-log slopes).
  2. Warm up until consecutive medians agree within 15% AND (`>= 50 ms` or
     `>= 10k` calls), then `gc()`, then burn-in. Always `await Promise.resolve()`
     between blocks to drain microtasks (prevents false microtask heap leaks!).
  3. Use `makeFixturePool(count, factory)` + `prepareBlock()` outside timed
     blocks for destructive/freezing ops (`autoFreeze`, `splice`, streams, DOM
     `Event`s).
  4. **4 isolated passes:** (1) Clean `hrtime` + `cpuUsage()` + `perf_hooks` GC
     - `process.on('warning')`; (2) GC-inclusive `HeapProfiler.startSampling`
       (`samplingInterval: 1024`, minor + major GC included); (3) sync-builder
       `WeakRef` + clearable box + macrotask `setTimeout(r, 15)` + 2× `gc()` over
       3-step histories (`control` → `released` → `afterUnmount`, `unmount()`); (4) zero-monkeypatch input
       probes paired with `workCount` on every ladder point.
  5. **Probe Calibration Rules:** Never trust an input probe (`CountingMap`,
     `CountingSet`, `Proxy`) until you observe it go **RED** on the unfixed
     baseline or an injected mutant — V8 C++ fast paths (`new Map(map)`,
     `Object.assign`, `[...arr]`) routinely bypass JS hooks. Always: (a) pass
     `edgeRecordPairs()` directly as top-level props/records (never wrapped in
     `{ rec }`), (b) drive `MutationObserver` on the target library's own
     synchronous updates and drain with `mo.takeRecords()` before
     `mo.disconnect()`, (c) return `{ control, released, afterUnmount,
unmount() }` WeakRefs from a `retentionChecks` box and drop the
     `control` and `released` objects outside any retained closure, so
     `controlFreed === true` (enforced by
     `perf-run.mjs`'s `probeCalibrationWarnings`), and (d) include
     `null`/`boolean`/`undefined` slots when testing collection/children APIs.
  6. **Validation, every run (`--validate` + `--only`):** Every run
     validates first and stops before Pass 0 on any failure; `--validate`
     stops after it (`< 2s`), so run it while building the spec. It runs the
     smallest point of every spec section (workloads and twins, depth checks,
     retention boxes, null gate, drift, counters, compat probes, hypercubes,
     active search, browser bundle) and, with `--scan <scan.json>`, the
     coverage ledger and **public-API coverage**: V8 records which target
     functions those runs execute, and every public API in the scan's
     `apiSurface` must have run (a value export such as a symbol must be
     referenced by the spec) or be deferred in `coverageClaim.deferred` as
     `{ id: 'api:<name>', reason }`. Coverage is measured, never declared.
     `validate.json` lists each section: `ok`, the `error` when not, a
     `warning` (a depth check failing at depth 1), or `skipped` (metamorphic
     laws need measured artifacts). Claim every scan mode in `coverageClaim`
     (swept, or deferred with a reason). Use `--only pass0|node|browser|phase2`
     when tweaking a single stage.
  7. **What a run records and reports:** a section that throws during a stage
     (or a ladder whose `verify` fails at any size: `verify` runs at every
     ladder point) is listed in `sectionErrors`; the rest of the stage is
     kept and the run exits 1. A depth check whose failed probe breaks the
     target (React's renderer after an overflow) is bisected again in fresh
     processes (`isolatedDepthChecks`). Pass 0 records each workload's raw
     heap profile (`heap/<id>.json`, under `--jitless` so nothing is
     inlined); the report's `allocAttribution` and the digest's
     `allocHotspots` (for flagged divergences) name the functions that
     allocated the bytes. The Node stage records every workload raw in
     `phase1-node.json` (design grammar FP10) and reduces nothing: one
     warm-up per workload (until two consecutive block medians agree
     within 15%, after at least 50 ms or 10,000 calls), then at each size
     each batch's wall and start time, the runs per batch (carried from the
     previous size), single-run allocation samples, every call it made and
     the point's elapsed ms. A point takes at most the spec's
     `sampleBudgetMs` (default 1000) once it has 7 rounds: up to 11 for an
     unrelated workload and 30 for a related one. The runner records the
     round floor a relation needs, ceil(log2(80 R)) for R relations (the
     exact paired test's smallest p with r pairs is 2 / 2^r, and Holm over
     one claim per relation needs it well below 0.05 / R). A relation is
     judged at its decisive size, the largest shared size whose rounds
     reached the floor; with none it is `underpowered`, never a false
     `no-difference`.
     Related workloads are sampled together in rotating rounds, so round i
     of each arm forms a pair. The report is the Python analysis package
     (`analysis/`, scipy and statsmodels; needs `uv`, and `UV_DEFAULT_INDEX`
     when PyPI is not reachable) applied to those records: each ladder's
     per-run median and p95, warmup head and tail, allocation and slopes,
     and each relation at every shared size: `ratio` (median of the
     per-round a / b ratios), its paired bootstrap `lo`–`hi` interval, the
     Wilcoxon signed-rank `p`; and per relation its `decisiveN`, `pHolm`
     (Holm over the decisive points), its `finding` (`a-slower`,
     `a-faster`, `no-difference`, `underpowered`) and whether it `holds`
     its expectation. Judge a relation by its interval and `pHolm`,
     never by one ratio. Check `perf-digest.json` for
     `suspectUnflushedAsync.length === 0`,
     `probeCalibrationWarnings.length === 0` and `sectionErrors.length === 0`.

---

## Phase 2 — Offline Statistical & Atlas Analysis

Feed raw JSONL directly into `src/perf-analyzer.ts` (never hand-roll formulas):

1. **A/A null gate first:** `holmBonferroni` on paired A/A (`p >= 0.01`) AND
   `testStationaryTwinDiff` (`pEdivisive >= 0.01 && pCusum >= 0.01`).
2. **Scaling & divergence:** `theilSenSlope` + upper-tail + `classifyDivergences`
   across `wall`, `cpu`, `alloc` (`>= 32 B/op`), `blocks`, and `work`.
3. **Algorithmic Atlas (optional but high-leverage):** Read [`ATLAS.md`](./ATLAS.md)
   and run `grayCodeHypercube`, `fanovaPairwise`, `primBumpHunt`, and
   `dolanMoreProfile` over your `2^k` mode hypercube.

---

## Phase 3 — Adversarial Code-Gap Audit & Contract Triage

Read production source (including re-exported workspace deps) for static red
flags and unexercised shapes/alphabets/thresholds, probing every suspect with
Pass 0 before classifying it.

**Contract Preservation Rule (mandatory):** Any repair that alters observable
return types, reference identity, callback argument types (e.g. raw vs. draft),
external-DOM repair semantics, or mutation propagation is a **law change /
maintainer design decision** — measure the tradeoff, report it, and **never
change the contract silently**.

---

## Phase 4 — Shrink, Mutant-Calibrate, Promote & Visualize

1. **Counter-based shrinking + Metamorphic Form Checklist (hard gate):**
   - [ ] Compares **`>= 2` related inputs** (`N` vs `4N`, `D-1/D/D+1`,
         `depth=0` vs `depth=2`, `batched` vs `separate`, `from→to` move matrix).
         No single-run absolute thresholds!
   - [ ] **Zero global monkeypatching** (input-only `Proxy` probes,
         `CountingSet`/`CountingMap`, callbacks, `WeakRef`, `--jitless` depth).
   - [ ] **No internal JS API spies** (`Array.prototype.unshift`, `new Set`,
         `Object.getOwnPropertyDescriptors`, `base.forEach`) as the primary law.
2. **Real mutant calibration + differential semantic parity:** Every law must
   go RED on unchanged code or a real injected performance mutant, GREEN on the
   repair, and pass high-volume randomized differential parity (`>= 500`
   chained steps) with zero correctness regressions.
3. **CI Promotion Sequencing Gate + Bundle-Size Accounting:**
   - **Promote deterministic laws into the repo's real test suite immediately
     after the first verified repair — BEFORE any cleanup, unification, IC, or
     bundle-size refactoring pass.**
   - Report **full and tree-shaken core gzip/brotli deltas** (distinguishing
     core vs. opt-in plugins).
4. **Shareable Algorithmic Atlas & Monograph:** Emit a self-contained,
   light/dark interactive Algorithmic Atlas via
   `node scripts/render-atlas.mjs <atlas-input.json> <out.html>` (pure SVG,
   verdict-first action strip, plain-English method intro, internal metamorphic
   laws first, concrete maintainer stories, `.atlas-guide` plain-English chart
   guides + hover `.atlas-readout` lines, `.callout-blue` decision cards, and
   explicit scope limits). Visually inspect rendered views in both light and
   dark themes.
