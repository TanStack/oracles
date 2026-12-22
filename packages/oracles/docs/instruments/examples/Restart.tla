--------------------------- MODULE Restart ---------------------------
EXTENDS Integers
\* An eager collection, both readers already attached, after initial handoff.
\* A store is <<value of B, value of C>>. 0 = absent. 1 and 2 are revisions.
\* Policies 1,2,3 keep both delivery baselines, clear both, or keep only direct.
P == 1..3
Empty == <<0, 0>>
Rows == [1..2 -> 0..2]
Copies(x) == [i \in P |-> x]
VARIABLES phase, source, directBase, observerBase, direct, granular, snapshot
vars == <<phase, source, directBase, observerBase, direct, granular, snapshot>>

\* A reader applies changes relative to the producer's memory to its OWN list.
Apply(old, fresh, list) ==
    [k \in 1..2 |-> IF old[k] = fresh[k] THEN list[k] ELSE fresh[k]]

Init ==
    /\ phase = "ready"
    /\ source = Empty
    /\ directBase = Copies(Empty)
    /\ observerBase = Copies(Empty)
    /\ direct = Copies(Empty)
    /\ granular = Copies(Empty)
    /\ snapshot = Copies(Empty)

Cleanup ==
    /\ phase = "ready"
    /\ phase' = "cleaned"
    /\ source' = Empty
    /\ directBase' = [i \in P |-> IF i = 2 THEN Empty ELSE directBase[i]]
    /\ observerBase' = [i \in P |-> IF i = 1 THEN observerBase[i] ELSE Empty]
    /\ UNCHANGED direct
    /\ granular' = Copies(Empty)
    /\ snapshot' = Copies(Empty)

Restart ==
    /\ phase = "cleaned"
    /\ phase' = "loading"
    /\ UNCHANGED <<source, directBase, observerBase, direct, granular, snapshot>>

\* A nonempty change batch sets the keyed source contents to the chosen target.
Commit(b,c) ==
    LET fresh == <<b,c>>
    IN  /\ phase # "cleaned"
        /\ fresh # source
        /\ phase' = IF phase = "loading" THEN "publishing" ELSE phase
        /\ source' = fresh
        /\ direct' = [i \in P |-> Apply(directBase[i],fresh,direct[i])]
        /\ granular' = [i \in P |-> Apply(observerBase[i],fresh,granular[i])]
        /\ snapshot' = [i \in P |-> IF observerBase[i] = fresh THEN snapshot[i] ELSE fresh]
        /\ directBase' = Copies(fresh)
        /\ observerBase' = Copies(fresh)

\* An eager ready notification also reconciles a replacement with no writes.
\* The ready callback rebuilds the list from the existing observer snapshot.
\* Changing status alone does not force a new read of the Collection's rows.
Ready ==
    /\ phase \in {"loading","publishing"}
    /\ phase' = "ready"
    /\ UNCHANGED source
    /\ direct' = [i \in P |-> Apply(directBase[i],source,direct[i])]
    /\ UNCHANGED snapshot
    /\ granular' = snapshot
    /\ directBase' = Copies(source)
    /\ observerBase' = Copies(source)

Next == Cleanup \/ Restart \/ Ready \/ (\E b,c \in 0..2 : Commit(b,c))
WellFormed == /\ source \in Rows
              /\ \A i \in P : /\ direct[i] \in Rows /\ granular[i] \in Rows
                                /\ snapshot[i] \in Rows
View(i) == <<direct[i],granular[i],snapshot[i]>>
Pair12 == View(1) = View(2)
Pair13 == View(1) = View(3)
Pair23 == View(2) = View(3)

\* These two equalities survive every modeled input.
SameObserver23 == granular[2] = granular[3] /\ snapshot[2] = snapshot[3]
SameDirect13 == direct[1] = direct[3]

\* Challenge both claims to get single histories that separate all three.
SomePairAgrees == Pair12 \/ Pair13 \/ Pair23
SomePairAgreesAtReady == phase # "ready" \/ SomePairAgrees

\* A direct reader is allowed to retain rows until the next publication.
ObserverOK(i) == granular[i] = source /\ snapshot[i] = source
DirectOK(i) == phase \in {"cleaned","loading"} \/ direct[i] = source
Matched == ObserverOK(3) /\ DirectOK(3)
=======================================================================
