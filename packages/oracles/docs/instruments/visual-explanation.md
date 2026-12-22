# Visual explanation

During a [law conversation](law-conversation.md), ask what relationship
the developer has to reconstruct in their head. Draw that relationship.
Start where their prediction first differs from the observation. Keep the
parts of their explanation that worked.

A two-line comparison in chat may be enough. Show it while the developer
can still redirect the experiment. If the example feels abstract, give
them a small working example with the real API or a clearly labeled
simulation. Say which controls run code, select recorded runs or change
an illustration.

Follow the question that matters now.

- [Why did a value change back?](#example-of-why-the-last-value-can-mislead)
- [Could we avoid this work?](#why-did-it-do-that-much-work)
- [Who actually feels the difference?](#which-part-of-the-system-matters-to-the-caller)
- [Where does the explanation break down?](#does-the-explanation-hold-across-histories)
- [Would the choice change if we waited?](#let-the-reader-change-the-question)
- [Which of Bret Victor's examples would help?](#when-to-consult-bret-victors-work)

## Example of why the last value can mislead

A user renames an item. The app shows the edit immediately, then removes
that temporary value when the write settles. What takes its place?

Read down a column to see how the tab chooses its value. Read across
the last row to see what a subscriber can read. These illustrative tables
show values at checkpoints. Consecutive equal values need not trigger
separate notifications.

| Confirmation arrives first | Before | Local edit | Write settles | After sync |
| -------------------------- | ------ | ---------- | ------------- | ---------- |
| Local copy of server row   | one    | one        | one           | edited     |
| Temporary edit             | none   | edited     | **removed**   | none       |
| Subscriber sees            | one    | edited     | **one**       | edited     |

Move just one event. Let the row arrive before the write settles.

| Row arrives first        | Before | Local edit | Write settles | After sync |
| ------------------------ | ------ | ---------- | ------------- | ---------- |
| Local copy of server row | one    | one        | **edited**    | edited     |
| Temporary edit           | none   | edited     | **removed**   | none       |
| Subscriber sees          | one    | edited     | **edited**    | edited     |

Both runs end at `edited`. Both remove the temporary edit at settlement.
The value **underneath** it explains the reversal. If you show only the
subscriber values, the reader still has to invent that mechanism.

Let the next remark choose the next view. “Did anyone see a flicker?”
calls for a render trace aligned with the same events. A subscriber call
alone cannot establish a browser paint. “Could we wait for the row?”
calls for an experiment. Keep the same edit, delay the confirmation and
try a second write whose progress depends on the first. Show what still
completes. Check the API's promise before marking any intermediate value
as a failure.

## Why did it do that much work?

A bar twice as long cannot tell you whether a query read the same keys
twice or read two different sets. Put each key in a stable column. Give
each pass a row. Here are two illustrative ways to make four visits.
Numbers give the order of visits within each run. A dash means no visit.

| Run and pass          | A   | B   | C   | D   |
| --------------------- | --- | --- | --- | --- |
| Repeat, first pass    | 1   | 2   | —   | —   |
| Repeat, second pass   | 3   | 4   | —   | —   |
| Continue, first pass  | 1   | 2   | —   | —   |
| Continue, second pass | —   | —   | 3   | 4   |

Cover the run names. You can still see the overlap. Now put the operation
that starts each pass beside it and mark the keys that reach the caller.
Repeated visits alone do not tell you whether the second pass was needed.
Keep the next edit visible. Skipping a pass can move its cost there.

### “Why can't we just take the next row from the index?”

Try the developer's alternative. Suppose a list shows one result ordered by
highest score, then earliest arrival. The index orders by score alone.
Remove the winner. In both cases below the index offers A before B.

| Remaining rows in index order | A, arrived second | B, arrived first | Correct replacement |
| ----------------------------- | ----------------- | ---------------- | ------------------- |
| Different scores              | 10                | 9                | A                   |
| Tied scores                   | 10                | 10               | B                   |

Let the reader move B's score from 9 to 10. The index order can stay fixed
while the required answer changes. Show which facts the query has when it
chooses. If the index also orders ties by arrival, rerun the example with
that capability. Does the reason for looking past the first row survive?

This example rules out taking the first row unconditionally for that
index. It does **not** justify a full scan. Distinguish work measured,
work the test allows and any proven minimum. To argue for a minimum,
show what information is missing and whether a narrower read or retained
state could supply it. Account for the cost of keeping that state current.

## Which part of the system matters to the caller?

Start with one familiar action. Follow the same object from the caller
through the responsible component and back. If a word hides two lifetimes,
draw both against the same events. For a list growing from 10 to 20 to
30 posts, mark when each fetch finishes and when the query releases its
interest in each range. The download can finish while the query
still needs those posts. A release at that point has no download to cancel.

Trace the actual consumer. If it shares a subscription, show which release
removes the last listener. If it ignores releases, find the next operation
that consults retained state. Try a refresh, repeat the change, then let
cleanup run. Show what accumulated, disappeared or never reached the user.
A count of retained ranges alone tells you neither request count nor latency.

## Does the explanation hold across histories?

For ways to find the neighbor or discover which edits interact, see
[Generating illustrative histories](illustrative-histories.md). Check
that the control actually reaches the comparison before drawing it.

Start with a passing neighbor and the surprising run. Keep the same action,
object and checkpoint aligned. If two edits might interact, show all four
combinations. An edit can expose a failure in one row of that table and
suppress it in the other. A single shrunk history hides that interaction.

The checkpoint can hide a pattern too. Cross the order in the rename with
the checkpoint you inspect. At settlement the two orders disagree. After
sync they agree. If you grouped the runs by final value, the distinction
would disappear before anyone could select it. Group by the first point
of disagreement and keep the later convergence visible.

When there are thousands of runs, group them by what changed for the caller
before assigning causes. Lay out the family in a stable order. Keep the
selection visible as the reader moves from a region to a single history,
then to the first differing event and the branch of the patch that changed
it. Show the closest unaffected case beside it. Change the ordering to see
whether a cluster survives.

Explain each repair where it first changes the outcome. Include a short
source excerpt or a link to the diff. Even when every repair passes the
original assertion, show what each changed on previously passing inputs.
For a timing change, align logical operations and show actual timestamps
if claiming a delay. An action that now targets another object has no
direct match at that point.

Make every mark answerable to a record. For example, a cell marked
“reverted” needs an observed edit, a return to the old value and their
order. Try the rule on a known reversal, an unchanged value and a trace
that ends before settlement. A missing observation is different from an
absent row. Distinguish mixed results, untested settings and combinations
the generator cannot produce. Disable impossible choices with the reason.
Show denominators and how cases were selected.
Adversarial examples cannot establish how often users encounter a problem.

## Let the reader change the question

In the [inventory example](comparing-designs.md#can-one-example-show-all-three),
pin the same delivery of Bread across the three designs. Show the list
each reader started with, the actual insert or delete, then the list it
can build. Let the engineer switch between the snapshot, the listener
applying changes and the direct subscriber. On snapshot alone every
design looks right. Switch to the direct subscriber and Coffee reappears
where it shouldn't. Now step to ready. Show which discrepancy clears
and which one survives.

When the reader changes the checkpoint, distinguish two operations.
“Show this history later” follows the selected run. “Find a difference
there” searches again and may need another restart. Preserve the old
example while introducing the new one. If a control changes an assumption
outside the recorded runs, label the prediction or run a new experiment.
A blank view must never imply the alternatives agree.

## When to consult Bret Victor's work

Pick the example that addresses the difficulty you have now. The applications
to oracles below are suggestions. The linked works are optional.

- **You can see the output but cannot tell where it came from.**
  [Seeing Spaces](https://worrydream.com/SeeingSpaces/) explores what a
  workspace could show about a running system. Use the poster to sketch
  three views of one row. Where is it stored now? How did it get there?
  Which delivery orders would have kept it? Keep the row in view across all three.
- **The aggregate hides the exception, or the trace hides the pattern.**
  In [Up and Down the Ladder of Abstraction](https://worrydream.com/LadderOfAbstraction/),
  follow the car, its whole trajectory and the family of trajectories as
  steering changes. Notice how to get back to the car at a particular turn.
  Give a reader the same route from a cluster of failures to the exact event.
- **The reader has to replay the program mentally.**
  In [Learnable Programming](https://worrydream.com/LearnableProgramming/),
  compare “Make flow tangible” with “Make flow visible”. Scrubbing lets you
  inspect a moment. Leaving a trail lets you notice a repeated pass.
  Keep the whole trail when showing the state at one step.
- **The reader keeps switching tabs to compare answers.**
  Study the train timetable in [Magic Ink](https://worrydream.com/MagicInk/).
  Its geometry lets the eye find crossings. Put the same keys in the same
  positions across repairs so overlap is visible before anyone clicks.
- **A diagram shows the components but says little about their behavior.**
  See the circuit and signal-processing demonstrations in
  [Media for Thinking the Unthinkable](https://worrydream.com/MediaForThinkingTheUnthinkable/).
  Try putting each tab's observed row history inside its place in the
  ownership diagram. Select a commit and highlight it in every view.
- **The chart types you know hide the important distinction.**
  Watch [Drawing Dynamic Visualizations](https://vimeo.com/66085662) and
  consult the [notes on sub-pictures and measurements](https://worrydream.com/DrawingDynamicVisualizationsTalkAddendum/).
  Draw a single subscription by hand. Let its endpoints come from acquisition
  and release events. Repeat that drawing for each subscriber. What pattern
  appears when one never releases?
- **Testing an idea requires rebuilding the example.**
  In [Inventing on Principle](https://vimeo.com/906418692), watch the game
  replay the same player input after a change to the jump. Hold a history
  fixed and let the reader change one decision beside its consequence.
  Make it easy to undo the change and inspect the first divergence.
- **The explanation still asks a person to remember too many facts.**
  In [The Humane Representation of Thought](https://dynamicland.org/2014/The_Humane_Representation_of_Thought/),
  look at how maps and physical models use abilities people already have.
  Give two engineers a stable place to point to the disputed event, move it
  and compare the result with the original still in sight.

## Try the view before handing it over

At a glance, can a reader tell what happened and who cares? Cover the
headline. The comparison itself should still reveal the important
difference. Label units and color where they appear. Reserve failure
styling for a violated promise. Keep the key distinction visible without
hovering, playing an animation or remembering a previous screen.

Up close, can the reader predict a nearby case and test it? Try a changed
premise and reverse it. Keep keyboard and touch controls usable. If a case
cannot run, say why. At full depth, can they trace the claim back to its
input, observation, contract and source?

Stop when the reader understands the consequence. Give the lead, the agent
talking with the developer, a replay and any remaining uncertainty. The
picture can change the investigation. It cannot approve a law.
