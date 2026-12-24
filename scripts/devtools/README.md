# Local oracle devtools

A checkout-only experiment for watching an agent write an oracle. Browse files across trusted worktrees, sample the current generator, inspect examples at the edges and see what changed on save.

## Start

Use Node 24 and pnpm 11. Install dependencies in the consumer as for its own tests. From the Oracles checkout run

```sh
pnpm install --frozen-lockfile
pnpm devtools ../my-project ../another-worktree
```

Open the printed loopback URL. Pick a file, then **Sample file**. Use **Inputs only** to look at a generator while the model and driver are under construction. The file still has to load. The first sample populates the property list, including properties registered in loops. Search matches paths and loaded IDs.

Try a narrower first session in an installed TanStack DB checkout with its workspace dependencies built.

```sh
pnpm devtools --match 'cleanup-queue-oracle|btree-map-oracle' ../db/packages/db
```

- **Overview** leads with the law and the statechart. Click an arrow to inspect a matching step. Purple dashes mean that only constructed histories took the transition. Red marks violations with a unique recorded destination. The counts on red labels include both sources. The chart shows observed behavior. It cannot establish which unobserved paths are legal.
- **Changes** compares the current sample to the preceding one or a pinned baseline. Click counts in either column to see the original recordings.
- **Histories** shows inputs, resolved plans, observations and model results. **Definition** shows the law, ownership, transformed functions and declared calibrations.
- **More** contains the full chart controls, statistics, input distributions and experiments.

### Review a change

Try the following command, then open the observer property.

```sh
pnpm devtools --samples 200 --seed 42 --match live-query-observer-hydration-oracle \
  --property live-query-observer.hydration-terminal ../db/packages/db
```

Use **Pin baseline** before an agent starts editing. The reference stays in this tab for that property across successive saves. **Unpin baseline** returns to comparing the last two samples. The sidebar's **Changed** filter always compares the last two runs of each file and includes test source edits or changes to the recorded sample. It can include sampling noise. A fraction next to an ID counts required states reached by generated histories. A violation is reported separately.

Use **Before** or **Pinned** and **Now** to switch recordings. **Changes** shows edits to the sampled test file, differences in reach, and the first changed field for each matched input. Inputs must have the same source, name and displayed history. Ambiguous duplicates and clipped inputs are skipped. Results are bounded and can hide further changes. A changed seed, sample size or generator can change the population. Earlier inputs are not replayed.

The local server captures test files up to 1 MiB at the start of each run. The patch covers the whole test file, including other properties. Imported helpers and production source are outside this patch. The worker may see a later edit if the file changes during sampling. Editing a projection redraws both samples through the current projection.

For a property with no temporal projection, the overview looks for changing production fields across repeated steps. A suitable field is marked **Inferred**. A case matrix takes priority when available. Otherwise the browser shows named state reach or a few actual inputs if the oracle only reports an assertion. The chart omits fixed and sweep inputs when generated draws exist. The table includes every source.

### Detailed views

- **Distributions** uses generated draws when available. Inspect field distributions, action frequencies and adjacent pairs. Click a bar or a matrix cell to filter histories. Action recognition looks for arrays with a string `type`, `kind`, `op` or `command`. Missing pairs can be illegal.
- **Statechart** shows traffic between recorded states. Pick a field and click an arrow to step through a matching history. Use [the comparison](#compare-draws-with-constructions) to find paths missing from the draws. For non-temporal projections, **Cases** shows a clickable matrix.
- **Experiments** compares two observations within a history or plots a response against a numeric input. [Try a controlled sweep](#paired-experiments-and-response-curves).
- **Histories** shows inputs, resolved plans, production observations and model results. Scrub the recorded checkpoints. Equal-length result arrays can be paired by index, including nested arrays such as `cuts`. The UI marks this inference. Many commands may lead to one observation. Some drivers only report an assertion judgment.
- **Views** appears when an agent drops self-contained HTML beside the test. For `tests/cart.test.ts` use `tests/cart.test.ts.views/totals.html`. Each view runs in a sandboxed frame with inline scripts and styles, no shared origin, and no automatic access to the recordings. Include the visualization's data in the file.

## Sampling and watching

The scanner uses the declarations API on `*.test.*` and `*.spec.*` files. Each file runs from its nearest package directory. Use a package path to keep large projects focused. New or edited oracle files trigger sampling. Changes to helpers or sources in a package resample files already opened for sampling there. The watcher polls about every two seconds, coalesces edits, and streams completed properties as they arrive. It ignores symlinks, hidden directories, dependencies and common build outputs. Imports outside the selected package can require a manual refresh.

| Option            | Behavior                                                                                                                   |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `--match REGEX`   | Filter by package-relative test path, case-insensitive, and immediately queue those files                                  |
| `--property ID`   | Sample just this ID inside matching files. Combine with `--match` for a fast loop                                          |
| `--projection TS` | Add a trusted chart or matrix projection. Repeat for additional files                                                      |
| `--sweep FILE`    | Append histories from one trusted local .mjs generator                                                                     |
| `--inputs`        | Start in generation-only mode                                                                                              |
| `--samples N`     | Up to 500 generated draws per property, or the first N enumerated cases. Default 24                                        |
| `--seed N`        | Signed 32-bit fast-check seed. Default 42                                                                                  |
| `--no-watch`      | Only resample on request                                                                                                   |
| `--port N`        | Default 4317. Use 0 for an available port                                                                                  |
| `--once`          | Sample all selected files, print one JSON summary per property and exit. Errors and sample violations set a nonzero status |

For an agent or a terminal, try

```sh
node scripts/devtools/index.mjs --once --seed 42 --samples 48 \
  --match btree-map-oracle --property btree-map.total-number-history ../db/packages/db
```

Only add trusted projects. Sampling executes project code with your local permissions, including config, setup and hooks in both modes. The server binds to `127.0.0.1`. Results can contain sensitive test values. They stay in a private temporary directory removed on normal exit. No account or external service is required by the app.

## How far the preview goes

A disposable child runs the target's Vitest environment. An in-memory Vite plugin intercepts the bare `@tanstack/oracles` import, including re-exports. It registers separate preview tasks and exposes the installed runner's private `runOne`, `buildBases` and `fc` in memory. No change to the oracle, installed files, or published API is needed. This depends on the ESM layout tested with Oracles 0.0.8 and 0.0.9, Vitest 4 and 5, and fast-check 4. Direct source imports, other runners and browser-mode tests can require a different bridge.

The preview draws via `fc.sample`, builds one witness per construction with `seed + index`, and includes fixed examples. It runs the real driver, observation guard, model and check, including probe bindings. A pass belongs to a single history. The app does not run registration validation, full campaigns, aggregate reach assertions, shrinking, determinism checks, calibrations or mutation testing. Use the project's normal `oracle-gaps` command for those checks. A preview seed is not a failure replay command.

Values are display projections. Special values such as `NaN` get labels. Deep, long or large values can be clipped, so displayed equality can hide a difference. A property stops recording at 1,000 histories or 6 MiB of rows. Preview tasks have a 60-second Vitest timeout and the file worker has a ten-minute backstop. Reduce draws or select one property for slow drivers.

## Exercise the wiring in this checkout

```sh
pnpm --filter @tanstack/oracles build
pnpm exec tsc -p scripts/devtools
node scripts/devtools/smoke.mjs
```

This loads an existing ESLint plugin oracle in a disposable consumer, checks input and driver modes, edits a helper, and checks repeat sampling, an HTML view and request handling. The prototype lives outside the published packages. Its own design has no adopted oracle yet.

## Compare draws with constructions

Try these from the Oracles checkout. Only the first command is needed for the observer example.

```sh
pnpm devtools --seed 42 --samples 400 --match live-query-observer-hydration-oracle \
  --property live-query-observer.hydration-terminal ../db/packages/db

# Or browse all seven examples at a smaller sample size
pnpm devtools --seed 42 --samples 48 \
  --match 'live-query-observer-hydration-oracle|collection-gc-transaction-oracle|pooled-live-query-failure-oracle|reverse-index-oracle|cursor-oracle|in-evaluator-oracle|comparison-oracle' \
  ../db/packages/db
```

In **More → Statechart**, choose **Generated + constructed**. This is the default when both sources are present. The slider takes the first N generated draws from the current recording and keeps one witness per construction. The comparison excludes fixed and enumerated examples. Use the source filters to inspect those separately.

- **Solid arrows** carry generated traffic. Counts and widths use distinct draws by default, or generated traversals if selected. A construction never increases an arrow's weight.
- **Dashed arrows** have constructed witnesses and zero generated hits. Click one to inspect its first occurrence, or click the constructed-only count to cycle through gaps. Gold tracks the selected step. A gold dashed arrow still has zero generated hits.
- **Two-step paths** count three consecutive projected states in one history. Checkpoints omitted by the projection break the sequence. Select a path to filter histories and jump to the end of its first occurrence.
- **Cases** appears for a matrix projection. Each in-scope input contributes to one cell. Its main number counts generated draws. Purple cells have only constructed examples. A dash means neither source showed the combination. Click a cell to see the actual inputs.

The denominator counts distinct state pairs (including loops) or cells seen in either source. Sample coverage can increase or decrease as new pairs appear. This says nothing about parts of the design that both sources missed. An automatic overview can regroup values when the sample changes. For stable comparisons, give states names and thresholds in a projection.

At DB `2a58e59`, seed 42, set the observer slider to 48, 174 and 185. At 174 all 11 observed arrows appeared in draws. The first consecutive **Ready → Cleaned up → Loading** appeared at 185. Check **Two-step paths**. These are observations of the public snapshot, so the same command can have different effects.

### Small TypeScript projections

The [projection types](projection.ts) and [examples](projections/) live in this checkout. Examples match the exact property ID. To try your own, pass `--projection /absolute/path/view.ts` (repeatable) and save edits while the app is running. The browser reloads the projection against the existing sample. Use only trusted files. They execute as same-origin browser modules with access to preview data. Use standalone modules with erasable TypeScript and type-only imports. The scanner never imports projections from a consumer automatically.

| Example                                 | Property                                         | What the view counts                                        |
| --------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------- |
| [Observer](projections/observer.ts)     | `live-query-observer.hydration-terminal`         | Status shown after commands, with gaps for skipped commands |
| [Cleanup](projections/gc.ts)            | `collection-lifecycle.gc-persisting-transaction` | Visible keys in A and retirement of B                       |
| [Failure](projections/health.ts)        | `pooled-live-query.failure`                      | Peer 0 status and retained rows                             |
| [Reverse index](projections/reverse.ts) | `reverse-index.requested-null-placement`         | Index direction and changed null placement by read type     |
| [Cursor](projections/cursor.ts)         | `cursor.sent-boundary`                           | Ties and later candidates by boundary                       |
| [Membership](projections/membership.ts) | `evaluators.in`                                  | Boolean or unknown result by list source                    |
| [Comparison](projections/comparison.ts) | `comparison.array-first-difference`              | Additional collation calls in two paired batches            |

For a temporal view, export a default `Projection`. Order up to four groups in `states`. Return one of those labels from `state(frame)` or `undefined` when the observation is unusable. An optional `step(from, to)` names the effect. The chart merges arrows with the same endpoints. Observations and aligned model values are bounded display data. An inferred command only exists when there is one more checkpoint than commands.

For a functional oracle, export a default `Matrix` with `kind: 'matrix'`. Return zero-based row and column indices from `cell(record)`, or `undefined` for out-of-scope cases. A pair of comparator calls can describe two inputs in a single experiment. Treating those as time steps would imply a lifecycle the oracle never specified.

## Paired experiments and response curves

Try two functional DB properties under **More → Experiments**.

```sh
pnpm devtools --samples 48 --seed 42 --match comparison-oracle \
  --property comparison.array-first-difference ../db/packages/db

pnpm devtools --samples 48 --seed 42 --match cursor-oracle \
  --property cursor.filtered-bounded-scan \
  --sweep scripts/devtools/sweeps/cursor.mjs ../db/packages/db
```

**Suggested** views come from generated recordings alone, even when other sources are loaded. At least 12 draws must have the same checkpoint layout after removing reach markers.

- Two observations with the same checkpoint name suggest a pair. Compare shared scalar fields, ordered lists or slots in small fixed-width batches. Click a field to inspect its differences. Equality is on displayed data. A repeated checkpoint could also be a step in a process. The app cannot tell if an input transformation actually did anything.
- For one observation, try numeric inputs and array lengths against observed numeric fields and lengths. For two matching observations, try numeric changes. Require three distinct x values, varying y and absolute Spearman rank correlation of at least 0.35. Ignore exact copies. Inspect at most 24 fields per side, up to three levels deep. Show up to four associations, ranking direct numeric outputs first, then by strength. This is a browsing heuristic. It can miss non-monotone effects and find coincidental correlations.

**TypeScript** views supply meaning. In the [prefix example](projections/prefix.ts), compare the first array comparison with and without a shared prefix. The driver adds an element before the generated prefix. The callback count can change while the ordering sign stays the same. The chart weights matching pairs by the square root of their count. Click a group to inspect the recordings.

In the [scan example](projections/scan.ts), choose the sweep, k = 3, and 64 matching rows. Click a series to inspect its histories. The [sweep](sweeps/cursor.mjs) varies size, limit and order, with five seeded shuffles at selected sizes. The counter measures collation calls. The dashed upper bound comes from the law. For ordinary draws, the unbounded result length is a proxy for passing rows and nulls can bypass the counter. Raw input length can be misleading after filtering and edits.

### Adding an experiment

Use a standalone [Pair or Curve](projection.ts) with `--projection`. Return `{ x, y, series? }` from `measure(record)` or return `undefined` to leave a row out. Check the excluded count. Pairs can add two context strings. Curves can group by `facet`, label binary outcomes and show a threshold or a linear ceiling. Lines require `connect: true` on a sweep series with one measurement per x. Only the original oracle decides pass or fail.

To run additional inputs, explicitly pass one trusted local `.mjs` file to `--sweep`. It executes in the preview worker with Node permissions. Default-export a generator taking a property ID that yields `{ name, history }` and yields nothing for unrelated IDs. Avoid top-level await. The author is responsible for valid histories. Native examples run first. Sweep rows have a separate source and share the 1,000-history and 6 MiB per-property limits. Editing the sweep file resamples the selected suites. Editing a projection just redraws existing data.

## Statecharts

Start with a driver that records several checkpoints. Try this from the Oracles checkout.

```sh
pnpm devtools --seed 42 --samples 48 --match btree-map-oracle \
  --property btree-map.total-number-history ../db/packages/db
```

Open **More → Statechart** and select `Production.size`. The overview groups values into up to four states. Split at 8 to see how often the tree grows past eight keys and how often it comes back. Try switching from generated draws to constructed examples. Only adjacent recorded values contribute transitions. A missing arrow might be rare, impossible or absent from the generator.

The app names states from the field and its values. For a generic size, count or length, it borrows a unit when exactly one neighboring array matches every observed pair. For example, BTree's size matches the length of its entries. Arrows describe observed effects. If every crossing also has a command aligned by position, the chart lists the inferred commands. A single entry can disappear through either `clear` or `delete`. For `cleanup-queue.history`, one command can produce several checkpoints, so the timer chart labels only the change in timer count.

Width defaults to **Histories**, counting each row once per arrow. Switch to **Traversals** to include repetitions. Width scales with the square root of the count relative to the busiest arrow. Loops include changes within a group. Click an arrow to filter to its histories and jump to the first match. Play or scrub the history to move the gold highlight and compare production and model observations below it. The app labels inferred command and model alignment.

### Compare with a bounded model

The [BTree example](../statechart/example/btree/) models key counts from 0 to 43. It classifies changes in size, so a drop from one to zero always counts as losing one key. This model permits sequences the input generator might never produce. Its six boxes use fixed boundaries so that the drawing stays the same as the sample grows.

With the driver preview above complete, run these commands in another terminal. Substitute the printed loopback URL if needed.

```sh
d=scripts/statechart/example/btree
out=$(mktemp -d)
node "$d/map.mjs" http://127.0.0.1:4317 > "$out/histories.json" &&
  pnpm statechart "$d/BTreeOccupancy.tla" --view "$d/view.mjs" \
    --histories "$out/histories.json" --out "$out/chart"
echo "$out/chart/index.html"
```

Open the HTML. Move the slider to compare prefixes of the generated sample. Click a dashed arrow to get a model path through a transition with no sampled witness. Compare **Drawn arrows** with **Concrete transitions**. Merging states can hide many unvisited steps, even with every arrow lit up.

The live chart works directly from checkpoints. The checked chart is a snapshot and needs an explicit [mapping to the model](../statechart/SKILL.md#overlay-recorded-histories). To browse it inside devtools, write to a fresh directory under `TEST_FILE.views/` and open **Views**. Rebuild after changing the model or sample.
