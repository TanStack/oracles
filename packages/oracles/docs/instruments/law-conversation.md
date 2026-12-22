# Law conversation

Use this when a developer's account, the test and the behavior don't line up,
or before asking someone to settle an unclear promise. Start as soon as you
have a real example, even if no law is written yet. Return here whenever a
reply, a gap or a proposed fix changes the question.

## Start from their last sentence

Read what they have already told you. Which part of an ordinary use do they
already understand? Where does the evidence first differ from what they expected? Use the same objects and words. If they ask a direct question,
answer it first. A maintainer can know the project and have forgotten this
particular path.

Keep three things separate in your notes. Work on whichever is blocking
understanding now.

| Missing piece                         | Next move                                                                                                                                                                  |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Something you can check               | Read the promise and its history. Run a small example and a nearby control. Trace what reached the caller, including the next action. Check the observer and its timing.   |
| What would help the reader            | Show the ordinary case and the surprise. If two plausible readings would need different explanations and the reader has given no clue, ask one question about the example. |
| A choice only the maintainer can make | Check authority and show where two legal readings change an outcome someone relies on. Ask about that consequence only if it remains open.                                 |

If the example you need is missing, use
[Generating illustrative histories](illustrative-histories.md). Bring back
the smallest comparison that answers the developer's last question.

“We only read it once it's ready” gives you an experiment. Find where
callers actually read it. Keep the original example, compare again at
ready, then [look for a different history](comparing-designs.md#can-all-three-still-differ-at-ready)
that separates the choices there. A claim about when someone reads a
value doesn't grant permission to relax an earlier guarantee.

Skip the interview when the explanation is clear. If you already know the
next useful experiment, run it. Keep working on independent tasks when a
decision is pending. In unattended runs record the exact unresolved case
and leave the law unchanged.

## Make it easy to redirect the investigation

Before a longer run, show what you saw, what you think explains it, and
the next comparison that could change your mind. Keep it short. For example,
“Both tabs show the new row. The slower one may overwrite it. I’ll close
that tab after its delayed delete to see whether the row comes back.”
Continue with authorized probes without waiting for a reply.

If the developer changes the case, follow their example. Say which assumption
changed and what you will try instead. Keep the useful control. Drop work
that no longer answers their question.

## Show one difference, then follow the reply

1. Put one ordinary action next to the closest surprising case. Use a
   two-line example or table in chat first. Include what the caller can do
   next. Label measured results, illustrations and proposed outcomes. If the
   distinction depends on order, hidden state or a set of cases, use
   [visual explanation](visual-explanation.md) now, before the decision.
2. If you still need to locate the surprise, ask once. For example, “When you
   say it disappeared, was it missing from the list or missing after you
   reopened it?” Only ask if their experience could supply that missing fact.
   Do not quiz them about how the code works. Stop asking when the next
   observation is clear.
3. Follow their move. A remembered incident is a clue to probe. A proposed shortcut
   suggests a probe and a nearby case that might break it. A vocabulary
   question calls for a simpler example. Say what you learned. Reuse the
   same example in the next view, changing the part that matters. Let a
   reply invalidate the whole framing. When the case changes, check that
   earlier conclusions still apply before carrying them forward.
4. Separate what all plausible readings agree on from the remaining
   choice. If an edit must survive, the open question might only be which
   upload sends it. Make that choice visible without reopening the part
   already decided. Check the contract again. If it settles the result,
   explain it and follow the owning workflow. If a relevant next action
   still shows no difference to the caller, check for a missing observation
   first. Readings that agree for every caller are one promise, and the
   choice between them is an implementation choice. A gap still closes
   only by a kill or by removing the code. Do not manufacture a vote. A
   sample cannot establish equivalence.
5. For an open choice in scope, show both outcomes at the same instant.
   Give the cost of each and your recommendation with its strongest caveat.
   Ask **one** question in the caller's language. Allow another
   answer or deferral. Keep other decisions for later. A single approval can
   cover a clearly stated coherent set of promises.

One agent, the lead, talks with the developer. It carries forward the example, evidence,
their exact correction, what is settled, and the next unknown. Share those
with the next workflow so it needn't start the interview over. A prediction,
an analogy, a request to investigate, or agreement with an explanation
grants no approval. Count an explicit decision on a specific proposed
promise as that promise's review. Record its scope and authority as usual.

## Example of a turn

“I thought we elected a leader.” Check what the election controls. Show
one tab writing the database and two tabs reading the same server log, then
show how the second reader can submit an old delete. No decision yet.

“Why have two readers?” Compare one and two locally if authorized, or
show the proposed outcomes as predictions. Keep the same row. Change
only whether the owner closes or stays open after its connection fails.
Show who still receives the next edit. If the current promise already
requires recovery, investigate the repair. Otherwise the decision may be
whether an open second tab must keep updating without a reload.

The conversation can end with a corrected explanation, a new experiment,
a test repair, or an explicit decision. Only the last one changes what
someone has agreed to.
