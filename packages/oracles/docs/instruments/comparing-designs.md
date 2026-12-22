# Comparing behavioral designs

Two repairs fixed [a TanStack DB failure](https://github.com/TanStack/db/issues/2334).
We could have run the observer test on every history in our model and
still had no way to choose. We needed a second reader.

Use this when the choice matters and the examples leave it open. A design
can be a proposed promise, a different account of how something works, or
an executable change. Start with the developer's example. What would
someone see or be able to do under each reading? If a small probe settles
it, show that and stop. The longer experiment below is for choices that
survive the obvious test.

- [Which reader can tell?](#search-over-who-can-tell-and-when)
- [How do I generate that example with a model checker?](#how-to-derive-the-examples)
- [What if every proposed change fixes CI?](#when-the-competing-repairs-all-pass-ci)

## Find the decision hidden by a passing test

Before cleanup an inventory list showed Bread. After cleanup and restart
the source sent Bread again, unchanged. The list stayed empty. The CI
example used a live-query observer seeded with an empty result. It had
already switched to live data. Repeating the same row after a restart
should put it back in the list.

A subscription remembers the rows it told its reader about. It can skip
an unchanged row and send a delete for a row missing from the replacement.
That works as long as the reader starts from the list the subscription
remembers. Follow the same row through **both ends of the delivery**.

- The observer empties its snapshot at cleanup. A listener building a list
  from the observer's individual changes also empties its list.
- A direct subscriber gets no deletes at cleanup. A caller maintaining a
  map from those events still has Bread. It needs to hear about omissions
  when the replacement arrives.

These are two ordinary uses of the collection. Inventory is an illustration.
The experiment used two keyed maps and a snapshot read. We did not measure
a framework rendering either list.

| On cleanup                      | Delivery history for the observer | For the direct subscriber | Original CI replay |
| ------------------------------- | --------------------------------- | ------------------------- | ------------------ |
| Keep both, the failing revision | Keep                              | Keep                      | Missing Bread      |
| Clear both                      | Clear                             | Clear                     | Pass               |
| Match each reader               | Clear                             | Keep                      | Pass               |

Try to break the apparent tie **without adding a command**. Keep the same
start, cleanup and restart. Instead of sending Bread again, mark the
collection ready with no rows. Clearing both histories now means DB has
forgotten it owes someone a delete. The direct subscriber still has Bread.

That pair of examples may be all the developer needs. It tells them why
the simplest change has a cost, which caller pays it and when.

## Search over who can tell and when

Write down each prediction before replay. Include the current behavior.
Keep a plausible cheap alternative that passes the reported example. An
alternative may also be a change to what the test observes. If the
expected answer comes from the disputed model, find independent evidence
for it in the contract or a real consumer.

For each pair of candidates, look for a legal history where the **same
reader at the same instant** gets different answers. Try changing the
reader or instant while keeping the input fixed. Inspect the returned
value, a consumer applying events, what is still there on the next read,
or what a later operation can do. Trace a private difference until it
changes a public result or you run out of evidence. A missing callback,
a callback with no rows and an observation that was never reached can
mean three different things.

Here is what the search found. Each number counts **shortest histories**
for that cell. A dash means no reachable difference in this finite model.
The comparison is of row contents after each action. Callback counts and
order are outside this question.

| What we compared                  | Keep vs Clear | Keep vs Match | Clear vs Match |
| --------------------------------- | ------------: | ------------: | -------------: |
| Observer snapshot                 |             8 |             8 |              — |
| Listener applying observer events |            32 |            32 |              — |
| Direct subscriber's map           |            32 |             — |             32 |
| All three together                |            56 |            32 |             32 |

Each nonempty cell first differs at four actions. Combining the event
listener and direct reader covers all three pairs. Adding more observer histories cannot fill
that last column. For a larger comparison, mark which pairs each probe
separates. Pick a small set that covers the disputed pairs, then try
removing each probe. To explain the mechanism keep a seemingly redundant
probe if it reveals where the reader and its snapshot part company.

### Can one example show all three?

After the common setup, write Bread and Coffee in one batch, clean up,
restart and restore only Bread unchanged. Compare **before** ready.

| Policy | Observer event → listener's list | Observer snapshot | Direct event → caller's map     |
| ------ | -------------------------------- | ----------------- | ------------------------------- |
| Keep   | Delete Coffee → empty            | Bread             | Delete Coffee → Bread           |
| Clear  | Insert Bread → Bread             | Bread             | Insert Bread → Bread and Coffee |
| Match  | Insert Bread → Bread             | Bread             | Delete Coffee → Bread           |

Under Keep, the delete refreshes the snapshot. Deleting Coffee from an
empty list cannot put Bread back. Reading the snapshot alone misses the
problem in this example. Under Clear, inserting Bread again into a keyed
map leaves the extra Coffee untouched. Match sends different messages
for the same source change.

Now **advance one step**. At ready the observer tells its listener to
rebuild from its snapshot. Keep recovers here. Clear still leaves Coffee.
Go back to the original Bread-only example. Under Keep there was no row
change to refresh the empty snapshot. Rebuilding from it leaves the list
empty even at ready.

This is a useful way to follow “we only care once it's ready”. Check
whether actual callers wait. Change the comparison and search again.
Filtering the four-step examples to their endings would lose the answer.

### Can all three still differ at ready?

Yes. The shortest example takes two restarts. Read each cell as
**observer listener / direct subscriber** at the end of the indicated run.

| Source at ready           | Keep            | Clear         | Match           |
| ------------------------- | --------------- | ------------- | --------------- |
| Bread                     | Bread / Bread   | Bread / Bread | Bread / Bread   |
| Restart with Coffee       | Coffee / Coffee | Coffee / both | Coffee / Coffee |
| Restart with Coffee again | empty / Coffee  | Coffee / both | Coffee / Coffee |

The first replacement leaves a stale row under Clear. The second exposes
the lost unchanged row under Keep. Neither defect requires a transient
render to matter. If both consumers are supported as described, Match
preserves both uses. It does require the subscriber to declare when it
discards rows. A new reader that silently resets can reintroduce the bug.

## How to derive the examples

Use the cheapest experiment that could change the decision. Run two
variants on the same input, enumerate a small cross product, or search a
[corpus of histories](illustrative-histories.md#shrink-the-difference-between-repairs).
If the decision depends on a sequence of hidden states, a finite model
lets you ask which comparisons are even possible. There is no need to
model a whole package or install a checker for every investigation.

### Make predictions executable

Run the alternatives in lockstep on one environment. Give each its own
memory. Let the environment choose the same external action for all of
them. Align by the logical work each action means. If one candidate
doesn't issue a request, “finish request number two” may no longer
identify the same work. Record refusal, missing work and failure to reach
a checkpoint. Don't silently discard them. For nondeterministic promises,
compare allowed results under the same assumptions. Two permitted
schedules producing different answers need not indicate a design change.

In the DB model each row is absent, version zero or version one. The
common setup attaches both readers to an empty eager collection and
finishes the initial handoff. A commit changes one or both keys in one
transaction. Cleanup from ready empties the source, observer snapshot
and observer listener. The direct map stays. Reset the delivery histories
according to the policy table. Restart enables commits and ready. More
commits and more restarts are possible. Allow the direct map to retain
its old rows until the first publication, including an empty ready.

Model delivery separately from receipt. For every key the following
TLA+ expression applies the source difference to the reader's own list.

```tla
Apply(old, fresh, list) ==
    [k \in 1..2 |-> IF old[k] = fresh[k] THEN list[k] ELSE fresh[k]]
```

Here `old` is what the subscription remembers. After delivery it remembers
`fresh`. A change relative to the observer's delivery history refreshes
its whole snapshot. Ready rebuilds its listener from that snapshot.

### Ask the checker for a disagreement

With [tla-ts](https://github.com/aidenybai/tla-ts) we used the TypeScript
package `tla@0.0.24` to check a TLA+ module. In the following excerpt,
1, 2 and 3 index Keep, Clear and Match. The state holds all three copies.

```tla
View(i) == <<direct[i], granular[i], snapshot[i]>>
Pair12 == View(1) = View(2)
Pair13 == View(1) = View(3)
Pair23 == View(2) = View(3)
```

Ask for equality **one pair at a time**. A counterexample supplies the
history. This is a search question. Keep it separate from any invariant
asserting what the product owes a reader.

To try it, copy [Restart.tla](examples/Restart.tla) into an empty scratch
directory, run `npm install tla@0.0.24` there, and save this as `search.mjs`.
Run `node search.mjs` with Node 24. This runs the finite model only.

```js
import { readFileSync } from 'node:fs'
import { check } from 'tla'

const source = readFileSync('Restart.tla', 'utf8')
for (const claim of [
  'Pair12',
  'Pair13',
  'Pair23',
  'SomePairAgrees',
  'SomePairAgreesAtReady',
  'SameObserver23',
  'SameDirect13',
  'Matched',
]) {
  const result = await check({
    source,
    config: `INIT Init\nNEXT Next\nINVARIANT ${claim}`,
  })
  console.log(claim, result.status, result.distinctStates)
  if (result.status === 'invariant-violation')
    console.log(result.violation.trace.slice(1).map((step) => step.label))
}
```

The first five claims should fail. `SomePairAgrees` means at least two
designs agree, so its counterexample separates all three. Compare its
length with `SomePairAgreesAtReady`. The last three claims should pass.
To see what a question hides, change `View(i)` to `snapshot[i]` and rerun.
The same actions remain available, but `Pair23` now holds throughout.

An early failure gives one trace. For more questions, collect the whole
reachable graph in a separate run using the checker's `stateGraph`
callbacks. Label an edge with the action and its arguments. Search it
breadth first from the initial state.

- For a pair, stop at unequal views. For all three at once, require three
  distinct views in the **same state**. For ready only, require that state
  to be ready too. For a difference at any time, keep the first divergent
  checkpoint even if later states agree.
- To count all shortest histories, retain every labeled predecessor at
  minimum distance. Backtrack from every matching state at the first
  matching depth. Keeping one parent per state loses different ways to
  get there. If earlier events matter to the question, keep the needed
  history in the state before merging paths.
- Change the cost or the actions to challenge the example. We found eight
  shortest three-way histories of length four. Restricting transactions to
  one changed key gave 16 of length five. Comparing all three final views
  only at ready gave 48 of length nine with batching allowed. These lengths
  exclude shared setup. A depth cutoff or a sampled corpus only supports
  “shortest found”.

If no difference appears, first check that both alternatives actually ran,
that the input could reach the proposed situation and that an intentionally
wrong alternative is visible. Try a common [next action](illustrative-histories.md#give-both-histories-the-same-future).
Report the exact search limits. Finite agreement under one observation
doesn't settle another.

## Let the implementation contradict the story

Make a replay adapter for external actions. Run the same histories through
a fresh instance of each available implementation. Keep the source result,
callbacks and reader state at each cut, separately from predictions. If
you only have predictions for an alternative, label them. A failing check
can stop a driver before a later difference. Capture that continuation
in a separate probe without weakening the original check.

Our first model predicted that ready would read the collection again.
DB disagreed on the unchanged return. We kept the failed prediction,
checked the callbacks, corrected the transition and regenerated the graph.
The mixed return above explains why the mistake was easy to miss.

The revised graph had 160 states and 1,240 labeled transitions. We replayed
1,328 distinct histories per policy, including a path through each modeled
edge. The three lists agreed with the revised predictions at 23,493
post-action checkpoints across variants. This checks the correction on
those runs. Different concrete paths to the same abstract state can
still behave differently.

- [Failing DB revision](https://github.com/TanStack/db/tree/8224f91d90b9c543d3185e0bfa99d98832c74a34),
  [CI job](https://github.com/TanStack/db/actions/runs/41516335355/job/125520732865),
  seed `2087400494`, path `4:0:2:3`. The controlled variants changed only
  cleanup delivery bookkeeping. Clear removes published rows, sent keys
  and stale rows for everyone. Match transplants the observer option
  `discardsRowsOnCleanup` from [#2378](https://github.com/TanStack/db/pull/2378).
- Each checkpoint follows one action and an event-loop turn. No failed
  sync, in-flight subset loads, concurrent scheduling or UI rendering was
  modeled. Counts in this experiment describe the search space. They say
  nothing about how often a user experiences a problem.

## When the competing repairs all pass CI

Try to make each repair depend on its most convenient assumption. What
must be empty, already finished or still in memory for this shortcut to
work? Change that one fact. Then check whether the **same work has actually
finished** by the time you make the comparison.

A [second DB incident](https://github.com/TanStack/db/issues/2616) shows
why both moves matter. Picture a ranked list with a badge beside each
marked row. DB loads the visible rows and separately requests their
markers. Row 2 really has no marker. Rows 1 and 3 have one each.

During the initial load, ask to expand from one row to three while the
marker source is resetting. Move row 3 to the top. The expansion is still
waiting, so demand switches from row 1 to row 3. Reset markers again and
finish the newest load. The replay finishes a replacement. The list
expands. A late callback finishes the same replacement again and releases
the request for 3 because it no longer covers the **whole** list.

The marker is still stored. The next marker reset clears the store and
reloads only requests that survived. Now the query can report ready with
the right parents in order, 3, 1, 2, but no marker beside 3.

Three experimental changes all restored the missing marker in CI. The
first avoided replacement when none of the old requests overlapped the
new demand. Give that shortcut a real overlap. Start with two rows, so
the old demand for 1 and 2 shares row 1 with the new demand for 3 and 1.

| Starting width | Newest loads finished before last reset | Original loses  | Shortcut loses  |
| -------------- | --------------------------------------- | --------------- | --------------- |
| 1              | 1                                       | Marker 3        | Nothing         |
| 1              | 2                                       | Marker 3        | Nothing         |
| 2              | 1                                       | Nothing         | Nothing         |
| 2              | 2                                       | Markers 1 and 3 | Markers 1 and 3 |

Changing width alone makes the bug disappear. With two rows a second
replay participant is still pending. Finish it too so the window can
expand before the last reset. Now the shortcut loses **both** markers.
One extra completion restored the condition the experiment needed.

Name the request that “finish” selects. In the one-row case, finishing
the newest load delivers marker 3. Change only “newest” to “oldest” and
the driver finishes an **already aborted** load for 1. The live request
for 3 is still pending at the last reset and the example passes. A
timeline that just says “one success” hides the difference.

The other two changes kept the markers in all four cases. Compare the
**keys requested on growth** in the original run. Leaving completion to
the original promise requests 1 and 3. Ignoring an already consumed
completion requests only 1. Row 3 was already covered. The
[existing growth rule](https://github.com/TanStack/db/blob/81a130ed60b0d789a362ae4284a5e891a3725f44/packages/db/src/query/live/ARCHITECTURE.md#L1006-L1017)
requires asking only for uncovered keys. That rule gives a reason to
prefer the guard without asking the maintainer to pick a callback.

These are measured comparisons at the linked DB revision. To reproduce
the inputs, take the issue's seven actions, set the initial limit to 1
or 2 and run the sixth action once or twice before the last reset.
Drain as in the original driver. All settlements succeed. These examples
leave failed loads and reentrant release open.

## Return to the engineer

Show the smallest change that alters the decision. Put the relevant
state beside the result. In the marker example, “finish one load” leaves
out whether the live request for 3 is still pending. If you cannot tell
from the trace, replay through the last reset and record which request
finished. If you can already tell, show it.

Explain whose list, error or next action changes. Recommend a design and
give the strongest reason to choose differently. If the developer changes
a premise, rerun the comparison it affects. When an existing promise
settles the choice, point to it and spare them a vote on implementation.
