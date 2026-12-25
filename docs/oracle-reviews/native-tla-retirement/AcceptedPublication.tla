-------------------------- MODULE AcceptedPublication --------------------------
EXTENDS retirement_oracle
CONSTANT Operation
VARIABLE checkpoint

\* The existing driver reaches its first cut after a manual handler's native
\* transaction committed and its ordinary confirmation was accepted. The
\* handler is deliberately held, so accepted work has not published yet.
AcceptedState == [open |-> TRUE, retired |-> FALSE, closeReason |-> "none",
          status |-> [c \in Ops |-> "ready"], kind |-> [i \in Ops |-> IF Operation = "delete" THEN "delete" ELSE "put"],
          readKind |-> "replacement", readPending |-> FALSE,
          readPublishedAfterClose |-> FALSE, late |-> "absent",
          decision |-> [i \in Ops |-> "accepted"],
          native |-> [i \in Ops |-> "committed"], nativeQueue |-> <<>>,
          admittedAfterClose |-> {}, nativeCommits |-> <<1>>,
          confirmation |-> [i \in Ops |-> "accepted"], accepted |-> {1},
          pendingSync |-> {1}, published |-> {}, publishedAfterClose |-> {},
          handlerDone |-> {}, caller |-> [i \in Ops |-> "pending"]]

AcceptedInit == /\ checkpoint = 0 /\ s = AcceptedState

\* A negated reachability control reconstructs this starting cut using the
\* original model actions, independently of the boundary specialization.
WitnessInit == /\ Init /\ checkpoint = 0
               /\ s.kind[1] = IF Operation = "delete" THEN "delete" ELSE "put"
               /\ s.readKind = "replacement"
WitnessNext == /\ (FinishRead \/ Decide(1, "accepted") \/ Admit(1)
                    \/ FinishNative(1, "committed") \/ Confirm(1))
               /\ UNCHANGED checkpoint
AcceptedCutUnreachable == s # AcceptedState

\* These are the original fixture's authored rows and operation payload.
\* Tuples encode whole expected user rows; JavaScript only renders id/name.
UserRow(keyType, id, name) == <<<<keyType, id>>, name>>
InitialRows == <<UserRow("number", 1, "one"), UserRow("number", 2, "two"),
                 UserRow("string", "anchor", "anchor")>>
OperationRows ==
  CASE Operation = "insert" -> Append(InitialRows, UserRow("string", "new-1", "after-1"))
  [] Operation = "update" -> [i \in 1..Len(InitialRows) |->
       IF InitialRows[i][1] = <<"number", 1>> THEN UserRow("number", 1, "after-1") ELSE InitialRows[i]]
  [] Operation = "delete" -> SelectSeq(InitialRows, LAMBDA row : row[1] # <<"number", 1>>)
BaseRows == IF 1 \in s.published THEN OperationRows ELSE InitialRows
DiskRows == IF s.native[1] = "committed" THEN OperationRows ELSE InitialRows
RetiredObservation ==
  [status |-> IF s.status[1] = "error" THEN "crashed" ELSE s.status[1],
   retirementObservable |-> s.retired,
   retiredStatusSuffix |-> (~s.open /\ s.status[1] = "error")]
Observation ==
  CASE checkpoint \in {1, 6, 7, 8} -> [rows |-> BaseRows]
  [] checkpoint = 3 -> [rows |-> DiskRows]
  [] checkpoint \in {2, 5} -> [caller |-> s.caller[1]]
  [] OTHER -> RetiredObservation

\* Every check in acceptedBeforeSettlement gets one observation, in order.
\* The managed close is the original model action. Other Read boundaries
\* preserve its state and make the existing driver's observation cuts explicit.
Read ==
  /\ checkpoint \in {0, 1, 3, 5, 6, 7, 8}
  /\ checkpoint' = checkpoint + 1
  /\ UNCHANGED s
CloseAndRead(reason) ==
  /\ checkpoint = 2
  /\ checkpoint' = 3
  /\ Close(reason)

\* FinishHandler(1), then SettleCaller(1), collapsed at the original driver's
\* post-caller cut. Its fields and two controls follow those original rules.
PublishAndSettle ==
  /\ checkpoint = 4
  /\ checkpoint' = 5
  /\ LET apply == 1 \in s.pendingSync /\ ~(Fault = "dropAccepted" /\ ~s.open)
         success == s.native[1] = "committed" /\ ~(Fault = "rejectCommitted" /\ ~s.open)
     IN s' = [s EXCEPT !.handlerDone = @ \cup {1}, !.pendingSync = @ \ {1},
                       !.published = IF apply THEN @ \cup {1} ELSE @,
                       !.publishedAfterClose = IF apply /\ ~s.open THEN @ \cup {1} ELSE @,
                       !.caller[1] = IF success THEN "fulfilled" ELSE "rejected"]

BoundaryNext == Read \/ PublishAndSettle \/
                (\E reason \in {"explicit", "upgrade", "delete"} : CloseAndRead(reason))
=============================================================================
