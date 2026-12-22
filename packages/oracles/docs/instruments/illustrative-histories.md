# Generating illustrative histories

“Why does leaving a request unfinished fix this?” In a TanStack DB
investigation, the test could stall the oldest open request. Finishing
one request first changed which one stalled. The failure disappeared
because the test never reached the check. A three-command comparison
showed what a successful run through that check looked like.

A history is a starting state and the actions that follow. To explain a
difference, search for a small change between histories as well as a
short history. Preserve the part the developer recognizes.

Pick the experiment that could change the reader's mind or yours. Stop as
soon as a small example answers the question. These are options for an
investigation, not steps every oracle needs.

| What the developer wants to know              | What to search for                                                                                    |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Why did this familiar sequence break?         | [A short failure and a short path from ordinary use](#start-from-a-pass)                              |
| Can that generator ever find our example?     | [A parent that can produce it](#check-what-the-search-can-reach)                                      |
| Was it really that one action?                | [Four histories that reverse or qualify its effect](#find-interactions-without-guessing-the-commands) |
| Are these reports the same problem?           | [Edits that separate groups of histories](#let-the-responses-form-the-groups)                         |
| Would their proposed shortcut work?           | [A legal input where predictions disagree](#search-where-explanations-disagree)                       |
| They look the same now. Does it matter later? | [One next action or sequence that tells them apart](#give-both-histories-the-same-future)             |
| The repairs all pass. What changed?           | [A smaller difference on a previously passing run](#shrink-the-difference-between-repairs)            |

## Decide what the example must preserve

Keep the incident intact. Record the revision, checker, initial settings,
ordered actions with payloads, schedule or seed, and observations at named
checkpoints. Replay from clean state. If the outcome varies, pin the schedule
where possible or report repetitions and variability. Do not cache a noisy
verdict as a fact.

Write down a comparison you can rerun. “Still fails” can quietly switch
assertions. “Still fails **this** check after the larger range applies” is
better. For a pair, require both runs to reach the comparison, on matching
objects, and keep the direction of the difference. Record an earlier exit,
an invalid edit, an exception or an unobserved value separately.

Shrink the common setup in **both** runs at once. Then shrink the edit
between them. Try deleting blocks, then individual actions, simplifying
values toward a boundary, and removing incidental settings. Recheck the
comparison after every accepted change. Keep an edit map back to the
original. A greedy pass can establish that no single deletion works.
It cannot rule out a shorter example across a stretch of passes.

## Start from a pass

When CI has already reduced the failure beyond recognition, look for a
passing parent in a user journey or a generated corpus. When you have only
passes, look for actions that might be hiding a failure. Use the same
search either way.

Number the commands. For a short parent, each subset of positions selects
a history in original order. There are `2^n − 1` nonempty choices. When
that fits the budget, run them all. Cache identical concrete inputs with
their settings, keeping **every** selection that produced one. Two identical
commands at different positions can have different neighbors.

For longer parents, sample retained lengths across the whole range. Try
contiguous cuts and scattered deletions. Keep some unrelated starts.
Expand from both sides of a verdict change. If you need the nearest
failure by deletion count, finish each depth in order. If you stop early,
say “closest found”. Never prune descendants just because a deletion passed.

### One passing DB history

A top-of-list query needs the first few rows in order. It can finish
fetching them and keep an interest in subsequent updates. When a larger
range covers an earlier one, the
[DB check for ordinary prefixes](https://github.com/TanStack/db/blob/b5ced7604f2cf5ca88532f65f5f41cf09815dd2f/packages/db/tests/query/ordered-source-loader-state-oracle.test.ts#L4665-L4726)
asks whether the loader released the smaller completed range. The check
has conditions, including which reset the requests belong to. A separate
request for rows tied at the boundary has different coverage.

Here is a passing parent from a search around
[DB's ordered loader](https://github.com/TanStack/db/issues/2296#issuecomment-7752813346).
The positions below are one-based. The commands are inputs to the test
driver, not public DB calls. For example, `move(0)` asks the loader for
more with the same limit. Removing it changes the work.

| Position | Command                 | Position | Command                    |
| -------- | ----------------------- | -------- | -------------------------- |
| 1        | `truncate`              | 7        | `truncate`                 |
| 2        | `settle(ok, pick 7)`    | 8        | `replaySucceeds`           |
| 3        | `move(0)`               | 9        | `settle(error, pick 2)`    |
| 4        | `hang`                  | 10       | `invalidateThenFailOldest` |
| 5        | `move(+1)`              | 11       | `settle(ok, pick 0)`       |
| 6        | `settle(error, pick 1)` | 12       | `optimisticDeparture`      |

All 793 distinct inputs obtained by deleting one through four commands
passed. Five deletions exposed two failures. Across all 4,095 nonempty
selections, 10 of 4,063 distinct inputs failed the same check.

| Keep these positions  | What this answers                                                                                                      |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 1, 3, 8, 12           | Shortest failure in this family. The loader still holds the four-row range despite a later eight-row range.            |
| 1, 2, 3, 8, 9, 11, 12 | One of the two failures nearest the passing parent. Restore 4 and the run passes.                                      |
| 1, 8, 12              | A control for the shortest failure. Removing just `move(0)` still exercises the check. The four-row range is released. |

Keep both kinds of control. The restored command tells you how the incident
can disappear. The three-command pass lets you compare behavior **inside**
the check. Those can be very different explanations.

<details>
<summary>Replay all selections in the pinned DB fixture</summary>

In a disposable checkout of the linked DB revision, append this probe to
a temporary sibling copy of the test file, keeping its imports and setup.
Run just “compare deletion choices” in that copy with the DB test
environment. This is a diagnostic, separate from the unmodified oracle.
The callback records entry to the check. The comparison adapter reports
the original judgment and rethrows violations. Propagate any unexpected
error. The numeric mask here is for this short, fixed parent.

```ts
import { it as probe } from 'vitest'

probe(
  'compare deletion choices',
  async () => {
    const parent: AuthorityCase = {
      offset: 1,
      limit: 1,
      snapshotRows: 3,
      settledFirst: true,
      releaseReenters: true,
      needsMore: true,
      joined: true,
      requiresFullSource: false,
      releaseFault: false,
      releaseInvalidates: false,
      syncRepair: false,
      releaseDisposes: false,
      releaseTruncates: false,
      retryTimer: false,
      indexed: false,
      history: [
        { type: 'truncate' },
        { type: 'settle', ok: true, pick: 7 },
        { type: 'move', delta: 0 },
        { type: 'hang' },
        { type: 'move', delta: 1 },
        { type: 'settle', ok: false, pick: 1 },
        { type: 'truncate' },
        { type: 'replaySucceeds' },
        { type: 'settle', ok: false, pick: 2 },
        { type: 'invalidateThenFailOldest' },
        { type: 'settle', ok: true, pick: 0 },
        { type: 'optimisticDeparture' },
      ],
    }
    const cache = new Map<string, { result: string; reached: boolean }>()
    const rows = []
    for (let mask = 1; mask < 2 ** parent.history.length; mask++) {
      const history = parent.history.filter((_, i) => mask & (1 << i))
      const input = { ...parent, history }
      const key = JSON.stringify(input)
      if (!cache.has(key)) {
        const row = { result: 'pass', reached: false }
        try {
          await observeComparison(
            input,
            (checkpoint, value) => {
              if (checkpoint === 'after ordinary prefix applies') {
                const { verdict } = value as { verdict: { law?: string } }
                if (
                  verdict.law ===
                  'settled smaller prefix retirement at after ordinary prefix applies'
                ) {
                  row.result = 'fail'
                }
              }
            },
            () =>
              checkAuthorityCase(input, (state) => {
                if (state === 'ordinary-prefix-dominance') row.reached = true
              }),
          )
        } catch (error) {
          if (row.result !== 'fail') throw error
        }
        cache.set(key, row)
      }
      rows.push({ mask, ...cache.get(key)! })
    }
    console.log(
      cache.size,
      rows.filter((r) => r.result === 'fail'),
    )
    console.log(
      rows.filter((r) => [2177, 2181, 2437, 2439, 2445, 2447].includes(r.mask)),
    )
  },
  120_000,
)
```

Expect 4,063 cache entries. Masks 2177 and 2181 both reach the check.
The next four masks are the smaller reversal below. For the affected
request, log the request selected inside each command and the index,
limit and release flag of each member in the covered-range loop.

</details>

## Check what the search can reach

Before increasing the replay budget, test the proposed transformation
against the example you want. For deletion alone, walk each parent's
commands once, advancing through the target whenever the next command
and payload match. Record the positions. Check the settings separately.
If the target requires a particular schedule, object or legal transition,
check those constraints too. Matching the text only buys you a replay.

We checked 137,830 passing DB parents, requiring at least one deletion.
The four commands from
[seed `1093370315`](https://github.com/TanStack/db/issues/2296#issuecomment-7752813346)
(`truncate`, `move(-1)`, `replaySucceeds`, `headInsert(unexpressible=false)`)
occurred in order in 788 parents. None had the required settings. The six
commands from seed `286112682` occurred in order in zero parents. Changing
settings could help the first search. The second needs new command material
or a different order. Neither exact input was available by deletion alone.

Both **assertions** nevertheless recurred. In one search, 450,000 ordered
deletions found five violations. Another 450,000 proposals with the same
retained commands rearranged found five. Generating 100,000 new parents
found two. These counts include other checks. Both matched arms shortened
histories. To learn whether shortening helps, also give fresh generation
the same budget and count independent discoveries by parent.

## Find interactions without guessing the commands

If you already ran a small deletion search, you can find the interesting
pairs without one more execution. For each selection `S`, try every pair
of absent positions `i, j`. Restore each at its original position. Look
up all four results. This Python example finds reversals in a table keyed
by integer masks, with the low bit representing the first command.

```python
from itertools import combinations

def reversals(outcome, n):
    for s in outcome:
        absent = [1 << i for i in range(n) if not (s & (1 << i))]
        for a, b in combinations(absent, 2):
            keys = (s, s | a, s | b, s | a | b)
            x, y, z, w = (outcome.get(k) for k in keys)
            if {x, y, z, w} == {"pass", "fail"} and x == w and y == z:
                yield keys
```

Use `fail` for the chosen violation only. Leave other failures and
unavailable results out. Also look for three passes and a failing joint
edit, or two fixes that undo one another. For edits such as changing an
ID and inserting a reference to it, try both orders. Check that both
edits still apply. With a larger search, sample bases and edit pairs,
including edits that had no effect alone. Shrink the shared setup across
all four cells together.

For the DB parent, the only two reversal squares both toggle positions 2
and 4. Keep 1, 3, 8, 9 and 12 fixed. Optionally keep 11 in all four cells
to get the other square. Here is the smaller one with the observed targets.

| Early successful settlement (2) | Omit `hang`                     | Include `hang` (4)                            |
| ------------------------------- | ------------------------------- | --------------------------------------------- |
| Omit                            | Pass. No smaller range checked. | Fail. Hung request 1.                         |
| Include                         | Fail. Settled request 1.        | Pass. Settled request 1, then hung request 2. |

Why does a hang seem to fix the problem? The
[driver chooses an open request](https://github.com/TanStack/db/blob/b5ced7604f2cf5ca88532f65f5f41cf09815dd2f/packages/db/tests/query/ordered-source-loader-state-oracle.test.ts#L5817-L5825).
Settling one changes which request hangs. Logging the selected request
and each visit to the loop over covered ranges shows that **neither
passing cell checks a covered range**. The square explains how to expose
or avoid the assertion. Use the three-command control above to study a
successful release.

Try removing position 9 everywhere. Now the upper left fails too. The
smallest failure was hiding a condition of the reversal.

## Let the responses form the groups

When reports look alike, put histories down the rows and repeatable
interventions across the columns. A column might flip a setting, move
one action across a checkpoint, apply one candidate patch or run a
different revision. Include the unchanged result. Use the same observation
for each comparison. If the checker also changed, say so.

1. Hide issue descriptions and suspected causes for the first grouping.
   Record the before and after result, first changed checkpoint and effective
   target. Keep a separate availability mask. “Couldn't run” cannot
   establish a behavioral difference.
2. Group identical response vectors on comparable columns. Keep counts,
   parent IDs, a short example and a boundary case per group. Include
   passing controls. Repeat without them to see which distinctions vanish.
   Equal responses mean only that these experiments cannot separate the rows.
3. Find a small set of columns that distinguishes every pair of distinct
   complete rows. Try subsets in increasing size on small tables. Otherwise
   repeatedly take the column separating the most unresolved pairs.
   Label a greedy result as such. A small separating set is enough to show
   the groups but may conceal interactions.
4. Try to split a group. Pick two members with different ancestry. Predict
   their response to a new edit, run it and keep the smallest exception.
   Only now read the names, source and history to explain the pattern.
   A partition in the data does not count the underlying bugs.

### Two incidents, one switch with opposite effects

Hold the commands of the two DB seeds fixed. Start by flipping each
setting from each failing input. Record **which value** clears the
failure. A column marked “flipping `needsMore` helps” would merge two
opposite effects.

Here is a measured slice with identical settings across the two histories.
Use the six-command seed's settings, change `snapshotRows` to 3 and
vary only `needsMore`. The six-command seed starts with offset 0, limit 1,
one snapshot row and only `settledFirst`, `releaseReenters` and `joined`
enabled. Its actions are listed [below](#a-difference-that-survives-losing-the-bug).

| Commands                    | No more rows needed | More rows needed |
| --------------------------- | ------------------- | ---------------- |
| `1093370315`, four commands | Pass                | Fail             |
| `286112682`, six commands   | Fail                | Pass             |

Now repeat the single flips from each newly found failure. Try pairs
around the boundary, including settings that looked irrelevant. With
`needsMore` false, the six-command history gives this slice.

| Rows in snapshot | Offset 0 | Offset 1 |
| ---------------- | -------- | -------- |
| 1                | Fail     | Pass     |
| 3                | Fail     | Fail     |

At offset 0, changing the snapshot size did nothing. At offset 1 it
brought the failure back. Across all 24,576 legal settings for these
commands in this grid, 48 failed. The four-command history failed at 256.
The grid used 15 binary choices and excluded simultaneous `syncRepair`
and `releaseInvalidates`. These counts describe the chosen input space. They say nothing
about how often users enter them.

For a small binary grid, extract the settings all failures share. Among
inputs matching those conditions, look for a passing exception. Which
remaining flips cross the boundary? Tabulate combinations of those
fields and check the proposed rule against every available row. When
sampling, freeze the rule first. Test inside the predicted failure region,
one step outside each boundary and far from both. Count misses, false
alarms and abstentions separately. A uniform sample may be almost all
passes.

Here the six-command failures shared nine settings. Those alone admitted 64
cases. The passing corner above explains the remaining 16. In the other
grid, enabling synchronous repair could make a flip of `releaseInvalidates`
illegal. Treating the missing response as “no effect” would invent a group.

## Search where explanations disagree

Turn the developer's idea and a plausible rival into predictions **before**
replay. Include a cheap rival such as “only the last action matters”.
Generate legal changes to values, ordering, timing and initial conditions.
Rank examples where the predictions differ. Among ties favor fewer edits
to the developer's example. Keep a share for unfamiliar inputs, low support
and cases where neither rule predicts anything. Record an abstention
separately.

For “just take the next row from the index”, give two rows different
scores, then tie the scores while leaving index order fixed. Have the
second row win on the secondary key. That one edit distinguishes the
shortcut from the requested ordering. Now give the index the secondary
key too. The [worked illustration](visual-explanation.md#why-did-it-do-that-much-work)
shows why the first example cannot justify a full scan.

To challenge a learned rule, freeze a batch, run it, write down the
smallest refutation, update the rule and predict a fresh batch. Compare
with random selection from the same legal pool at equal cost. Count calls,
invalid proposals, shared ancestors, new failure sites and time to the
first independent example. In a DB search over four snapshots,
guided selection found 92 instances of a new verdict pattern and random
selection found 22. All 114 descended from one discovery, including the
original. The second round shared a proposal pool informed by the first.
Neither arm found a violation on the newest snapshot in 24,000 proposals
combined. Two of four separately selected CI incidents failed there.
A model trained on a column of passes had no examples of what to look for.

## Give both histories the same future

When two runs agree so far, identify the observation they agree on.
Try a common next action that reads the state they may have left behind.
Close the last subscriber, invalidate, reconnect, advance the clock or
issue a second write. Start with one action. Extend if the state is only
consumed after another event. Require both paths to reach it. Compare
the prefixes without the continuation too.

For example, in a [DB window investigation](https://github.com/TanStack/db/issues/2587),
a list showed one row. Making a different row ineligible cost zero
source iterator visits under two experimental fixes. What action would
need a row the list has never shown? **Delete the winner.** One fix then
visited 201 rows, the other used the index and recorded zero such visits.
Widen the list instead and a different distinction appears. Both fixes
returned a promise with the old list still visible at return, where the
original had the new rows immediately. The settled lists agreed.
Counting only the first operation or checking only the final list would
miss the tradeoff. Zero iterator visits still permits index work.

In an [earlier DB snapshot](https://github.com/TanStack/db/tree/f92b7828d2c994bcf8ade79df3feef7862e322a9),
two single-command histories passed. One requested a successful settlement
with pick 0, the other a failed settlement with pick 3. Append `truncate`,
`replaySucceeds`, `failOldestThrowingRecovery` and `joinedIdle` to both.
The first now failed on step five. A load was still in flight and
`loadMore` returned nothing the caller could wait on. The second passed.
All 14 nonempty proper subsequences of that continuation lost the split
for those fixed starts. To repeat it, use offset 0, limit 1 and one snapshot row. Enable
only `joined`, `releaseReenters`, `releaseTruncates`, `needsMore`,
`settledFirst` and `syncRepair` among the flags in the probe.
Three other snapshots passed both extended inputs. Each snapshot
included its own checker.

Minimize the shared suffix separately from the differences in the starts.
Equality of two verdicts does not establish identical public observations.
If you want to claim a hidden distinction, first compare the actual
visible traces. If you want to attribute it to success alone, hold the
selected request fixed too.

## Shrink the difference between repairs

When both repairs pass and you cannot find a difference, change the
observation before generating more inputs. [Comparing behavioral
designs](comparing-designs.md) shows how a second reader exposed a missing
delete that the first reader could never see in a finite model.

Before anyone sees the evaluation cases, separate the evidence for making
a repair from the evidence for judging it. Hold out whole command sequences
or incident families. Put familiar commands under new settings in a
separate bucket. Keep previously passing inputs. Freeze the candidates
before scoring. A case you study to revise the repair becomes development
evidence for the next round.

Replay baseline and every candidate on the same inputs. First count fixes,
remaining violations by check, new violations, exceptions and lost reach.
Then compare the traces **within the passes**. Align logical actions and
object roles, since allocation numbers can change. Compare at return,
settlement, subsequent use and cleanup. Group by the first divergence and
whether the difference persists. Keep a representative, the closest
unaffected case and a case that challenges the explanation.

### A difference that survives losing the bug

Three experimental repairs for [a joined query](https://github.com/TanStack/db/issues/2296#issuecomment-7758540123)
all passed the same 246 withheld cases that failed the original check. Two
repairs let finished work retire as replay completed. The third kept a
later pass over the joined query to finish cleanup. In 42 cases that
choice changed **when an older request for tied rows was released**.
All 42 shared the same six commands. The release flags eventually agreed.

Does the timing difference also occur when the original code passes?
Change the search criterion. Require the original **and** all repairs to
pass, the same completed tie request from before the reset to be present,
and that request to be released by the original and the third repair
but held by the other two when the driver checks which result is
authoritative. Search across passing inputs even if
the original incident fails this new criterion.

Take `sourceDelete(react=false)`, `truncate`, `move(-1)`, `settleNewest`
twice and `optimisticDeparture`. Use `limit = 1`, `offset = 0`,
`snapshotRows = 1` and only `settledFirst`, `releaseReenters` and `joined`
true among the flags listed above. Cross all nonempty subsequences with
the original settings and each single flip from the 15-field grid. The repeated action
leaves 47 distinct sequences, giving 752 inputs over 16 settings.
Of these, 52 preserved the new comparison. The shortest needed only
**the first three commands**. Here is the contrast at the original settings.

| History and observation                         | Original | Two repairs finishing at replay | Repair keeping the later pass |
| ----------------------------------------------- | -------- | ------------------------------- | ----------------------------- |
| Delete from source, reset, then check authority | Released | Released                        | Released                      |
| Also call `move(-1)` before checking authority  | Released | Still held                      | Released                      |
| Second run after the next replacement settles   | Released | Released                        | Released                      |

Here `move(-1)` requests a smaller limit, already at its minimum of one.
The call can still make the loader do work. The old fetch had finished. Releasing the request ends the query's
interest in that range. Nothing here establishes an extra download or a
visible delay. To judge the risk, try an adapter operation that consults
the retained interest **during that interval**. Measure actual work, then
repeat and allow cleanup. A temporary difference may be harmless. The
original release timing is evidence about compatibility, not authority
to require it.

## Return the example to the conversation

Show the ordinary action, the one change and the consequence first. Keep
the original incident, exact replay inputs, comparison, controls, selection
budget and unresolved alternatives available behind it. Say when a
control missed the check or when the nearest one still differs in several
ways. The counts describe the searched family.

If the maintainer says “but we already had those rows”, keep the example
and change when the rows arrive. If they ask “which request?”, show the
[object over time](visual-explanation.md). If the comparison answers their
question, stop. If a choice remains about what callers
should be able to rely on, bring the example back to the
[law conversation](law-conversation.md).
