# TanStack Oracles signal inventory

## Reader's guide

Use this inventory to hand a feedback cluster or standalone item to a follow-up session. Cluster membership is provisional and follows reported attributes and explicit links. Closed issues and merged PRs supply historical context.

## Repo framing

TanStack Oracles packages the testing method extracted from TanStack DB. A maintainer authorizes the laws. An oracle runs generated and constructed histories against real production code and uses an independent model to predict the promised observations. A calibration plants a wrong observation to show that the check can reject it. [Method introduction](../packages/oracles/docs/intro.md) · [Oracle checklist](../packages/oracles/docs/oracle-checklist.md)

- **Authoring and replay.** `@tanstack/oracles` exposes `oracleProperty` and shared seed and replay configuration. Its packaged skills guide agents from probes and law proposals through authoring, gap closure, review, and setup. The framework declares Vitest and fast-check as peers. [Package manifest](../packages/oracles/package.json) · [Explore workflow](../packages/oracles/skills/oracles-explore/SKILL.md) · [Authoring workflow](../packages/oracles/skills/oracles-design/SKILL.md)
- **Ownership and gap evidence.** The gap check reads declared `owns` entries, serves instrumented source through Vitest, and reports what the owning checks distinguished across the histories they ran. The unmodified baseline comes first. A failing or nondeterministic test cannot judge a mutant. Passing tests in the same owner file can still judge. Completed runs report gaps even when the CLI exits successfully. [Runner contract](../README.md) · [Runner entry point](../packages/oracles/oracle-gaps/index.mjs)
- **Lint and distribution.** The companion ESLint plugin checks syntax for patterns that can disable checks or compromise model independence. Review covers promises and reasoning that syntax cannot establish. The two packages use a common preview pin. CI publishes the preview when its required jobs allow it. [Lint rules](../packages/eslint-plugin-oracles/README.md) · [Setup workflow](../packages/oracles/skills/oracles-setup/SKILL.md) · [Preview workflow](../.github/workflows/pr.yml)

The inferred design tradeoff is that ownership and repeatable observations make gap results attributable, while the strength of those results depends on the declared scope, the histories, and the runner environment. A work bound counts deterministically instrumented operations where it applies. Elapsed time controls execution budgets. This framing is maintainer-correctable. [Oracle guide](../packages/oracles/docs/guide.md) · [Work and timeout contracts](../README.md)

## Source coverage

The GitHub census was captured at 2026-11-30 18:38 UTC against main at 0175017b. It includes 89 open PRs and one open issue authored by schiller-manuel, plus the open Videorc feedback issue. The PRs were opened November 23–25, 2026. All seven batches reconciled by item ID. [Frozen baseline](https://github.com/TanStack/oracles/commit/0175017bf0fbae54441bbf58474ebe2e330768d7) · [Videorc #228](https://github.com/TanStack/oracles/issues/228) · [Census manifest](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/github/manifest.json)

The React Query hydration notes and five feedback logs cover November 12–29, 2026. They yielded 132 records. A record captures a reported experience, which can recur across entries from the same project. The capture covers Superagent Bluebird Promise, React Spinkit, Element Resize Event, Yuku, and Typography Next alongside React Query. The downstream run artifacts cited in the logs and external social sources were outside this pass. [Source provenance](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/provenance.json)

Historical searches used closed issues, merged main commits, and directly linked earlier PRs. Each report retains up to five items and two excerpts. Of 53 searches, 49 had related items and four reached a search or retention cap. T3 general PR search was unavailable for this repo. Some history lacks reaction counts or closure dates. [Historical index](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/historical-enrichment/index.md)

## Probable clusters

The full index lists all 53 clusters, with their grouping attributes, open-item metadata, representative evidence, and related history. The table highlights the 16 clusters with evidence from both GitHub and downstream reports. [Full cluster index](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/clustering/probable-clusters.md)

| Reported workflow or behavior                               | Open GitHub items | Downstream records | GitHub example                                               | Downstream example                                                                                                                  |
| ----------------------------------------------------------- | ----------------: | -----------------: | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Authored mutants / JSON entries and replacement text        |                 2 |                  3 | [PR #289](https://github.com/tanstack/oracles/pull/289)      | [typography-next](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/downstream/typography-next.md:191)            |
| Explore / law decisions without a maintainer present        |                 2 |                  1 | [Issue #228](https://github.com/TanStack/oracles/issues/228) | [yuku](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/downstream/yuku.md:14)                                   |
| Explore probes / resolving modules from scratch directories |                 2 |                  2 | [PR #251](https://github.com/tanstack/oracles/pull/251)      | [react-query-hydration](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/downstream/react-query-hydration.md:11) |
| Failure reports / law details, history and replay           |                 6 |                  4 | [PR #223](https://github.com/tanstack/oracles/pull/223)      | [react-spinkit](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/downstream/react-spinkit.md:8)                  |
| Gap check / baseline-only runs                              |                 2 |                  2 | [PR #221](https://github.com/tanstack/oracles/pull/221)      | [typography-next](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/downstream/typography-next.md:73)             |
| Gap check / only selectors and empty selections             |                 2 |                 11 | [PR #236](https://github.com/tanstack/oracles/pull/236)      | [typography-next](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/downstream/typography-next.md:179)            |
| Gap check / source selection and package coverage           |                 1 |                  2 | [PR #257](https://github.com/tanstack/oracles/pull/257)      | [react-query-hydration](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/downstream/react-query-hydration.md:23) |
| Gap check / temporary directories inside the package        |                 1 |                  1 | [PR #220](https://github.com/tanstack/oracles/pull/220)      | [react-query-hydration](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/downstream/react-query-hydration.md:41) |
| Gap check / Vitest config outside the package               |                 1 |                  1 | [PR #240](https://github.com/tanstack/oracles/pull/240)      | [typography-next](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/downstream/typography-next.md:249)            |
| Gap reports / survivors at stated law limits                |                 2 |                  2 | [PR #277](https://github.com/tanstack/oracles/pull/277)      | [typography-next](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/downstream/typography-next.md:285)            |
| Generated histories / seed behavior and replay              |                 6 |                  1 | [PR #264](https://github.com/tanstack/oracles/pull/264)      | [yuku](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/downstream/yuku.md:59)                                   |
| Oracle drivers / loading modules and module-level state     |                 2 |                  2 | [PR #212](https://github.com/tanstack/oracles/pull/212)      | [element-resize-event](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/downstream/element-resize-event.md:42)   |
| Oracle models / differential references and their execution |                 1 |                  4 | [PR #227](https://github.com/tanstack/oracles/pull/227)      | [yuku](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/downstream/yuku.md:43)                                   |
| Ownership / named classes and class-level code              |                 1 |                  1 | [PR #222](https://github.com/tanstack/oracles/pull/222)      | [react-spinkit](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/downstream/react-spinkit.md:7)                  |
| Ownership / reached methods and public entry-point evidence |                 2 |                  2 | [PR #279](https://github.com/tanstack/oracles/pull/279)      | [yuku](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/downstream/yuku.md:55)                                   |
| Setup / Vitest version prerequisites                        |                 2 |                  2 | [PR #249](https://github.com/tanstack/oracles/pull/249)      | [typography-next](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/source/downstream/typography-next.md:7)              |

## Standalone high-signal items

| Item                                                         | Title                                                                                                         | Status | Labels | Reactions | Comments | Updated (UTC) |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ------ | ------ | --------: | -------: | ------------- |
| [Issue #194](https://github.com/TanStack/oracles/issues/194) | Support running @tanstack/eslint-plugin-oracles on TypeScript 7 (tsgo) via an opt-in oxc-parser syntax parser | open   | none   |         0 |        0 | 2026-11-23    |
| [PR #198](https://github.com/tanstack/oracles/pull/198)      | feat(oracle-gaps): check tsconfig coverage and TypeScript errors in oracle files                              | open   | none   |         0 |        3 | 2026-11-24    |
| [PR #233](https://github.com/tanstack/oracles/pull/233)      | fix(oracles): do not infer the plan type from check, reached, or predict                                      | open   | none   |         0 |        2 | 2026-11-24    |
| [PR #262](https://github.com/tanstack/oracles/pull/262)      | feat(oracle-gaps): mark a gap that an ordinary test kills                                                     | open   | none   |         0 |        3 | 2026-11-25    |
| [PR #287](https://github.com/tanstack/oracles/pull/287)      | docs(skills): split an oracle file that a reviewer can no longer hold, over one shared module                 | open   | none   |         0 |        4 | 2026-11-25    |
| [PR #291](https://github.com/tanstack/oracles/pull/291)      | feat(oracle-gaps): list suspected invalid mutants with the generator's static evidence                        | open   | none   |         0 |        4 | 2026-11-25    |

The standalone ledger includes 15 downstream reports, including the preview 404 at main tip, React Query's render-count discrepancy under the gap runner, and Vite lookup under an isolated Bun install. It provides the source for each report. [Standalone ledger](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/clustering/standalone-high-signal-items.md)

## Unclustered and maintenance

| Primary placement          | GitHub items | Downstream records |
| -------------------------- | -----------: | -----------------: |
| Probable clusters          |           80 |                101 |
| Standalone                 |            6 |                 15 |
| Unclustered or unclear     |            4 |                 16 |
| Routine maintenance        |            1 |                  0 |
| Stale or duplicate-looking |            0 |                  0 |
| **Total**                  |       **91** |            **132** |

Every record has one primary placement. [Coverage ledger](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/clustering/coverage-summary.md) · [Unclustered and maintenance records](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/clustering/unclustered-maintenance-unclear.md)

## Ledger paths

- Batch assignments, evidence ledgers, normalized attributes, and source provenance. [Evidence index](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/evidence-index.md)
- Primary placements, concrete grouping attributes, and search terms. [Assignment ledger](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/clustering/open-item-cluster-assignments.md) · [Grouping attributes](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/clustering/cluster-attribute-basis.json) · [Cluster keywords](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/clustering/cluster-keywords.json)
- Earlier items, search terms, and coverage caveats for each cluster. [Historical enrichment](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/historical-enrichment/index.md)

Downstream logs and their extracts are local. Review quoted details before sharing the packet.

## Completed investigations

The follow-up investigations account for every survey cluster and primary source record. The separate report links each investigation and its verified claim ledger. [Complete investigation](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/completion/report.md) · [Investigation coverage](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/completion/coverage.json)

The exploratory design grammar relates the proposed changes across the complete survey. [Design grammar brief](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/completion/design-grammar-v2/brief.md) · [Proposal reconstruction](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/completion/design-grammar-v2/reconstruction.md)

## Agent-session evaluation

The [agent-evaluation project brief](agent-evaluation-brief.md) specifies a small runner, independent task graders, and a protocol for comparing the current package with candidate CLI and skills. Capture a baseline using independent task graders before changing the product. [Evaluation scope and existing tooling](/Users/kyle.mathews/.cache/oracles-misfits/2026-11-30.SpaxsC/completion/agent-session-evaluation.md)
