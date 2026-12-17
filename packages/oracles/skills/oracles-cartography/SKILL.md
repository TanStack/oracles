---
name: oracles-cartography
description: Run deterministic zero-cost pre-scan (surface, AST signals, API coupling graph, Louvain clusters, authority harvest across docs/tests/git, import-safe scaffold) followed by a bounded multi-agent Cartography Swarm over a file bus to emit a validated, runnable cartography/ package fast and cheaply even on small models.
---

# Surface & Input-Space Cartography Swarm (v3 — Deterministic Pre-Scan + Louvain Clustering)

Use this skill **before** writing an oracle file or running performance sweeps
(and as the opening reconnaissance step of `oracles-explore`). Round 0, the
deterministic scan, is always run. The swarm rounds (1–2) are optional when
the next step (an oracle or a perf spec) encodes the input dimensions itself.

## Architecture: Deterministic Pre-Scan (`$0.00`, `< 200 ms`) → Bounded Swarm

```
Round 0 — Deterministic Script (`node scripts/cartography-scan.mjs`, $0.00, < 600 ms)
  • Auto-detects monorepo `.git` repoRoot (scans docs/benchmarks/scripts/examples/fixtures/tests/git)
  • Reconciles ALL ESM exports subpaths vs TS/.d.ts AST + exact raw/gzip/brotli bundleFootprint
  • Extracts modeFlags, runtimeModes, throws, globals, class fields, 9 AST red flags
  • Harvests existingBenchmarks (npm scripts, code, result JSONs, doc tables) + metrics + modes
  • Builds weighted API coupling graph + budget-constrained Louvain modularity clusters
  • Harvests word-boundary authority hits across README/docs/ADRs/JSDoc/tests/git log
  • Emits `cartography/.bus/scan.json` (incl. fail-closed `coverageChecklist`) + `generators.scaffold.mjs`
                                    │
          ┌─────────────────────────┴─────────────────────────┐
          ▼ (small: 1 cluster / weight <= 300)                ▼ (large: K clusters — user picks all or subset!)
   1 Cartographer reads `scan.json` + key lines        K parallel Cartographers (1 per cluster + its crossEdges)
          │                                                   │
          ▼                                                   ▼
   1 Fresh Independent Critic 5 (8-point checklist)    Per-cluster Critic + 1 Cross-Boundary Critic
          │                                                   │
          ▼                                                   ▼
   1 Validator 6 fills `generators.scaffold.mjs`       Validated `cartography/` package (`ok: true`, 8 gates!)
```

### Harness-Portable Bus Layout

```
cartography/
├── .bus/
│   ├── scan.json                 ← Round 0 deterministic pre-scan ($0.00)
│   ├── scouts/
│   │   ├── 01-authority.json     ← Refined from scan.json (no doc/git re-grepping!)
│   │   ├── 02-types.json         ← Refined from scan.json (adds distinguishing histories)
│   │   ├── 03-dynamics.json      ← Actions, declaredStates, boundaries, >= 1 exclusion
│   │   └── 04-metamorphic.json   ← Applicable families + relations (all 7 heuristics)
│   ├── challenges.json           ← Fresh Critic 5 tickets (<= 8 high-signal gaps)
│   └── bus.jsonl                 ← Append-only stage/challenge/fix log
├── generators.scaffold.mjs       ← Round 0 import-safe template ($0.00)
├── generators.mjs                ← Final runnable fast-check + DoE + 8-gate package
├── validation-receipt.json       ← `validateCartographyPackage` (`ok: true`, minExclusions >= 1)
├── candidate-laws.json           ← Structured candidate laws & open questions
└── surface-map.md                ← Final handoff (rendered cleanly from validated bus)
```

---

## Strict Execution Rules (Optimized for Small / Cheap Models)

1. **Run Round 0 FIRST (never skip):**
   ```bash
   node <ORACLES_PKG>/scripts/cartography-scan.mjs <targetPkgDir> \
     --out <outDir>/cartography --max-weight 60 --exclude oracles/,sweeps/
   ```
   - On large repos (`oracles-explore` entry): show the developer the discovered
     Louvain clusters, weights, red flags, and estimated cost (`~$0.05–$0.15/cluster`
     on GLM-5.3-Flash / Haiku 5.5) and let them choose **everything (recommended)**
     or a **subset of clusters**.
2. **Round 1 (Cartographer, strictly READ-ONLY, ZERO bash/node probes):**
   - Start from `.bus/scan.json` (already contains verified `publicApis`,
     `internalOnly`, `modeFlags`, `runtimeModes`, `existingBenchmarks`,
     `bundleFootprint`, `redFlags`, `moduleMutableState`, `couplingEdges`,
     `clustering`, and `authorityHits`). Decompose every harvested workload,
     metric, and runtime mode into **orthogonal generator dimensions** (tree
     shape, hook/state mix, update op, text/element alphabet, runtime mode,
     observables) rather than deferring repo benchmarks or enumerating them as
     disconnected scripts. Read ONLY the specific source lines needed to invent
     **distinguishing histories**, **step-to-step dynamics**, and **metamorphic
     twin relations** (all 7 heuristics: `intent`, `data-structure`, `twin`,
     `irrelevance`, `lifecycle`, `git`, `user-feel`).
   - Emit compact `01..04.json` (`< 3 KB` each, `>= 1` real exclusion).
3. **Round 1.5 (Fresh Critic 5 — 8-Point Blind-Spot Checklist):**
   - Fresh context reading **only** `scan.json` + `01..04.json` (`<= 6` tool calls).
   - Check specifically: (1) public vs internal-only parity, (2) throw recovery /
     module-global queue wedging, (3) `WeakRef` retention & unsubscribed idle
     reads, (4) async stale settlement / rejection / abort races, (5) value-domain
     cutoffs (`undefined`, `-0`, `NaN`, invalid `Date`, `Set`/`Map` equality,
     `shallow` vs `compareShallow`), (6) batching (`B × M` bilinear, nested,
     net-zero canceling batch), (7) `>= 1` real exclusion (never put valid edge
     cases like `set(undefined)` in exclusions!; a runtime exclusion the
     target rejects by throwing names the error in `expectedError`, such as
     `RangeError`, because any other throw counts as a crash), (8) every `declaredState`,
     `applicableFamily`, and `crossBoundaryEdge` mapped.
4. **Round 2 (Validator 6 — Fill Scaffold & HARD STOP at `ok: true`):**
   - Start from `generators.scaffold.mjs` → write `generators.mjs` (keep
     `pathToFileURL` CLI guard, **ZERO `process.exit()`**, **ZERO `fc.pre` /
     `.filter`**, keep arbitrary leaves primitive — build `Date`/`Set`/`Map`
     inside `probe()`, never in `fc.constantFrom` — `ProbeOutcome = {
attemptedActions, executedActions, accepted? }`, and `>= 1` real exclusion,
     enforced by `validateCartographyPackage`!).
   - Pass `attestCoverageUrl` (a path fragment of the target's own source
     or dist, such as `/packages/immer/src/`) to `validateCartographyPackage`:
     a claimed API then counts as covered only when V8 coverage shows its
     function ran during that generator's probes, so a `covers` entry the
     probes never exercise fails the `coverage-attestation` gate.
   - Run `node generators.mjs` until `ok: true` (`0` crashes, `0` failures).
   - Write `candidate-laws.json` and `surface-map.md` (`<= 80` lines), append 1
     line to `.bus/bus.jsonl`, and **STOP IMMEDIATELY** (do NOT build Phase-1
     benchmark or 400-run law-measurement harnesses inside Cartography!).

---

## Measuring Swarm Quality (Score Every Tuning Run)

1. **Cost (USD)** — compute from exact per-model $/1M token pricing (`input`,
   `cache_write`, `cache_read`, `output`), never raw tokens alone.
2. **Wall clock** — total seconds from Round 0 start to `validation-receipt.json` `ok: true`.
3. **Completeness** — `ok: true`, `0` crashes, `>= 1` exclusion, import-safe
   `generators.mjs`, and recall against real APIs, mode flags, hidden states,
   and metamorphic defect classes.
