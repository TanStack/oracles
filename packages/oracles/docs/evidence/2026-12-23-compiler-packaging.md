# Private compiler packaging oracle

Authority: Kyle Mathews (GitHub KyleAMathews), 2026-12-23, approved compiler
inventory preservation, exact replacement on rebuild, command isolation, and
a five-second normal oracle budget. ESM-only public builds were approved in
the preceding change. The ESM export map remains covered by the build/pack
integration test.

Base commit: `04bc120ddfa6d3ea66b759313d29ad0dda9e6d64`.
This evidence identifies the reviewed working-tree sources by Git blob ID:

| File                                             | Blob                                       |
| ------------------------------------------------ | ------------------------------------------ |
| `compiler-package.ts`                            | `0532cfdc0356c9e144c7489b9fadbf29dd71c119` |
| `tests/compiler-package-oracle.property.test.ts` | `0d191c2fbe6d86eaf89d6e2c3ab05658fdd64b23` |
| `tests/compiler-package-mutants/semantic.json`   | `46d8b34fffa3f1c1d1595796aae9a601940adbe8` |
| `vite.config.ts`                                 | `1106174425a26a42d58691ced1fbdbb61d3fa241` |

## Laws and representation

`build.compiler-files` judges the selected source/destination pairs, ignoring
copy order. Its model uses literal prefix/suffix boundaries, independently
of the production regular expression. `build.compiler-contents` judges the
required bytes after every copy. `build.compiler-replacement` judges the
complete output path set after every copy. Corrupt bytes distinguish the
contents law; retaining an old command distinguishes replacement.

The source inventory and its bytes determine the entire next package. The
model therefore computes a fresh file map for each installation and keeps
no prior-output state. A transition model would remember output that cannot
change the owed next result. Production's file-selection decisions live in
the pure `compilerPackageFiles`; the filesystem executor and the selector
are both owned. Vite contains only resolution, configuration and wiring.

No design-grammar trigger fired: there are fewer than six laws, each has a
distinguishing case, the model has one selection branch, no earlier model
was replaced, and no run left three gaps in one owned function.

## Before, after, and measured bug class

The first loading run exposed a generator setup error; it is not RED
evidence. After repairing the generator's inverse, the gap-check baseline
failed 3 of 39 tests on the mechanically extracted, unchanged selector.
The filename-boundary property failed on both fixed and random campaigns;
its calibration also failed because the clean history did not pass.
Production was then repaired by making the original regex's dot match line
terminators. The later 45-test baseline passes.

The broken rule was declaration selection by filename. An embedded line
terminator made the old selector omit a name with the required `lib.` prefix
and `.d.ts` suffix:

| Name                | Before   | After / owed |
| ------------------- | -------- | ------------ |
| `lib.d.ts`          | selected | selected     |
| `lib.a\nb.d.ts`     | omitted  | selected     |
| `lib.a\u2028b.d.ts` | omitted  | selected     |
| `lib.d.ts.map`      | omitted  | omitted      |

In a separate reproducible sample of 10,000 generated names at seed 20261223,
78 (0.78%) broke the rule before the repair and zero did afterward. This is
the share under the following generator, not the prevalence in TypeScript
releases. The actual compiler installation has 100 declarations, none with
these unusual names.

```ts
const body = fc
  .array(fc.integer({ min: 0, max: 0xffff }), { maxLength: 30 })
  .map(
    (units) => String.fromCharCode(...units),
    (name) => {
      if (typeof name !== 'string') throw new Error('not a filename')
      return name.split('').map((unit) => unit.charCodeAt(0))
    },
  )
const names = fc.sample(
  fc.oneof(
    body,
    body.map((name) => `lib.${name}.d.ts`),
  ),
  { seed: 20261223, numRuns: 10000 },
)
```

The sample calls the actual current selector and a temporary copy patched by
the checked-in `lost-line-terminator-declarations` authored mutant. The
independent answer is `name.startsWith('lib.') && name.endsWith('.d.ts')`.

## Histories and reach

Pure inventories have 0–16 unique names: arbitrary UTF-16 strings of up to
30 code units, or those strings wrapped as declaration names. Lone
surrogates and all four line terminators are included. A constructed
history combines ten filename boundaries with up to six generated names.
The pure driver does not interpret names as filesystem paths.

Filesystem histories have 1–3 installations, 0–6 library-directory files per
installation, and 0–8 bytes per file, including zero and 255. Names have
portable lowercase letters, digits, dots, underscores and hyphens; the
declaration body has up to 24 characters. Every declaration filename in
the actual installed compiler fits that filename grammar. Initial output
may be absent, empty, or hold old manifests, commands and libraries.

Each required state is entered by its own construction five times in both
the fixed and random campaigns. The final run measured five entries for
each state in that state's own constructed unit:

| Property                                                   | Required states                                                                                                       |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `build.compiler-files`                                     | declaration filename boundaries                                                                                       |
| `build.compiler-contents` and `build.compiler-replacement` | removed library plus changed compiler; stale compiler commands; no standard libraries; first build with absent output |

The fixed seed is 20261223. Pure campaigns draw 100 histories and each
filesystem campaign draws 25, in addition to constructions. Removing the
initial-output axis loses the missing-output case; removing the rebuild
axis loses deletion and replacement; removing payload variation loses byte
preservation. The arbitrary rejects an empty installation sequence and a
byte value of 256; direct generator probes confirmed both controls.

## Mutation and integration evidence

Final run: `2a984bdcddca`, 2026-12-23. Both unmutated owner-file executions
passed all 45 tests, in 3.6 s and 3.5 s, with no nondeterministic tests.
Every registered campaign unit has an enforced 5,000 ms timeout. These
measurements concern the normal oracle file, not the total mutation sweep.

The full selected-source check generated 49 mutants: 18 operator mutants
and eight authored mutants in owned code, all rejected by registered laws;
23 config-wiring mutants were reported as uncovered warnings. There were
zero gaps, zero production crashes, and no blocked tests.

| Authored mistake                               | Rejecting law        |
| ---------------------------------------------- | -------------------- |
| original line-terminator defect                | compiler files       |
| include declaration maps                       | compiler files       |
| include compiler commands                      | compiler files       |
| omit compiler's `.cjs` rename                  | compiler files       |
| omit license                                   | compiler files       |
| omit third-party notice                        | compiler files       |
| preserve paths but copy the wrong source bytes | compiler contents    |
| keep stale output                              | compiler replacement |

All authored outcomes were assertion failures at the intended comparison,
not setup failures, timeouts, unreached paths or crashes. These candidates
are self-generated by the oracle's author. Each law also has a bound
corrupted-trace calibration: wrong selected files, corrupt compiler bytes,
or an extra executable. All three calibrations pass by rejecting their
wrong answer. The initial two crashed mutants exposed accessor properties
on native filesystem errors; normalizing caught errors to plain data made
those errors observable to the check. No production check was weakened.

Rerun from the repository root:

```sh
export pnpm_config_verify_deps_before_run=false
export npm_config_verify_deps_before_run=false
pnpm --filter @tanstack/oracles build
node packages/oracles/oracle-gaps/index.mjs start \
  --package packages/oracles \
  --source compiler-package.ts,vite.config.ts --contexts 1 \
  --mutants packages/oracles/tests/compiler-package-mutants
# Use watch with the pid and log printed by start.
```

The actual Vite build and dry-run tarball check passed, including all public
ESM modules, both export targets and types, the real compiler's 100 library
declarations, absence of CommonJS build output, and the browser-safe route
graph. Four targeted package tests passed. ESLint, package typechecking,
formatting, and strict publint passed.

## Limits and checklist

The 23 uncovered config sites are the plugin adapter, source/destination
resolution, test configuration and lazy build configuration. They remain
explicit warnings and are covered by the existing build/pack integration
test where applicable, as scoped in the approved design. The oracle does
not claim ownership of that wiring, public ESM exports or route runtime
semantics. No owns list was narrowed.

Readable regular input files and writable independent directories are
premises. Permission failures, symlinks, concurrent builds and failed-build
recovery have no adopted behavior here. Generated files contain arbitrary
bytes; executing the compiler API is outside the oracle's claim. The real
build supplies the receiving witness for actual compiler packaging.

| Checklist requirement | Evidence or applicability                                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| ORC-001               | Approved authority and limits are in every property and the opening law block.                                              |
| ORC-002               | Literal filename model and source-byte maps do not call production classification.                                          |
| ORC-003               | Opening contract and prose distinguish model, histories, driver and comparisons.                                            |
| ORC-004               | Bounds, reconstruction, axis contributions and two exclusion controls are recorded above.                                   |
| ORC-005               | Real selector and filesystem executor run; each completed output or normalized error is observed.                           |
| ORC-006               | Three calibrations and eight semantic mutants fail the intended laws; all owned operator mutants are rejected.              |
| ORC-007               | Fixed and random campaigns use the same histories, driver and 5 s unit limit; the framework supplies replay.                |
| ORC-008               | No stateful model is introduced; each current source determines a fresh result.                                             |
| ORC-009               | File inventories, copy pairs and output maps map directly to the packaging API; no competing vocabulary.                    |
| ORC-010               | Every private temporary directory is removed; production errors become plain observations before comparison.                |
| ORC-011               | No independently raised shared-semantic-fault hypothesis; prefix/suffix versus regex still supplies different formulations. |
| ORC-012               | This record pins reviewed source blobs and records the applicable requirements.                                             |
| ORC-013               | Bare declaration, embedded terminators, wrong prefix and source-map suffix distinguish boundary mistakes.                   |
| ORC-014               | Filesystem histories use real host copies; actual compiler packaging is also witnessed by the build/pack test.              |
| ORC-015               | Five named states are forced; each own constructed campaign records five entries.                                           |
| ORC-016               | Only oracleProperty registers tests in the oracle file; the ordinary integration tests remain separate.                     |
