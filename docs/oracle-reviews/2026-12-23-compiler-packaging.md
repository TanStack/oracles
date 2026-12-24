# Compiler packaging oracle and review repairs

The source paths below are relative to `packages/oracles`, except the CI workflow.
The reviewed starting commit is `cc7f271dfed9c01b626f4349c198fcb507a95d01`.
The base is `04bc120ddfa6d3ea66b759313d29ad0dda9e6d64`.

## Approved promises

Kyle Mathews (GitHub KyleAMathews), 2026-12-23, approved ESM-only public builds,
compiler and notice byte preservation, exact replacement on rebuild, command
isolation and a five-second normal oracle-file budget. After Windows CI
measured 11.834 s and an isolated Windows run measured 6.5 s, he approved a
platform-specific whole-file budget: twenty seconds on Windows, five seconds
elsewhere (2026-12-23). Functional histories and checks are unchanged.

During review, he rejected the earlier arbitrary-string filename interpretation:
only conventional TypeScript declaration names are supported. The rule is
`lib.d.ts` or `lib.<component>...d.ts`, where each intervening component is a
nonempty lowercase ASCII alphanumeric word. Examples are `lib.es2020.array.d.ts`
and `lib.decorators.legacy.d.ts`. Empty components, punctuation and embedded
line terminators are rejected. He also identified an empty leftover `bin/`
as a failure, so replacement now compares the complete output tree.

The initial line-terminator interpretation and its 78/10,000 result were based
on the superseded rule. They are not current defect or release-note claims.

The private `typescript.cjs` destination preserves the existing receiving
contract of `oracle-gaps/declarations.mjs#cliTypeScript`. It does not expose a
public CommonJS build. CommonJS source/config analysis remains supported.

## Reviewed source identities

These Git blob IDs pin the repaired sources without requiring this evidence
file to refer to its own future commit:

| File                                             | Blob                                       |
| ------------------------------------------------ | ------------------------------------------ |
| `compiler-package.ts`                            | `b50aea3ab8dd2e41b55539f57b9274e5395747d7` |
| `tests/compiler-package-oracle.property.test.ts` | `fcc5837f8a48a265d1965bd889ba29fd30b04fdd` |
| `tests/compiler-package-mutants/semantic.json`   | `1a22c692b3a53cc1d326c9f96b128e3dcc487420` |
| `vite.config.ts`                                 | `1106174425a26a42d58691ced1fbdbb61d3fa241` |
| `tests/package.test.ts`                          | `2a35da54fd1c71c4ee9ac2d894c9920ff7b96e78` |
| `.github/workflows/pr.yml` (root)                | `110969d149f95992d1674b950c4dbb43335a0186` |

## Design and histories

The selector model splits names into components and validates their words;
production uses a regular expression. The copy model builds a fresh file map
from each current installation's bytes. No previous output is model state:
removing a library and replacing bytes at an existing path are both decided
by the latest source. A stateful model would retain irrelevant old output.

The design-grammar triggers fired during review: three semantic gaps occurred
in the selector, and the maintainer revised the filename and directory model.
The parts are filename components, required source bytes, ignored source entries,
and the completed output tree. Each has a witness: a wrong anchor/separator,
corrupt bytes, a locale directory, and an empty stale command directory.
Conventional names revise the old rule; exact directories strengthen the old
file-only comparison. No owns list was narrowed.

Pure inventories contain 0–24 unique names. They combine arbitrary UTF-16
strings, wrapped declaration strings, valid conventional names, and single
insertions/deletions/substitutions in the prefix or suffix. Framed neighbors
vary their middle words instead of depending only on named counterexamples.
A construction retains the original witnesses, including `xlib.d.ts`,
`libxd.ts`, `lib.xd.ts`, `lib.dXts` and `lib.dxts`.

Filesystem histories have 1–3 installations, 0–6 library-directory files,
0–3 locale directories, and 0–64 bytes per file. They include every locale
name and every non-compiler noise filename found in the actual installed
TypeScript library directory. The compiler itself is a required source entry.
All 100 actual declaration names fit the conventional word grammar.

Fixed and random campaigns share generators and drivers. Seed 20261223 is fixed.
The selector draws 100 inventories; each copy campaign draws 25 histories,
plus five bases of every construction. Required states are filename boundaries,
removed-library/changed-compiler rebuilds, stale commands, no standard libraries,
absent output, changed bytes at a retained library name, and a payload above
eight bytes. Every named state is forced five times in its own constructed unit
in both campaigns. The no-standard-libraries construction contains `tsc.js`,
so it is not merely an empty-directory case.

Errors become plain observations with `<scratch>` replacing temporary paths.
The normal file budget has its own final `oracleProperty`: its clock spans
dependency loading and collection through the final packaging check. Vitest's
`vi.hoisted` captures the start before this file's static imports evaluate.
Unit timeouts are backstops.
A bound calibration supplies six units, each 20% of the platform budget,
whose cumulative 120% exceeds the same whole-file boundary. Each unit
remains below the five-second per-test backstop on both platforms. Functional checks remain separate from the budget check.

## RED, GREEN and semantic challenges

The revised model failed on unchanged reviewed production before the selector
was changed. The captured CLI stream from the 2026-12-23T18-18-41 run contains:

```text
oracle-gaps: baseline fail tests/compiler-package-oracle.property.test.ts: 6 of 51 tests failed
oracle-gaps: baseline 1 of 1 oracle file failed (provisional)
```

The subsequent selector repair implements conventional names. The authored
`accept-nonconventional-declarations` mutant restores the superseded selector
and is rejected at the filename comparison.

The three reviewers found missing near-miss frames, aggregate budget enforcement,
range/receiving weaknesses and evidence issues. The supplied wrong selectors
were verified as surviving the initial grammar. After the repairs, a seed-20261223
sample of 10,000 inventories from the actual revised arbitrary distinguishes:

| Wrong selector                       | Inventories that reject it |
| ------------------------------------ | -------------------------: |
| superseded nonconventional-name rule |                       7215 |
| dropped start anchor                 |                        159 |
| wildcard declaration separator       |                        136 |
| wildcard TypeScript separator        |                        123 |
| wildcard component separator         |                        394 |

These are shares under this generator, not defect prevalence in compiler releases.
All samples use the unchanged independent component model. The actual production
selector rejects the reported near misses.

Review-repair run `b9862601b5ff` passed 60 tests twice, in 4.5 s and 4.1 s,
with no nondeterministic or blocked tests. It considered 55 mutants:
18 operator mutants and 14 authored mutants in owned code were all rejected;
23 Vite configuration sites remain explicit uncovered warnings. There were
zero gaps and zero production crashes. The final source set includes both
`compiler-package.ts` and `vite.config.ts`.

The authored challenges cover the revised old selector, source maps, commands,
compiler renaming, both notices, wrong bytes with correct paths, retained stale
output, four anchor/separator mistakes, an extra empty `bin/`, and truncation
after eight bytes. They fail registered comparisons, rather than timing out or
crashing outside a check. The source-selection calibration adds one wrong pair
to an otherwise correct result. Byte and tree calibrations corrupt only their
own promised observation.

## Automated review follow-up

CodeRabbit review `6485192876` covered `8a5961b913ef0a78c5954013782ece81f833a189`.
It found that the initial file clock excluded static-import evaluation. A
controlled import-time clock advance of 6000 ms passed all 60 checks before
the repair, and failed only the budget history and its clean calibration
history after the start timestamp moved to `vi.hoisted`. Functional checks
still passed; no actual sleep or machine-load assumption supplied this witness.
Removing the controlled advance restores the ordinary GREEN run. Final focused
run `7a0dd8a10a02` passed all 60 tests twice (4.1 s and 4.9 s), killed all
32 owned mutants, and reported zero gaps, crashes or nondeterministic tests.
The same 23 unowned Vite/configuration sites remain explicit wiring warnings.

To reproduce this distinction, temporarily add this import before the start
capture in the oracle file:

```ts
import './.compiler-budget-probe.mjs'
```

Create that sibling module with:

```js
const realNow = performance.now.bind(performance)
const importCost = process.platform === 'win32' ? 21000 : 6000
performance.now = () => realNow() + importCost
```

Run the focused `start`/`watch` command below with `--no-mutants` instead of
`--mutants ...`. The hoisted start rejects the dependency cost above the platform budget;
replacing only `vi.hoisted(() => performance.now())` with `performance.now()`
incorrectly passes it. Restore the hoisted start, remove the temporary import
and sibling module, and rerun for GREEN.

The same review identified a missing import/output in the grammar-control
snippet and an incomplete watch example. Both examples below now run directly.
The CI failure-summary matcher was also checked against singular and plural
CLI summaries. Controlled wrapper probes reject both summaries and provisional
reports, accept a complete killed-mutant report, and verify that a timed-out
watch calls `stop` with the recorded pid and a separate cleanup deadline. A
real child-process timeout returns `ETIMEDOUT`, as the wrapper expects.

Its patch-release compatibility warning follows the adopted ESM-only decision
and `RELEASING.md`'s pre-1.0 patch rule. The changeset and README document the
migration to ESM or dynamic import; CommonJS project analysis is preserved.

The Windows budget failure is a recorded law revision, not a production
correctness defect. The isolated RED run used the original five-second limit;
the approved platform allowance changes only the aggregate completion bound.
Per-unit timeouts remain five-second backstops. The first macOS verification
under concurrent host load reported 5.7 s and 5.0 s, correctly failing the
unchanged five-second law; that provisional run is not GREEN evidence. The concurrent-read experiment
was discarded and is absent from the final driver. The final oracle imports
the freshly built framework module as its harness, avoiding repeated TypeScript
transformation of unrelated framework sources. The packaging entry points
remain live source imports. Building before a gap run is already required.
No functional history, observation, model, ownership or run count changed.

Windows run `ab0248fc29f9` passed all 60 checks twice (5.4 s and 4.6 s) and
rejected all 32 owned mutants, with no gaps, crashes or nondeterministic tests.
A separate controlled 21000 ms import-time clock advance failed exactly the
two budget checks under the new 20000 ms limit. No actual sleep supplied the
late observation. The temporary dependency and import were removed afterward.

Final verification of the built harness and six-unit calibration used
macOS run `826a55545610` (60 tests in 4.9s and 4.9s) and Windows run
`826a55545610` (60 tests in 7.5s and 5.7s). Both rejected all 32 owned mutants,
with zero gaps, crashes or nondeterministic tests. The same 23 unowned Vite
wiring sites remain explicit. Sequential host verification avoids competing
with the Windows VM during a macOS timing run. Concurrent-host probes that
crossed five seconds remained provisional; the five-second limit was retained.
The final Windows source also rejects the controlled 21000 ms import advance.

## Parallel collection and integration builds

CodeRabbit review `6486143122`, on `2305325d`, identified a collection race:
the oracle imports the built framework while two integration tests rebuilt
that same workspace output. An actual Vite build was paused immediately after
its filesystem removal operation and a reader imported the missing framework
module. Node reported `ERR_MODULE_NOT_FOUND` for `dist/esm/oracle-property.js`.
This was a collection/runtime failure, not a registered oracle kill.

The integration file now builds once in a private package copy. It copies the
manifest's declared package files, including existing output when present,
plus build configuration, and links installed development dependencies. Thus
the real Vite build and incremental-output checks remain, and library and private-compiler output stay within that copy. Both npm and pnpm package that copied result.
The fixture is removed after the file, including when a check fails.

A permanent guard compares the workspace output's paths, sizes and modification
times before and after the integration file. Rebuilding identical bytes still
changes timestamps and is rejected. A controlled wrong build destination
reproduced that assertion failure; the same selected test passes without the
control. All five macOS package tests pass in 19.12 s. An independent watcher
and content/timestamp comparison observed zero workspace output changes over
the full run. The existing real-compiler byte comparisons and installed
CommonJS project witness remain in those same tests.

The copied inputs also retain npm's implicitly included README/license files
and ignore controls. A source-vs-copy non-dist pack-list comparison first failed
with the missing `README.md`, then passed after the fixture preserved implicit
metadata. This checks the fixture's input fidelity as well as its build output.

Windows passed all five isolated package checks under Vitest 4.1.12 (57.88 s)
and 5.1.2 (54.11 s), with zero shared-dist filesystem events and unchanged output
content/timestamps. A fresh Vitest 5 build followed by the focused, baseline-only
gap check also passed all 60 oracle checks. The full mutation evidence remains
the 32-mutant runs above.

CI now builds the package before Vitest 5 test collection. Its prior fresh
checkout had no built framework and failed before registering the oracle.
Windows runs the installed-package file separately from the other 28 files,
retaining its 180-second timeout. File-list probes on macOS and Windows verify
the exact 28+1 partition of all 29 files, with no omission or overlap. This
removes competing file workers from the installed-package feedback loop.

The final metadata-preserving fixture passes all five package tests on macOS
and Windows/Vitest 5, with the shared output guard and zero filesystem changes.
Typechecking, ESLint, formatting, nine release-workflow checks and all 27
path-classifier samples pass. No compiler-packaging law or generated campaign changed
while repairing collection and CI setup.

The review's repeated release-boundary warning follows the existing ESM-only
decision and pre-1.0 patch policy; it does not change either contract.

## Receiving checks and CI

All five package tests pass. The real build/pack check now compares every byte
of the compiler, both notices and all 100 declarations against the installed
compiler. It also checks public ESM loading, export targets and declarations,
the browser-safe route graph, and absence of CJS builds.

The installed-tarball fixture additionally analyzes a project with
`type: "commonjs"`, a native `vitest.config.cjs` that calls `require`, and a
CommonJS production source. Its oracle imports the installed ESM package.
The existing compiler-command preservation checks still cover incremental
installs, `npm ci`, uninstall, and a pnpm-packed preview. The fixture uses
the workspace's peer-tool versions, so floating peer resolution cannot
silently change its dependency graph.

CI now executes the authored mutant set through `oracle-gaps start/watch`.
It stops a failing run by its recorded pid and rejects provisional evidence
or any mutant outcome other than a registered kill. A cumulative ten-minute
deadline bounds the start/watch calls; cleanup has its own ten-second allowance. The exact CI wrapper
was also executed locally and completed with zero gaps. Nine release-workflow
tests and the 27-sample path-classifier check pass.

Rerun from the repository root:

```sh
export pnpm_config_verify_deps_before_run=false
export npm_config_verify_deps_before_run=false
pnpm --filter @tanstack/oracles build
node packages/oracles/oracle-gaps/index.mjs start \
  --package packages/oracles \
  --source compiler-package.ts,vite.config.ts --contexts 1 \
  --mutants packages/oracles/tests/compiler-package-mutants
# Set PID and LOG to the values printed by start.
# Repeat watch after each return until it prints "oracle-gaps: done".
# Act on a failing baseline, blocked result or gap before continuing.
node packages/oracles/oracle-gaps/index.mjs watch --log "$LOG" --pid "$PID"
pnpm --filter @tanstack/oracles exec vitest run tests/package.test.ts --maxWorkers=1
```

Grammar controls can be rerun with the existing fast-check dependency:

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import fc from 'fast-check'

const bytes = fc.array(fc.integer({ min: 0, max: 255 }), { maxLength: 64 })
const snapshot = fc.record({
  compiler: bytes,
  license: bytes,
  notice: bytes,
  libraries: fc.dictionary(fc.constant('lib.d.ts'), bytes),
  directories: fc.array(fc.constant('cs'), { maxLength: 3 }),
})
const history = fc.record({
  stale: fc.constant(null),
  snapshots: fc.array(snapshot, { minLength: 1, maxLength: 3 }),
})
const controls = {
  emptyHistory: history.canShrinkWithoutContext({ stale: null, snapshots: [] }),
  outOfRangeByte: bytes.canShrinkWithoutContext([256]),
}
assert.deepEqual(controls, { emptyHistory: false, outOfRangeByte: false })
console.log(controls)
JS
```

A probe against the actual test arbitrary also confirmed both refusals and
accepted a valid one-installation history.

## Scope and checklist

Selected source entries must be readable regular files, and output directories
must be writable and independent. Normal non-declaration directories are ignored.
A directory named like a selected declaration violates the regular-file premise;
native copying reports an error. Symlinks, permission failures, concurrent builds
and failed-installation recovery have no adopted promise here.

The Vite adapter, source/destination resolution and build/test configuration
remain covered by the real build/pack check, as in the approved design.
Their 23 uncovered mutation sites remain visible. No coverage claim includes
route runtime behavior or arbitrary compiler API semantics.

| Requirement | Evidence                                                                                                       |
| ----------- | -------------------------------------------------------------------------------------------------------------- |
| ORC-001     | Revised filename/tree decisions and retained byte/budget authority are recorded in every law and above.        |
| ORC-002     | Component parsing and source-byte maps do not call production classification.                                  |
| ORC-003     | Opening contract and adjacent prose separate model, histories, driver and comparisons.                         |
| ORC-004     | Bounds, reconstruction, near-frame edits, source directories, byte ranges and exclusion controls are explicit. |
| ORC-005     | The real selector and filesystem copier run; every completed tree or normalized error is observed.             |
| ORC-006     | Four bound calibrations and 14 semantic mutants challenge the intended comparisons.                            |
| ORC-007     | Fixed/random campaigns retain the same histories and replay support.                                           |
| ORC-008     | No stateful model is introduced; the latest source independently determines each result.                       |
| ORC-009     | Source inventory, copy pairs, file bytes and output directories map directly to the API.                       |
| ORC-010     | Private temporary directories are removed; error observations retain stable context.                           |
| ORC-011     | The model parses components independently of the regex and the real-host receiving check compares bytes.       |
| ORC-012     | This record identifies reviewed source blobs, RED/GREEN, reach, challenges and limits.                         |
| ORC-013     | Edited anchors/separators and larger payloads distinguish plausible nearby wrong rules.                        |
| ORC-014     | Real installed compiler bytes, CommonJS analysis and tarball installs provide receiving witnesses.             |
| ORC-015     | All seven named states have constructions; each has five forced entries per campaign.                          |
| ORC-016     | Only oracleProperty registers oracle tests; package integration checks stay separate.                          |

## Receiving mutation outcomes and build deadline

CodeRabbit review `6486834929` identified that the installed-package helper
accepted nonempty mutation output without requiring a registered kill. The
stronger check first failed on the unchanged CommonJS example: it produced
one surviving boundary mutant and no kills. The CLI reported that result;
the max-valued example supplied no distinguishing observed value at equality.

The temporary input program now returns a strict-comparison flag. Its model
uses the sign of the input difference. Equal arguments and a larger first
argument are both forced from varied bases, with the existing generated runs,
fixed seed and random campaign retained. Block bodies expose a return mutation
in both module formats. These temporary programs and their arithmetic laws
are CLI input data; the package's approved laws and owning compiler oracle
are unchanged.

The receiving check requires nonempty results and exactly the `killed` outcome
set. All four actual receiving runs now reject both the comparison boundary
and the return mutation. No survivor allowance was added. In a seed-1 sample
of 10,000 inputs from the actual tuple arbitrary, 1477 equal-argument inputs
distinguish the strict boundary. Required constructions guarantee that state
independently of random frequency. The materialized generated oracle also
passes TypeScript checking against the built framework's types.

The private Vite subprocess now receives `timeout: 60000`, matching its existing
hook backstop, and reports `build.error` for timeout diagnostics. A controlled
child-delay probe observed no process timeout before the change. With the
configured 60000 ms deadline scaled to 30 ms for the probe, Node reports
`ETIMEDOUT` and the build-status assertion fails. The control uses no
minute-long wait. Normal package checks pass with the real build.

Final receiving verification at `d5a1e79f` passes all five package tests on
Windows 11 ARM64 under Vitest 4.1.12 (58.05 s) and Vitest 5.1.2 (35.06 s).
Both runs enforce the strict killed-only outcome assertion for every analysis
fixture. Independent filesystem watchers and before/after content/timestamp
fingerprints record zero workspace-output changes. The same repaired package
tests pass on macOS (17.17 s). The owning compiler oracle, its histories, and
its complete 32-mutant evidence remain unchanged.

## Behavioral attribution in receiving results

CodeRabbit review `6487407871`, on `4a51ea24`, identified that a `killed`
outcome alone does not establish which law rejected the mutant. The classifier
retains a transitional path for ordinary assertion failures, which can report
`laws: []`. That classifier contract is unchanged. Each installed-package
result must now also include the temporary fixture's `larger` law.

A real `outcomeOf` probe with a reproducible route, no verdicts, and the message
`expected tooling input to load` returns `killed` with an empty law list. An
interception control then removed the laws from the actual four fixture reports:
all five package tests still passed before the repair. After strengthening
the assertion, the same control fails at the receiving-result comparison.
Normal reports for all four receiving modes contain `laws: ['larger']`.
This strengthens the installed-package witness without changing the fixture
histories, classifier semantics, or any compiler-packaging law.

The classifier path can be probed from the repository root:

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { outcomeOf } from './packages/oracles/oracle-gaps/classify.mjs'
const key = 'fixture > fixed'
const result = outcomeOf([{
  file: 'fixture.test.ts',
  tests: [{ key, fullName: 'fixed', state: 'failed', message: 'expected tooling input to load' }],
  rows: [[key, { route: 'fixed seed', verdicts: [] }]],
  setupErrors: [], unhandled: [],
}], new Set(), true)
assert.equal(result.outcome, 'killed')
assert.deepEqual(result.laws, [])
console.log(result)
JS
```
