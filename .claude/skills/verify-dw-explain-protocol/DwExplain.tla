---------------------------- MODULE DwExplain ----------------------------
(***************************************************************************)
(* A model of how `dw explain` publishes an explainer page while other     *)
(* `dw explain` calls and the HUD's explainer panel run at the same time.  *)
(*                                                                         *)
(* Code it describes (paths from the repository's root):                   *)
(*   packages/dw/src/                                                      *)
(*   explain/show.ts     showPage      the page path: holdLock on          *)
(*                                     explain/.dw-lock ("lock 7"),        *)
(*                                     publishPage under it, its release,  *)
(*                                     then readCode and confirmPage; its  *)
(*                                     own report goes at the end          *)
(*                       publishPage   placePage, a unique build id,       *)
(*                                     buildPage, savePage                 *)
(*                       placePage     the page's number                   *)
(*                       confirmPage   the wait for (page, buildId)        *)
(*                       waitForReport in rendered/<buildId>.json or       *)
(*                                     rendered.json                       *)
(*   explain/clear.ts    clearPanel    the --clear path, under the same    *)
(*                       emptyPanel    lock                                *)
(*   explain/page.ts     buildPage     pages/NNN.html with buildId in its  *)
(*   explain/panel.ts    listPage      data, then index.json, each by one  *)
(*                                     rename: pages gains N, .current is  *)
(*                                     set                                 *)
(*   record/page.ts      savePage      the Record's pages/ (its own lock,  *)
(*                       stagePage     "lock 8", always taken inside lock  *)
(*                       installPage   7 on these paths)                   *)
(*   record/clear.ts     clearRecord                                       *)
(*                       archivePages                                      *)
(*                       removeArchived                                    *)
(*   os/lock.ts          holdLock      open with O_EXLOCK: one holder      *)
(*   explainer/page.html          a loaded page posts                      *)
(*                                {type:'rendered', page: data.n,          *)
(*                                 buildId: data.buildId, ...}             *)
(*   hud/Explainer.swift          case "rendered": atomically writes       *)
(*                                rendered/<buildId>.json and              *)
(*                                rendered.json                            *)
(* One step of this model is one step the code takes without another       *)
(* process seeing a half-done state: each index.json and rendered report   *)
(* write is an atomic rename, and everything between holdLock and the       *)
(* release of lock 7 is one critical section, while the panel still runs   *)
(* between its steps.                                                      *)
(*                                                                         *)
(* Left out, on purpose: readCode and the code cache (lock 9): clearCode's *)
(* own comment says a read that ends after a clear                         *)
(* may put its entry back, and that this is harmless; file-system failures *)
(* (a failing savePage leaves the page in the panel but not in the         *)
(* record and prints a retry, so RecordMatchesPanel is claimed only for    *)
(* runs where no file operation fails); the page's diagram errors (a       *)
(* confirmed page is exit 0 or 1). SKILL.md, Scope, has the full list.     *)
(***************************************************************************)
EXTENDS Integers, FiniteSets

CONSTANTS
    Calls,      \* the dw explain calls that run at the same time
    Kind,       \* Kind[c] \in {"new", "rewrite", "clear"}: dw explain <md>,
                \*   dw explain <md> --page N, dw explain --clear
    NoCall,     \* a model value: nobody holds the lock
    Variant     \* "code": the code as it is; "unlock-early": a broken copy
                \*   that lets go of lock 7 right after taking the number;
                \*   "shared-rendered": the pre-#10 broken copy using one
                \*   shared rendered.json without buildId matching

VARIABLES
    lock7,          \* the call that holds explain/.dw-lock, or NoCall
    pages,          \* the page numbers explain/index.json lists (.pages[].n)
    current,        \* .current of index.json: the page the panel shows
    record,         \* the page numbers in the record's pages/ folder
    rendered,       \* set of <<page, build>> files currently in explain/rendered/
    renderedLatest, \* <<page, build>> in explain/rendered.json, or <<0, 0>> when absent
    builds,         \* how many pages have been built: each build's unique id
    pageBuild,      \* pageBuild[p]: the id of the build page p was last written by
    loaded,         \* <<page, build>> the panel has loaded and not reported yet,
                    \*   or <<0, 0>>
    reported,       \* every <<page, build>> the panel has reported (history)
    pc,             \* each call's next step
    num,            \* the page number each call took
    shown,          \* the .current each call read when it took its number
    myBuild,        \* the build id of each call's page
    exitCode,       \* each call's exit status once it is done; -1 before
    lostAck,        \* the calls that said "did not confirm it rendered" although
                    \*   the panel had already reported their page by then
    staleAck        \* the calls that took a report of another version of
                    \*   their page as the confirmation of theirs

vars == <<lock7, pages, current, record, rendered, renderedLatest, builds, pageBuild,
          loaded, reported, pc, num, shown, myBuild, exitCode, lostAck, staleAck>>

MaxPages == Cardinality(Calls)
PageIds  == 1..MaxPages
Max(S)   == IF S = {} THEN 0 ELSE CHOOSE x \in S : \A y \in S : y <= x

TypeOK ==
    /\ lock7 \in Calls \cup {NoCall}
    /\ pages \subseteq PageIds /\ record \subseteq PageIds
    /\ current \in 0..MaxPages
    /\ rendered \subseteq (PageIds \X (1..MaxPages))
    /\ renderedLatest \in {<<0, 0>>} \cup (PageIds \X (1..MaxPages))
    /\ builds \in 0..MaxPages
    /\ pageBuild \in [PageIds -> 0..MaxPages]
    /\ exitCode \in [Calls -> {-1, 0, 1, 3, 75, 76, 77, 78, 130}]

Init ==
    /\ lock7 = NoCall
    /\ pages = {} /\ current = 0 /\ record = {}
    /\ rendered = {} /\ renderedLatest = <<0, 0>>
    /\ builds = 0 /\ pageBuild = [p \in PageIds |-> 0]
    /\ loaded = <<0, 0>> /\ reported = {}
    /\ pc = [c \in Calls |-> "lock"]
    /\ num = [c \in Calls |-> 0] /\ shown = [c \in Calls |-> 0]
    /\ myBuild = [c \in Calls |-> 0]
    /\ exitCode = [c \in Calls |-> -1]
    /\ lostAck = {} /\ staleAck = {}

Goto(c, step) == pc' = [pc EXCEPT ![c] = step]
Finish(c, code) == /\ pc' = [pc EXCEPT ![c] = "done"]
                   /\ exitCode' = [exitCode EXCEPT ![c] = code]

NextAfterNumber ==
    IF Variant = "unlock-early" THEN "unlockEarly"
    ELSE IF Variant = "shared-rendered" THEN "rmRendered"
    ELSE "build"

VisibleReports ==
    IF Variant = "shared-rendered"
      THEN (IF renderedLatest # <<0, 0>> THEN {renderedLatest} ELSE {})
      ELSE rendered \cup (IF renderedLatest # <<0, 0>> THEN {renderedLatest} ELSE {})

Matches(c, r) ==
    IF Variant = "shared-rendered"
      THEN r[1] = num[c]
      ELSE (r[1] = num[c] /\ r[2] = myBuild[c])

(* holdLock on explain/.dw-lock (showPage and clearPanel) *)
TakeLock(c) ==
    /\ pc[c] = "lock" /\ lock7 = NoCall
    /\ lock7' = c
    /\ Goto(c, IF Kind[c] = "clear" THEN "clearRecord" ELSE "number")
    /\ UNCHANGED <<lostAck, staleAck, pages, current, record, rendered, renderedLatest, builds,
                   pageBuild, loaded, reported, num, shown, myBuild, exitCode>>

(* holdLock gives up after DW_LOCK_WAIT: "being changed by another dw:
   nothing changed", exit 1 *)
LockBusy(c) ==
    /\ pc[c] = "lock" /\ lock7 # NoCall
    /\ Finish(c, 1)
    /\ UNCHANGED <<lostAck, staleAck, lock7, pages, current, record, rendered, renderedLatest,
                   builds, pageBuild, loaded, reported, num, shown, myBuild>>

(* placePage: .current; max(pages)+1 unless --replace; --page N takes N.
   A missing page or a changed Pause build can abort a rewrite under lock7.
   Allow that refusal for any rewrite. The tests of dw debug hold the build
   comparison. *)
Number(c) ==
    /\ pc[c] = "number"
    /\ shown' = [shown EXCEPT ![c] = current]
    /\ IF Kind[c] = "new"
         THEN /\ num' = [num EXCEPT ![c] = Max(pages) + 1]
              /\ Goto(c, NextAfterNumber)
              /\ UNCHANGED <<lostAck, staleAck, lock7, exitCode>>
         ELSE \/ /\ Finish(c, 1) /\ lock7' = NoCall /\ UNCHANGED num
              \/ /\ \E p \in pages : num' = [num EXCEPT ![c] = p]
                 /\ Goto(c, NextAfterNumber)
                 /\ UNCHANGED <<lostAck, staleAck, lock7, exitCode>>
    /\ UNCHANGED <<lostAck, staleAck, pages, current, record, rendered, renderedLatest, builds,
                   pageBuild, loaded, reported, myBuild>>

(* preparedStepGate: a --then command gives way before it writes a page.
   The page number was computed locally: no page or record changed, and lock 7 is released. *)
CancelPrepared(c) ==
    /\ pc[c] = "number"
    /\ \E reason \in {75, 76, 77, 130}: Finish(c, reason)
    /\ lock7' = NoCall
    /\ UNCHANGED <<lostAck, staleAck, pages, current, record, rendered, renderedLatest, builds,
                   pageBuild, loaded, reported, num, shown, myBuild>>

(* The unlock-early mutant: lock 7 let go right after the number is taken *)
UnlockEarly(c) ==
    /\ pc[c] = "unlockEarly"
    /\ lock7' = NoCall
    /\ Goto(c, "build")
    /\ UNCHANGED <<lostAck, staleAck, pages, current, record, rendered, renderedLatest, builds,
                   pageBuild, loaded, reported, num, shown, myBuild, exitCode>>

(* The shared-rendered mutant (pre-#10): rendered.json removed before the build *)
RmRendered(c) ==
    /\ pc[c] = "rmRendered"
    /\ renderedLatest' = <<0, 0>>
    /\ Goto(c, "build")
    /\ UNCHANGED <<lostAck, staleAck, lock7, pages, current, record, rendered, builds, pageBuild,
                   loaded, reported, num, shown, myBuild, exitCode>>

(* buildPage: unique buildId embedded in pages/NNN.html, then index.json (listPage):
   pages gains N and .current becomes N, or the shown page for --page *)
Build(c) ==
    /\ pc[c] = "build"
    /\ builds' = builds + 1
    /\ pageBuild' = [pageBuild EXCEPT ![num[c]] = builds + 1]
    /\ myBuild' = [myBuild EXCEPT ![c] = builds + 1]
    /\ pages' = pages \cup {num[c]}
    /\ current' = IF Kind[c] = "rewrite" /\ shown[c] # 0 THEN shown[c] ELSE num[c]
    /\ Goto(c, "record")
    /\ UNCHANGED <<lostAck, staleAck, lock7, record, rendered, renderedLatest, loaded, reported,
                   num, shown, exitCode>>

(* savePage (lock 8 inside lock 7) *)
Record(c) ==
    /\ pc[c] = "record"
    /\ record' = record \cup {num[c]}
    /\ Goto(c, IF Variant = "unlock-early" THEN "code" ELSE "unlock")
    /\ UNCHANGED <<lostAck, staleAck, lock7, pages, current, rendered, renderedLatest, builds,
                   pageBuild, loaded, reported, num, shown, myBuild, exitCode>>

(* The release of lock 7, however publishPage ended *)
Unlock(c) ==
    /\ pc[c] = "unlock"
    /\ lock7' = NoCall
    /\ Goto(c, "code")
    /\ UNCHANGED <<lostAck, staleAck, pages, current, record, rendered, renderedLatest, builds,
                   pageBuild, loaded, reported, num, shown, myBuild, exitCode>>

(* readCode (time passes); a rewrite of a page the reader does not
   have before them returns 0 here: "the reader sees it when they open it
   again", and showPage removes only its own per-build report file if
   present. Which page that is the HUD writes into on-screen whenever the
   reader turns a page: to this model it can be any, so a rewrite may take
   either way *)
CodeRead(c) ==
    /\ pc[c] = "code"
    /\ \/ /\ Kind[c] = "rewrite"
          /\ Finish(c, 0)
          /\ rendered' = rendered \ {<<num[c], myBuild[c]>>}
       \/ /\ Goto(c, "wait")
          /\ UNCHANGED <<exitCode, rendered>>
    /\ UNCHANGED <<lostAck, staleAck, lock7, pages, current, record, renderedLatest, builds,
                   pageBuild, loaded, reported, num, shown, myBuild>>

(* waitForReport, 200 pauses of 50 ms: rendered/<buildId>.json (or rendered.json)
   matches (page == N, buildId == myBuild); removes its own per-build file *)
Confirmed(c) ==
    /\ pc[c] = "wait"
    /\ \E r \in VisibleReports :
         /\ Matches(c, r)
         /\ staleAck' = IF r[2] # myBuild[c] THEN staleAck \cup {c} ELSE staleAck
    /\ rendered' = rendered \ {<<num[c], myBuild[c]>>}
    /\ Finish(c, 0)
    /\ UNCHANGED <<lostAck, lock7, pages, current, record, renderedLatest, builds, pageBuild,
                   loaded, reported, num, shown, myBuild>>

(* After the loop it still is not: "page N written, but the panel did not
   confirm it rendered (HUD closed?)", exit 3. Ten seconds can run out at
   any moment relative to the other processes, so it may happen whenever
   no matching report is visible *)
TimedOut(c) ==
    /\ pc[c] = "wait"
    /\ ~\E r \in VisibleReports : Matches(c, r)
    /\ rendered' = rendered \ {<<num[c], myBuild[c]>>}
    /\ Finish(c, 3)
    /\ lostAck' = IF <<num[c], myBuild[c]>> \in reported THEN lostAck \cup {c} ELSE lostAck
    /\ UNCHANGED <<staleAck, lock7, pages, current, record, renderedLatest, builds, pageBuild,
                   loaded, reported, num, shown, myBuild>>

(* The user switched the Explainer off during the wait (issue 354): each look
   reads the switch after the reports, so that a press between the two is seen
   (issue 377), and the call ends at once with "page N is saved in the Record
   and is not on the screen", exit 78, also when a report of its page is
   there. It writes nothing: the page stays in
   the panel and in the record. The switch can go off at any moment of the
   wait. It claims nothing about a report, so it loses none (AckSound is
   about exit 3) *)
SwitchedOff(c) ==
    /\ pc[c] = "wait"
    /\ rendered' = rendered \ {<<num[c], myBuild[c]>>}
    /\ Finish(c, 78)
    /\ UNCHANGED <<lostAck, staleAck, lock7, pages, current, record, renderedLatest, builds, pageBuild,
                   loaded, reported, num, shown, myBuild>>

(* --clear: clearRecord (lock 8) *)
ClearRecord(c) ==
    /\ pc[c] = "clearRecord"
    /\ record' = {}
    /\ Goto(c, "clearIndex")
    /\ UNCHANGED <<lostAck, staleAck, lock7, pages, current, rendered, renderedLatest, builds,
                   pageBuild, loaded, reported, num, shown, myBuild, exitCode>>

(* --clear: emptyPanel: pages moved aside, the staged empty index renamed into place *)
ClearIndex(c) ==
    /\ pc[c] = "clearIndex"
    /\ pages' = {} /\ current' = 0
    /\ Goto(c, "clearRendered")
    /\ UNCHANGED <<lostAck, staleAck, lock7, record, rendered, renderedLatest, builds, pageBuild,
                   loaded, reported, num, shown, myBuild, exitCode>>

(* --clear: rendered.json removed (per-build files in rendered/ stay for
   in-flight waiters), lock 7 let go. The shared code cache survives when
   a Note links to code. Neither cache path touches the modeled state. *)
ClearRendered(c) ==
    /\ pc[c] = "clearRendered"
    /\ renderedLatest' = <<0, 0>>
    /\ lock7' = NoCall
    /\ Finish(c, 0)
    /\ UNCHANGED <<lostAck, staleAck, pages, current, record, rendered, builds, pageBuild,
                   loaded, reported, num, shown, myBuild>>

(* The panel loads a listed page: the one index.json names as current after
   a change, or any other the reader pages to *)
PanelLoads ==
    /\ \E p \in pages : loaded' = <<p, pageBuild[p]>>
    /\ UNCHANGED <<lostAck, staleAck, lock7, pages, current, record, rendered, renderedLatest,
                   builds, pageBuild, reported, pc, num, shown, myBuild, exitCode>>

(* The loaded page posts {type:'rendered', page: data.n, buildId: data.buildId};
   Explainer.swift atomically writes rendered/<buildId>.json and rendered.json *)
PanelReports ==
    /\ loaded # <<0, 0>>
    /\ rendered' = IF Variant = "shared-rendered" THEN rendered ELSE rendered \cup {loaded}
    /\ renderedLatest' = loaded
    /\ reported' = reported \cup {loaded}
    /\ loaded' = <<0, 0>>
    /\ UNCHANGED <<lostAck, staleAck, lock7, pages, current, record, builds, pageBuild,
                   pc, num, shown, myBuild, exitCode>>

Next ==
    \/ \E c \in Calls :
         \/ TakeLock(c) \/ LockBusy(c) \/ Number(c) \/ CancelPrepared(c) \/ UnlockEarly(c)
         \/ RmRendered(c) \/ Build(c) \/ Record(c) \/ Unlock(c)
         \/ CodeRead(c) \/ Confirmed(c) \/ TimedOut(c) \/ SwitchedOff(c)
         \/ ClearRecord(c) \/ ClearIndex(c) \/ ClearRendered(c)
    \/ PanelLoads \/ PanelReports

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* The properties, each in one sentence *)

(* A new page never takes a number the panel already lists, so it never
   overwrites another page in the panel or the record. *)
NoNumberCollision ==
    \A c \in Calls : (pc[c] = "build" /\ Kind[c] = "new") => num[c] \notin pages

(* Whenever no dw explain holds lock 7, the
   record holds exactly the pages the panel lists. *)
RecordMatchesPanel ==
    (lock7 = NoCall /\ \A c \in Calls : pc[c] \notin {"unlockEarly", "rmRendered", "build", "record"})
        => record = pages

(* dw explain says "the panel did not confirm it rendered" (exit 3) only
   when, by then, the panel has not reported this call's page. A panel that
   reports later than the wait is not a lost confirmation. *)
AckSound == lostAck = {}

(* When dw explain takes the panel's report as its page's confirmation (and
   prints that report's diagram errors), the report is of the version this
   call built, not of another version of the same page number. *)
AckFresh == staleAck = {}
=============================================================================
