----------------------------- MODULE Request -----------------------------
\* One search, one reply. Cancelling hides the spinner, but the request
\* can still complete. AcceptLate models a client that forgets to check.
CONSTANT AcceptLate
VARIABLES phase, cancelled, visible

Init ==
    /\ phase = "idle"
    /\ cancelled = FALSE
    /\ visible = FALSE

Send ==
    /\ phase = "idle"
    /\ phase' = "pending"
    /\ UNCHANGED <<cancelled, visible>>

Cancel ==
    /\ phase = "pending"
    /\ ~cancelled
    /\ cancelled' = TRUE
    /\ UNCHANGED <<phase, visible>>

Reply ==
    /\ phase = "pending"
    /\ phase' = "done"
    /\ visible' = (~cancelled \/ AcceptLate)
    /\ UNCHANGED cancelled

Done ==
    /\ phase = "done"
    /\ UNCHANGED <<phase, cancelled, visible>>

Next == Send \/ Cancel \/ Reply \/ Done

CancelHidesResult == cancelled => ~visible
=============================================================================
