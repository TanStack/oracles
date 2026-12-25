------------------------------- MODULE ModelD -------------------------------
(***************************************************************************)
(* Complete observation model for TanStack DB's Model D in                 *)
(* includes-temporal-oracle.test.ts. The authority is the contract stated   *)
(* there and ARCHITECTURE.md's initial readiness, applied settlement,       *)
(* stale demand, progressive publication and atomic window publication.    *)
(* InitialReadiness supplies its existing readiness rules and invariants.  *)
(*                                                                         *)
(* Setup is the driver's setup/start observation; Step is its observation  *)
(* after one operation and timer turn. In particular, a same-turn settle   *)
(* and truncate is one boundary: replacement demand holds initial readiness.*)
(* The finite row IDs and parent keys come from that driver's input schema.*)
(* Edges is generated only from its original enumerated input histories.   *)
(*                                                                         *)
(* This does not extend the DB contract: it preserves its existing row      *)
(* masking during replay and its acquisition-count normalization. The      *)
(* driver's metamorphic twin remains a second production execution.        *)
(***************************************************************************)
EXTENDS InitialReadiness, Sequences, FiniteSets, InputGrammar
CONSTANT Shape
VARIABLES consumer, parentId, sourceRows, enteredPostIds, otherEvents,
          readRequested, readResolved, readIds, replayPending, node

\* Production boundaries refine the original readiness protocol. The input
\* prefix tree Edges limits exploration to the unchanged Model D grammar;
\* it contains actions only, never production results or expected values.
HasAcquisition == RootMode = "onDemand" \/ HasLazy
AcquisitionSource == IF HasLazy THEN "lazy" ELSE "root"
ReadConsumers == {"query-once", "to-array-when-ready", "state-when-ready"}
WriteEvents == {"deliver", "change", "deliver-replay", "change-after-obsolete"}
ReplaceEvents == {"rekey", "truncate", "settle-and-truncate", "reload-pending-replay"}
TruncateEvents == {"truncate", "settle-and-truncate"}
SettleEvents == {"settle", "settle-replay"}
RowOrder == <<2, 4, 6, 8>>

Matches(row, parent) ==
  IF Shape = "find-one" THEN row.id = 2
  ELSE row.userId = IF Shape \in {"join", "include"} THEN parent ELSE 2
MatchingIds(rows, parent) ==
  SelectSeq(RowOrder, LAMBDA id : \E row \in rows : row.id = id /\ Matches(row, parent))
WriteId(event) == CASE event = "deliver" -> 2 [] event = "deliver-replay" -> 6
                   [] event = "change-after-obsolete" -> 8 [] OTHER -> 4
WriteRow(event) == [id |-> WriteId(event),
                   userId |-> IF event \in {"change", "change-after-obsolete"} THEN parentId ELSE 2]
AllSettled == \A i \in Ids : acq[i].cur => acq[i].st = "settled"
VisibleIds ==
  LET ids == MatchingIds(sourceRows, parentId)
  IN IF replayPending THEN "$null"
     ELSE IF ~Ordered THEN ids
     ELSE IF ~AllSettled \/ Len(ids) = 0 THEN <<>> ELSE <<ids[Len(ids)]>>
Acquisitions == IF HasAcquisition THEN 1 ELSE 0

\* These are the complete observations already judged by Model D. The two
\* sentinels encode JavaScript undefined/null across the text projection.
Observation ==
  CASE consumer = "live-query" ->
    [ready |-> liveReady, preloadSettled |-> liveReady, postIds |-> VisibleIds,
     acquisitions |-> Acquisitions, twinDisagreement |-> "$undefined"]
  [] consumer \in ReadConsumers ->
    [resolvedIds |-> IF readResolved THEN readIds ELSE "$undefined",
     acquisitions |-> Acquisitions, twinDisagreement |-> "$undefined"]
  [] OTHER ->
    [enteredPostIds |-> enteredPostIds, otherEvents |-> otherEvents,
     acquisitions |-> Acquisitions, twinDisagreement |-> "$undefined"]

Enabled(label) == \E edge \in Edges[node] : edge.label = label
Advance(label) == node' = (CHOOSE edge \in Edges[node] : edge.label = label).to

ModelDInit ==
  /\ started = FALSE /\ acq = [i \in Ids |-> Empty] /\ nextId = 1
  /\ chain = 0 /\ phase = "buffering" /\ snap = "pending"
  /\ srcReady = HasLazy
  /\ liveCause = "none" /\ effCause = "none" /\ disposed = FALSE
  /\ liveReady = FALSE /\ effectReady = FALSE
  /\ coveredAtReady = TRUE /\ rowsAtReady = TRUE /\ disturb = 0 /\ errors = 0
  /\ consumer = "" /\ parentId = 2 /\ sourceRows = {}
  /\ enteredPostIds = <<>> /\ otherEvents = 0
  /\ readRequested = FALSE /\ readResolved = FALSE /\ readIds = <<>>
  /\ replayPending = FALSE /\ node = 1

\* A boundary is atomic at the existing driver's observation cut. A compound
\* fulfillment/truncate adopts its replacement before either consumer runs.
Protocol(event, reply) ==
  /\ started' = TRUE
  /\ acq' =
    IF event = "setup" THEN
      IF ~HasAcquisition THEN acq
      ELSE IF reply = "literal" THEN
        [acq EXCEPT ![1] = [src |-> AcquisitionSource, st |-> "settled", rows |-> TRUE, cur |-> TRUE, held |-> TRUE]]
      ELSE IF reply = "truncate before literal" THEN
        [acq EXCEPT ![1] = [src |-> AcquisitionSource, st |-> "settled", rows |-> TRUE, cur |-> FALSE, held |-> TRUE],
                    ![2] = Pending(AcquisitionSource, TRUE)]
      ELSE [acq EXCEPT ![1] = Pending(AcquisitionSource, TRUE)]
    ELSE IF event \in ReplaceEvents THEN
      [Obsolete(acq, AcquisitionSource) EXCEPT ![nextId] = Pending(AcquisitionSource, TRUE)]
    ELSE IF event \in SettleEvents THEN
      [i \in Ids |-> IF acq[i].cur THEN [acq[i] EXCEPT !.st = "settled", !.rows = TRUE] ELSE acq[i]]
    ELSE IF event \in WriteEvents THEN
      [i \in Ids |-> IF acq[i].cur THEN [acq[i] EXCEPT !.rows = TRUE] ELSE acq[i]]
    ELSE acq
  /\ nextId' = IF event = "setup" THEN
                   IF ~HasAcquisition THEN 1 ELSE IF reply = "truncate before literal" THEN 3 ELSE 2
                ELSE IF event \in ReplaceEvents THEN nextId + 1 ELSE nextId
  /\ chain' = IF Ordered /\ event \in SettleEvents THEN 1 ELSE chain
  /\ srcReady' = (srcReady \/ event = "source-ready")
  /\ disturb' = IF event \in ReplaceEvents THEN disturb + 1 ELSE disturb
  /\ UNCHANGED <<phase, snap, liveCause, effCause, disposed, errors>>
  /\ UpdateConsumers

\* Relational rows, a suppression boundary, and a captured read result supply
\* the added observations. No production graph or scheduling machinery appears.
PublicState(event, selected, reply) ==
  /\ parentId' = IF event = "rekey" THEN 3 ELSE parentId
  /\ sourceRows' = IF event \in TruncateEvents THEN {}
                    ELSE IF event \in WriteEvents THEN sourceRows \cup {WriteRow(event)} ELSE sourceRows
  /\ enteredPostIds' = IF event \in WriteEvents /\ effectReady /\ Matches(WriteRow(event), parentId)
                        THEN Append(enteredPostIds, WriteId(event)) ELSE enteredPostIds
  /\ otherEvents' = IF event \in WriteEvents /\ effectReady /\ Shape = "join"
                       /\ Matches(WriteRow(event), parentId)
                       /\ ~\E row \in sourceRows : row.userId = parentId
                     THEN otherEvents + 1 ELSE otherEvents
  /\ readRequested' = (readRequested \/ selected = "query-once"
                        \/ (event = "deliver" /\ selected \in ReadConsumers))
  /\ readResolved' = (readResolved \/ (readRequested' /\ liveReady'))
  /\ readIds' = IF ~readResolved /\ readRequested' /\ liveReady'
                 THEN MatchingIds(sourceRows', parentId') ELSE readIds
  /\ replayPending' = IF event \in SettleEvents THEN FALSE
                       ELSE replayPending \/ event \in TruncateEvents
                            \/ (event = "setup" /\ reply = "truncate before literal")

Setup(selected, reply) ==
  /\ Enabled(<<selected, reply>>)
  /\ consumer' = selected
  /\ Advance(<<selected, reply>>)
  /\ Protocol("setup", reply)
  /\ PublicState("setup", selected, reply)

Step(event) ==
  /\ Enabled(<<event>>)
  /\ UNCHANGED consumer
  /\ Advance(<<event>>)
  /\ Protocol(event, "normal")
  /\ PublicState(event, consumer, "normal")

ModelDNext ==
  \/ \E selected \in {"live-query", "effect", "query-once", "to-array-when-ready", "state-when-ready"},
        reply \in {"normal", "literal", "truncate before literal"} : Setup(selected, reply)
  \/ \E event \in {"deliver", "settle", "source-ready", "change", "rekey", "truncate",
                   "settle-and-truncate", "deliver-replay", "settle-replay", "reload-pending-replay",
                   "obsolete-fulfills", "obsolete-rejects", "change-after-obsolete"} : Step(event)
=============================================================================
