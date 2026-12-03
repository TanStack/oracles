# @tanstack/bug-search (private)

A benchmark for oracles: which of a library's known bugs does an
`@tanstack/oracles` oracle catch? Each bench repo is a library at a cutoff
commit, with a private answer key of bugs that were fixed after the cutoff.

This package is not published. The answer keys are not in this repository.

## Commands

Run from this directory with `node src/bin.ts <command>` (Node 22.18 or later
runs the TypeScript directly), or `pnpm bug-search <command>`.

| Command                              | What it does                                                                                               |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `snapshot NAME... [--force]`         | Clones the manifest URL, archives the cutoff into `snap/`, runs the setup commands, seals it.              |
| `verify NAME...`                     | Checks a key: each repro exits 1 on the snapshot, and for some listed fix, 1 on `<fix>^` and 0 on `<fix>`. |
| `prefix NAME --oracle DIR [options]` | Which of NAME's known bugs the oracle files under DIR catch (below).                                       |
| `help`, `-h`, `--help`               | The usage.                                                                                                 |

Every command takes `--bench DIR` (the manifests; default `bench/`),
`--cache DIR` and `--keys DIR`. Each command accepts only its own options;
any other option, a missing argument or a bad value names the problem and
exits 1 before anything runs. An unknown command, or none, exits 2.

`snapshot` prints `<name>: created`, or `<name>: up-to-date` when the snapshot
already matches its manifest. A snapshot made from another url, cutoff or
setup, or one whose setup never finished, is refused until `--force` rebuilds
it; a refused run changes nothing, the clone and its live fixes included.
Two `snapshot` runs of one repo may run at once: the second waits for the
first (it says so), then finds the snapshot up to date or rebuilds it, so
neither sees a half-built snapshot.

`verify` prints one line per bug, `OK` or `FAIL` with the reason, and exits 1
when any bug fails. With several repos, each repo's lines start with
`# <name>`.

`prefix` options:

| Option                             | Meaning                                                                                                                                                                                                                       |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--oracle DIR`                     | The oracle files: every `*.oracle.property.test.{ts,js,mjs,…}` under DIR, outside `node_modules`. Every other file of DIR (outside `node_modules` and `.git`), such as a model an oracle file imports, is staged beside them. |
| `--seed N`                         | The exploration's campaign seed, any safe integer (1).                                                                                                                                                                        |
| `--judge claude\|cache-only\|none` | Who confirms a flip (claude: a low-cost, fast model, `--model haiku`; Haiku, Luna or similar). `cache-only` answers only from earlier verdicts; `none` counts every stable flip.                                              |
| `--placebo`                        | Also apply the rules to each (fix^^, fix^) pair, a pair without the fix.                                                                                                                                                      |
| `--quiet`                          | Counts and bug ids only, no key text; refused for a repo outside `train`, before anything runs.                                                                                                                               |
| `--timeout-s S`                    | Seconds one oracle test may run (60).                                                                                                                                                                                         |

Environment: `BUG_SEARCH_CACHE` and `BUG_SEARCH_KEYS` (used when the flag is
not given), `BUG_SEARCH_REPRO_PROCS` (a cap on repro processes; no cap when
unset) and `AR_JUDGE_PARALLEL` (judge batches at once, 6).

## Repos

The repos come from `bench/<name>/manifest.json`. Any field not listed here
is an error.

| Field                  | Meaning                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------ |
| `name`                 | The directory name.                                                                                    |
| `url`                  | The git URL that `snapshot` clones.                                                                    |
| `cutoff`               | The full sha of the snapshot.                                                                          |
| `split`                | `train` or `test`.                                                                                     |
| `kind`, `area`, `hint` | What the library is, what to search, how to load it.                                                   |
| `tsx`                  | Run repros with the snapshot's tsx loader.                                                             |
| `setup`                | Shell commands run inside `snap/` after the archive.                                                   |
| `weak`, `contaminated` | Optional: bug ids to report apart.                                                                     |
| `treeSetup`            | Optional: shell commands run in each fix-commit tree's own folder (`$SNAP` and `$TREE` set).           |
| `live`                 | Optional: fixes for bugs still present upstream (`{"base", "fixes"}`; see docs/adding-a-benchmark.md). |
| `setupTimeoutSec`      | Optional: seconds one `setup` or `treeSetup` command may run (900).                                    |

`treeSetup` is for files the repo ignores in git but its code needs, which a
`git archive` tree lacks. z-schema's generated metaschemas are one: without
`mkdir -p src/schemas && cp -n "$SNAP"/node_modules/.zs-schemas/*.json src/schemas/`
repros crash on the fix trees.

## Answer keys

A repo's key is `<keys>/<name>/key/ANSWER-KEY.md`, with its repros at
`<keys>/<name>/key/repro/<ID>.mjs`. `<keys>` is `--keys`, else
`BUG_SEARCH_KEYS`, else `~/.local/share/bug-search/keys`.

A bug line starts with its id (a capital letter and ASCII digits) and a bar:
`B1 | behavior | example | <fix sha> | date`. Its fixes are the 7-to-40
character hex words after the first bar that start a commit of the clone:
HEAD's history and the live chain (`refs/bug-search/live`), and, when a key
line names none of them, origin's branches after one `git fetch origin` (no
fetch otherwise; a fetch that fails leaves the local history, with a warning
that carries git's error). A
line may end with `| weak` or `| contaminated`, bare or with a reason in
parentheses. An indented or bulleted line that looks like a bug line is
reported, not read. A repeated id is an error.

A bug is unusable, and is listed apart and left out of the total, when no
fix sha names a commit of the clone, or when its only fix is a root commit. `verify` also fails a bug whose repro file is missing, and builds no tree
for it.

## Runtime state

Everything the runner writes goes under the cache: `--cache`, else
`BUG_SEARCH_CACHE`, else `$XDG_CACHE_HOME/bug-search`, else
`~/.cache/bug-search`.

```
<cache>/repos/<name>/full             full clone (history for fix commits and HEAD)
<cache>/repos/<name>/snap             the cutoff, with setup run, sealed
<cache>/repos/<name>/snap.done.json   written only after setup succeeds and the seal holds: the setup inputs and the sealed digest
<cache>/locks/<name>.snapshot.lock    held (its pid) by the snapshot run of a repo; a lock whose holder is gone is taken over
<cache>/trees/<name>-<hash>/<sha>     link to the tree's folder <sha>.b-<pid>-<n> beside it: git archive of a
                                      commit, node_modules from the snapshot (the hash covers the snapshot's
                                      path, its seal and treeSetup)
<cache>/prefix/<name>/runs/<key>.json     one oracle run's record
<cache>/prefix/judge/<name>/          the judge's verdicts; each run's request files in runs/<id>/, removed when it ends
<cache>/prefix/staged/                each command's copies of the oracle files, removed when it ends
<cache>/prefix/scratch/               each batch's scratch folders, removed when it ends
<cache>/tmp/repro/                    each repro's TMPDIR
```

### Sealed snapshots and trees

A snapshot is sealed when its setup finishes. The seal (`src/seal.ts`) hashes
every file and symlink under `snap/` except `node_modules` directories (a file
or link named `node_modules` is hashed), removes the write bits (execute bits
stay) outside those directories, and only then records each file's sha256 in
`snap.done.json`; a seal that fails, its hashing included, leaves the snapshot
unfinished, with an error that names the seal. The seal and `snapshot --force`
leave `node_modules` directories as the setup left them: pnpm and bun
hard-link their files from a store that other projects share, so a mode
change there would be the store's. `verify` and `prefix` recompute the
digest first; on a mismatch they stop and name the changed, added and removed
files. A snapshot that is gone is refused too, even one that sealed no file.

A tree is built only from a finished snapshot. It is a `git archive` of the
commit with the snapshot's `node_modules` folders linked in (the root one, and
one in any folder the tree has as a folder of its own, such as
`packages/a/node_modules`; a `node_modules` that is a link to a folder counts),
read-only once built outside its `node_modules` folders, which are left as
built, as a snapshot's are. A link of the snapshot's `node_modules` into its own
source, such as a workspace package (`node_modules/a -> ../packages/a`),
points at the same path in the tree, so code that imports `a` by name runs
the tree's `packages/a`. That holds for direct imports: a third-party package
that itself imports `a` (through the pnpm store, or from a hoisted
`node_modules`) still loads the snapshot's copy, since Node resolves a
package's own dependencies from where its files live. A tree is built in a folder of its own, where its
`treeSetup` runs with `$TREE` naming it, and published by a link at `<sha>`.
A link whose folder is gone (deleted by hand) is replaced by the next build.
A build that fails because its snapshot was rebuilt meanwhile (a new url
replaces the clone) starts over on the new build.
A tree built while its snapshot is rebuilt (`snapshot --force` at the same
time) is not served: the tree is built again for the new build. A request
tries 3 times; if the snapshot is rebuilt during each try, it fails, naming
the rebuilds.

## prefix

For each usable bug, `prefix` explores the commit before each of its fixes
(fix^) with the oracle files: one campaign at `--seed`, with each oracle's
run budget multiplied by 50. Each failure it finds (a law, its shrunk
history, the expected and actual values) is replayed exactly, by its
property, unit, seed and path, on the snapshot and on the fix.

- **Stable flip**: a found failure whose replay fails on the snapshot and
  passes on the fix, with none of those runs unable to run.
- **Caught**: with a judge, the judge confirms one of the bug's stable flips
  (at most 5, one per law before any law gets a second), shown its law,
  history, expected and actual values, with the bug's key line as the only
  candidate. With `--judge none`, any stable flip counts.

The report has one line per bug (`CAUGHT` or `missed`, its flips, how many
the judge confirmed of those it was shown, failures not on the snapshot and
failures that still fail on the fix), then
`oracle catches N/M bugs (…)`, `caught <ids>`, the placebo line with
`--placebo`, and `unusable <id>: <reason>`. A request the judge did not
answer is counted as unanswered.

**Placebo.** With `--placebo` the same rules run on (fix^^, fix^), a pair
without the fix. A pair is skipped and counted when its fix^ is a fix the key
names (that pair holds a fix), or when fix^ is a root commit (no fix^^). A
bug that flips here flips without its fix: noise. A pair whose runs couldn't
run is counted apart (the placebo line's `N of which couldn't run`): it is
neither noise nor skipped.

**The run cache.** Each oracle run's record is kept under a key of the oracle
folder's files and their contents, the runner's settings, the tree as built
(its commit and its build's folder, so a changed `treeSetup` runs again), the
framework the runs load (vitest's and fast-check's versions, and
`@tanstack/oracles`' version and built files, so a rebuilt framework runs
again) and the run (the exploration seed, or the replayed failure). The same
command again runs nothing; a changed oracle file or file beside it, setting
or seed runs again. A run is not kept
when it was stopped by a time limit, when its vitest ended without its final
report, or when an error outside any test came with it (that error belongs to
the whole batch); a snapshot built again runs everything again. The judge
keeps its own verdicts, so the same flips are not asked twice. Two `prefix`
runs on one repo may run at once: each judge batch names a pair of its own,
and each run writes its requests in a folder of its own, so neither reads the
other's request or replaces its verdicts. A command runs the oracle files as
they were when it began (it copies them once), so a file edited while it runs
is run by the next command. A record that a crash left torn is no record: its
run runs again.

**The judge.** Its verdicts are kept per repo in `<cache>/prefix/judge/<name>/`,
as `judge-in-<id>.json` and `judge-out-<id>.json` pairs (the id is a random
UUID). The judge writes its answer to a file of its own, `judge-answer-<id>.json`,
and an answer becomes a verdict only when the run accepts it and writes the
pair: a call that fails after its judge wrote leaves no verdict. A request is not asked
again while what the judge sees is unchanged: the repro's path within the run,
its finding line, the first 1,500 code points of its text, and its candidate
key lines. A copied run folder still hits these verdicts. `--judge cache-only`
never calls a model: it answers only from them, and counts a request they lack
as unanswered. The judge is asked in batches, each request at most once per
attempt. A batch it does not answer in full is asked again, about its
unanswered requests only, and the answers it already gave are kept; a judge
call that fails, or answers with no object, gave no answer. A request that no
attempt answers is counted as unanswered.

**Replays.** A failure is replayed by its seed, path, property and unit, as
the framework's Replay line prints them, and by a test pattern of its names:
the failing test's suites and property, and the unit the Replay line names (a
fixed-seed unit's drawn base replays through the random unit). The names are
joined as the runner's vitest joins them, so the pattern selects that one test
whatever the names hold, unless two tests' names join the same. The runner
drops the `ORACLE_` variables of its own environment, so a job runs with its
own selection only. A failure whose Replay line lacks its seed, path or unit
is kept but not replayed: it gives no flip, its bug counts as couldn't run,
and the rest of the run is scored.

**Time limits.** One oracle test may run `--timeout-s`. Today that holds for
plain vitest tests only: an `oracleProperty` unit keeps its own limit (120 s
unless the property sets one) until the framework lets a runner cap it
(TanStack/oracles#317); the stall limit below still stops its batch. A batch of runs stops
only when no test has ended for `--timeout-s` plus 60 seconds, so a long batch
that keeps making progress runs to its end, and output alone (a stalled import
that keeps printing) keeps no batch alive; its own workers are then stopped.
A job whose oracle files all ended keeps its result even when its batch was
stopped (that result is not kept in the cache); a job that had not ended, or
whose files failed to load, is reported as unable to run.

## Laws

Each module's design is captured as laws, enforced by its oracle files in
`tests/oracle/`: the bench inputs (`bench-manifest`, `bench-key`), the
snapshot and its trees (`bench-snapshot`, `bench-seal`, `bench-trees`,
`bench-live`), processes and repros (`proc`, `repro`, `verify`), the judge
(`judge`), the prefix plan, runner and scorer (`prefix-plan`, `prefix-run`,
`prefix-runner`, `prefix-score`), and the commands end to end (`cli`,
`cli-cache`). Run them with `pnpm test`, which builds `@tanstack/oracles` first (the oracle files load it from its `dist/`).

The gap check judges whether the laws notice a change to the code they own,
with one config per area (`tests/oracle/vitest.*.gaps.config.ts`). From the
repository root, after `pnpm --filter @tanstack/oracles build`:

```
node packages/oracles/oracle-gaps/index.mjs --package packages/bug-search \
  --source src/cli.ts,src/prefix/command.ts \
  --config tests/oracle/vitest.cli.gaps.config.ts --pool forks
```

`--source` takes one comma-separated list. The CLI and prefix-runner oracles
change the working directory, so they need `--pool forks`.

## Setup time limits

Each `setup` and `treeSetup` command may run for the manifest's
`setupTimeoutSec`, else `BUG_SEARCH_SETUP_TIMEOUT_SEC`, else 900 seconds. On
a timeout the command's whole process group is killed, and the snapshot or
tree fails with a message that names the command and its limit. pnpm
sometimes finishes an install and never exits: a command that is a lone
`pnpm install` (or `pnpm i`, with its flags, and nothing after it; pnpm's
command is its first word after its own options, so `pnpm -C dir install`
is one and `pnpm run install` is not) and times
out after it wrote `node_modules/.modules.yaml` (new, or with another time
than before it ran) counts as a success, with a warning that pnpm did not
exit.
