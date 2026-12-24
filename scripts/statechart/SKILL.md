---
name: statechart
description: Check a bounded TLA+ model locally, draw a statechart, and relate a failing path to an oracle or implementation.
---

# Statechart

Start with a question the maintainer could answer by looking at a path. For instance, can a reply make a cancelled search visible again?

## Pick the evidence

- To see what an existing oracle **sampled**, run `pnpm devtools /path/to/package`, sample a file and open **Statechart**. Pick a field, split its values, and click a state or arrow to see its histories. An absent transition might be rare, impossible, or missing from the generator. Check the actual observations and their alignment.
- To see what a finite model **allows**, use the command below. Prefer an existing specification, config and project instructions. With no spec, model only the actions, actors, visible outcomes and bounds relevant to the question. Label assumptions and proposed rules explicitly. Approval of a production law stays with the maintainer.

## Run locally

Use Node 24 and pnpm 11 in this checkout. Run `pnpm install --frozen-lockfile` once. The checker uses the pinned `tla-ts` package and renders with Pele locally. No Java, external renderer or runtime package install is needed. Run only trusted projects and views. A view is executable JavaScript with local permissions.

Try this pair. The first intentionally exits 1 and the second exits 0.

```sh
d=scripts/statechart/example
out=$(mktemp -d)
pnpm statechart "$d/Request.tla" --view "$d/view.mjs" --out "$out/late"
pnpm statechart "$d/Request.tla" --config "$d/safe.cfg" --view "$d/view.mjs" --out "$out/safe"
echo "$out"
```

Open each `index.html`. Choose the broken rule, use the arrow keys, and inspect which variables changed. Step back to **Searching** and take **Reply** instead of **Cancel**. Click a box for a path from an initial state, then try other concrete states behind the same label. Open **Selected history as JSON** for the prefix through the current step.

Use `pnpm statechart SPEC.tla [--config FILE] [--view FILE] [--histories FILE] [--out DIR]`. The defaults are the sibling `SPEC.cfg`, labels made from all variable values, and `SPEC-chart`. Use a fresh output directory for every run. To attach the result to a local oracle, use a path such as `--out ../project/tests/search.test.ts.views/cancellation`. **Views** picks up the HTML. Re-run explicitly after a model change. Keep generated files out of commits unless requested.

## Check the model

1. Use the project's constants, constraints, fairness and deadlock settings. State the bounds. A valid terminal state can trigger a deadlock report. Check the project's invocation before interpreting it. If the project already runs TLC with `-deadlock`, express that as `CHECK_DEADLOCK FALSE` in a temporary config copy and disclose the difference. Never suppress a check to obtain a passing result.
2. In new exploratory models, write `Next` as a disjunction of named actions. Model intended terminal behavior explicitly. Give each safety rule an `INVARIANT` and temporal rules a `PROPERTY`. A property may need a loop to explain it. Include a deliberately wrong variant to check that the rule distinguishes the behavior.
3. Check the report first. The tool runs the configured rules, then rechecks the remaining rules after a failure. A budget of 100,000 distinct states can cut off follow-up checks. Report unchecked rules, constraints, and any incomplete drawing. The whole command has a two-minute timeout. Above 500 states only counterexample paths are drawn. A clean larger run has a report and no diagram.
4. The CLI exits 0 for a clean check, 1 for a broken rule, 2 for errors or timeout, 130 or 143 for interruption. Successful checks and counterexamples publish a directory together. It contains `report.md`, `tlc.out`, additional rule logs when needed, `graph.json` and `index.html`. A diagram adds `chart.mmd` and, when rendering succeeds, `chart.svg`. If Pele cannot draw it, inspect the diagnostic and Mermaid source.

## Choose a useful view

Write a small, deterministic ES module. See [the cancellation view](example/view.mjs). Keep the states that explain the outcome. Name each arrow in the reader's terms.

| Optional export            | Meaning                                                                                                                                                                                                                    |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state(vars)`              | A string names a state, an array such as `['Request', 'Pending']` nests it, and an object such as `{ Request: v.phase, Network: v.network }` shows parallel regions. A sequence uses one-based keys and a set is an array. |
| `step(action, from, to)`   | A label for an action or `null` to hide it. Preserve the witness and reachability. Mention hidden steps.                                                                                                                   |
| `group(vars)` and `colors` | A phase and its color map. Choose blue, orange, purple, yellow, teal, tan or pink.                                                                                                                                         |
| `title`                    | A short description of the question.                                                                                                                                                                                       |

Aim for a chart a reader can trace in one sitting. Merge states that act alike. Split a label if it mixes a failure and a working state (`mayBreak`) and hides the decisive distinction. The compiler can fall back from parallel regions to parents if regions would suggest impossible combinations. Open the report for this explanation. Adjust the local [blueprint stylesheet](blueprint.css) in a scratch copy for custom styling.

For an agent, `graph.json` links each node to its state IDs. Start with a state marked `start`, then follow `steps` by matching the exact `from` ID to the previous `to`. Keep the action and destination at each step. Values are TLA+ display strings. For a complete graph, select among the recorded outgoing transitions to construct alternate paths. Never concatenate arrows just because two boxes have the same label. Check `scope` and skip states marked `past` for in-bounds walks. With `VIEW` or `SYMMETRY`, the checker can store a representative of several states. Validate candidate paths against the original model.

## Overlay recorded histories

Pass `--histories FILE` to import a JSON array. Each entry has a name and a sequence of frames. For example, the [BTree adapter](example/btree/map.mjs) translates adjacent driver observations into changes in occupancy. See the [local walkthrough](../devtools/README.md#compare-with-a-bounded-model).

```json
[
  {
    "name": "First insertion",
    "frames": [
      { "action": "Init", "vars": { "size": "0" } },
      { "action": "Grow", "vars": { "size": "1" } }
    ]
  }
]
```

Start with `Init`, then supply the exact action names from `graph.json`. Use optional `vars` to identify the destination by a subset of its variables, with values as printed TLA+ strings. Each frame must have a unique in-bounds match from the preceding concrete state. The importer rejects missing or ambiguous steps, incomplete graphs and configurations using `VIEW` or `SYMMETRY`. Document any assumptions about unobserved steps or actors. Only claim coverage for the histories that actually map.

The HTML viewer weights paths by distinct histories or total traversals in the first N entries. Click an arrow to inspect a witness or a dashed arrow for a model-only path. Replay a model-only path against the driver before treating it as a legal test input. The concrete count includes in-bounds steps hidden by the view. Drawn arrows can merge many steps or show one step in several regions. The SVG and Mermaid files retain the base drawing.

## Hand off

Give the diagram, the config, the command, and a short account of what held, what broke and what the model leaves out. For each broken rule give the path, changed values and any repeating segment. Replay the actions against the actual system when making an implementation claim. If replay disagrees, investigate the model and mapping first. A deliberately weakened model demonstrates sensitivity of a check.

## Provenance and verification

The compiler, worker and workflow adapt [pstack statechart at 8075841](https://github.com/aidenybai/plugins/tree/8075841093b50cf039d0ee573c78b606580d1ef8/pstack/skills/statechart) from [cursor/plugins#1151](https://github.com/cursor/plugins/pull/1151). The [MIT license](LICENSE) covers the upstream work. This checkout uses Node directly and adds local rendering, a graph export and an interactive viewer. These are experimental checkout tools outside the published packages.

```sh
pnpm exec tsc -p scripts/statechart
node scripts/statechart/smoke.mjs
```
