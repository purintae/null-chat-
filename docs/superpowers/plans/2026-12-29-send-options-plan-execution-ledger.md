# Null[Chat] ส่งเงียบและตั้งเวลาส่ง — Execution Ledger

บันทึกการลงมือตาม[แผน](2026-12-29-send-options-plan.md) วันที่ 29 ธ.ค. 2569 แบบ Subagent ทีละ task
`Ruling` คือเรื่องที่ Claude ตัดสินแทน Jean ระหว่างทาง พร้อมสิ่งที่เสียถ้าตัดสินผิด `minor (deferred)` คือข้อเล็กที่เลื่อนไว้

Branch: claude/next-steps-eb2746. Baseline before Task 1: worker 459 pass, client 1569 pass, typecheck 0.

## Pre-flight scan
| Pair / task | Produces vs consumes | Found |
|---|---|---|
| T1 → T2 | SILENT, send.silent | match |
| T1, T3 | both edit chatroom.ts, userhub.ts, protocol.ts | sequential, no overlap |
| T1 → T4 | push helpers moved to test/worker/push-helpers.ts | T4 reuses them |
| T3 → T4 | hub RPCs, on.failed is a no-op until T4 | match |
| T3 → T5 | T5 adds a D1 account check at the top of run() | CONFLICT: T3 tests with made-up user ids would lose their rows. Ruling 1 |
| T2 → T7 | send(..., {silent}) | match |
| T6 → T7, T8 | schedule/reschedule/..., ScheduleOutcome | match; harness has no sentTexts mock: T6 adds it |
| T7 → T8 | T7 wires ScheduleSheet into Room, T8's useScheduledBar owns it | CONFLICT: written twice. Ruling 2 |
| T7, existing composer tests | new required Composer props | fixtures lack them. Ruling 3 |
| T8 → T9 | openList() | match; test file made in T8 |
| T1..T10 each alone | tests vs code vs files | consistent; no plan-mandated defects |

Ruling 1: T3's tests use real accounts (signup + befriend), never random user ids — T5's guard deletes rows of accounts D1 does not know — cost if wrong: T3 tests rewritten in T5.
Ruling 2: T7 makes src/client/components/room/useScheduleSheet.tsx holding the sheet's state and every outcome toast; T8's useScheduledBar takes its pick() — one owner for the sheet — cost if wrong: a small move.
Ruling 3: adding the new props to existing test fixtures is allowed; no existing assertion changes — cost if wrong: none.

## Tasks
Task 1: complete (commits cace802..420c435, review clean)
Task 1: ⚠️ resolved — "not a member" traces come from refusal tests in sync.test.ts/restore.test.ts that predate the branch.
Task 1: minor (deferred): routeSend's inline input type repeats ChatRoom.send's parameter type (userhub.ts ~608).
Task 2: Ruling: a message I unsent shows no silent mark — "แก้ไขแล้ว" beside it already goes the same way (`!deleted` in timeContent) and the spec's mark is about a message that is there — cost if wrong: one condition.
Ruling: subagents use the attribution trailer their own instructions give (the model that wrote the code), not the controller's.
Task 2: complete (commits 420c435..861e633, review clean)
Task 2: ⚠️ resolved — flags on events is asserted by Task 1's silent.test.ts; history and catch-up read the stored flags (toMessage, events payload). Full client suite runs again in Task 6 and Task 10.
Task 2: minor (deferred): silentSend.test.tsx reaches send/sendFiles by wrapping useRoomActions; Task 7 covers the same through the real menu.
Task 3: Ruling: the hub dying with a send in transit, then a cancel confirmed on "not here", then the old send landing — accepted, not closed. It needs the hub to die inside one RPC and that RPC to arrive after a new hub has started and asked; closing it means a written tombstone per cancelled id in the shared room. Cost if wrong: a cancelled message appears and the sender unsends it. Tell Jean in the final summary.
Task 3: Ruling: a PUT delivered after its DELETE is harmless in the only flow that does it (held id, Task 6): the room already has that id and refuses the copy.
Task 3: Ruling: no timeout on a room that hangs. ChatRoom.send does no I/O before it stores, and the platform fails calls to an object that is stuck — cost if wrong: that person's other messages wait for the platform to end the alarm.
Task 3 → Task 4: on.failed's activity insert must happen before its first await.
Task 3: ⚠️ resolved — send outliving its hub: accepted by the ruling above, goes to Jean in the final summary; on.failed order carried into Task 4's dispatch.
Task 3: minor (deferred): sendDue could stop waiting for a try that hangs and go on, leaving it in `running` (schedule.ts:238). Reviewer shows it is cheap; reconsider at the final review against the "no timeout" ruling.
Task 3: minor (deferred): `moves` never shrinks while the hub lives (schedule.ts:71); a one-line comment.
Task 3: fix round 1/5 (1 addressed, 0 open — stale put undoing newer commands; commits 72146d0..9a3cd22)
Task 3: complete (commits 861e633..9a3cd22, review clean)
Task 3: minor (deferred): a newer put answered `sent` is not recorded in `answered` (schedule.ts:156).
Task 3 → Task 4: Ruling: the HTTP layer refuses a message id that is not a UUID (400 invalid) before it reaches the hub, which bounds `answered`/`tries` too — cost if wrong: one check.
Task 4: note — an old open tab may count schedule.failed in its badge with no row to show, as admin.storage already does; accepted (spec 10 relies on SHOWN skipping it). Push path is routed in Task 9.
Task 4: complete (commits 9a3cd22..6e606ab, review clean)
Task 4: ⚠️ resolved — /r/<id>/scheduled and the shown row are Task 9; everything ships in one release (spec 12).
Task 4: minor (deferred): room_members read is outside the try in http/scheduled.ts:31-33, so a D1 failure is a 500 without no-store.
Task 4: minor (deferred): requireSession named per route though /rooms/* covers it; session read twice (files.ts does the same).
Task 5: Ruling: settleRestore runs after the same_instance/armed guards (a hub that was never restored must keep its messages) — the plan only said "before the push subscription check" — cost if wrong: none seen.
Task 5: Ruling: commands on a `failed` row ask the room first (a held row may have been sent); 503 while it is out of reach — follows spec rule 5's promise; the client already handles 503 — cost if wrong: one more RPC.
Task 5: Ruling: a cancel of a `waiting` row between a hub's restart and afterRestore acts at once — accepted: a window of seconds in an operator's restore, nothing is sent, and the sender sees the message in the room.
Task 5: Ruling (replaces the "cancel between restart and afterRestore" one above): writes to the schedule are refused with 503 `unavailable` while the hub is marked as restoring — the window lasts until the operator finishes, not seconds, and a put accepted then would be held without a word. Spec rule 5's "waiting acts at once" is about a hub in service. Costs one column in a read the route already does.
Task 5: Ruling: the bold runbook rule from the plan is wrong for answers that armed nothing; limit it to 502, already_armed, no answer, and `marked: true`.
Task 5: minor (deferred): runbook steps 5 and the undo line should say the leftover-mark check must be empty before a D1 rollback (restore.md:276, :328).
Task 5: minor (deferred): a closed account's held rows can stay for good after its hub is restored; settleRestore could ask account() and clear() (schedule.ts:240-256).
Task 5: minor (deferred): a try in flight repeats its send after clear(); check on.revoked() before each repeat (schedule.ts:371-384).
Task 5: minor (deferred): two apply calls at once can remove a live mark (restore.ts:323-332); the runbook forbids repeating apply.
Task 5: minor (deferred): no test has a sendNow or cancel in flight across settleRestore.
Task 5: minor (deferred): unwrapped comment restore.ts:282.
Task 5: fix round 1/5 (2 addressed, 0 open — commands while restoring, runbook rule; commits ce73988..c34eb92)
Task 5: complete (commits 6e606ab..c34eb92, review clean); spec updated to match by the controller.
Task 5: minor (deferred): runbook "no answer" row (restore.md:87) should point to line 110's cost of a made-up instance.
Task 5: minor (deferred): no test for a D1 failure inside ready() then recovery, nor two first reads out of order (schedule.ts:332).
Task 5 → Task 6: a full D1 outage is a plain 500 from requireSession; the client treats every 5xx like 503.
Task 6: Ruling: the held id is reused by a normal send only when the words are the very same text and there are no files. Changed words or files go under a new id, and the scheduled copy is taken back, again on each load until it is gone — reusing the id could make the room keep the old words and drop the new ones without a word, and a lost message is worse than a visible extra row in the waiting list. A6 (same words, one message) still holds. Spec section 3 to be updated by the controller. Cost if wrong: a leftover scheduled row the sender can see and cancel.
Task 6: Ruling: Room.tsx edited for loading, hard-coded short weekday names (ICU gives "พุธ"), id kept after a list-decided `failed` — all fine.
Task 6: Ruling (review finding 3, against my own held-id ruling): once a loaded list has shown the held row with its text and time, the sender has seen that it is scheduled; a later send of other words or files leaves it alone and just lets go of the id. A send of the same words still reuses the id and takes the schedule back. Cost if wrong: both messages arrive, and both were visible to the sender.
Task 6: minor (deferred): a list dropped as out of date is not asked for again (useScheduled.ts:88).
Task 6: minor (deferred): a 404 after sign-out still sends two requests (useScheduled.ts:231-236).
Task 6: fix round 1/5 (3 addressed, 1 ruled in — scheduling other words over a seen message; commits 134404c..d582767)
Task 6: Ruling: ruled in. Scheduling other words when the held message was seen waiting takes a new id, as a send does; and a row the user edits or sends from the list is no longer one to take back. Same rule as finding 3: nothing the sender has seen waiting goes away without their doing.
Task 6: minor (deferred): two lost tries with different words, offline past the time, then send of the second words → a second copy (useScheduled.ts:184,193).
Task 6: minor (deferred): a 400 on a retry lets go of an id whose earlier try may have been stored (useScheduled.ts:237-241).
Task 6: Ruling: a held row that was seen and later shows other words was edited on purpose; the held id is let go without a take-back. A change of time alone keeps it. Cost if wrong: two different messages, both visible to the sender.
Task 6: fix round 2/5 (3 addressed, 0 open as decided; three more paths to the same harm observed; commits d582767..a66afd9)
Task 6: Ruling (replaces the `seen` rules): stop patching paths. The held id exists only while nobody knows whether the schedule got through. Any loaded list that has the id, or the room having its message, answers that: the schedule worked. Then the id is let go, nothing is taken back, and the field is emptied if it still holds those words — as if the first answer had come. `seen` and the edited-row rule go away. Why: the review keeps finding paths because an id outlives its question. Cost if wrong: a field the sender still wanted is emptied, with its words visible in the waiting list or the room.
Task 6: Ruling: scheduling other words while the fate is unknown also takes a new id and takes the old one back, so a held id only ever stands for one text. `mixed` goes away, and with it the deferred minor about two lost tries.
Task 6 → Task 7: the composer must act on the settled signal: empty the field if it still holds those words, then acknowledge it.
Task 6: Ruling: a second try of the same words for another time that ends `failed` keeps the id (so trying again replaces, not doubles); if a later list then settles it, the field is emptied and the message is visible in the waiting list at the time it has. Accepted: nothing lost, nothing doubled.
Task 6 → Task 7: when settledSchedule empties the field, close the time sheet too if it is open for those words.
Task 6: fix round 3/5 (rule rewritten and holds, 0 open; commits a66afd9..c9cd815)
Task 6: complete (commits 18bcad9..c9cd815, review clean)
Task 6: minor (deferred): `keep` should also let go of the held id, so a row the sender moved inside the 10 s window is not taken back (useScheduled.ts:278-281, 333; one line).
Task 6: minor (deferred): no end-to-end test for `failed` with the row at another time, then settled by a later list.
Task 6: accepted limit: lost answer + edit on another device + that edit going out, all while this device is offline, then the old words sent: they go under the same id and are dropped. Several independent rare events.
Task 6 → Task 7: an outcome can contradict the signal (M2): look at settledSchedule before a failed/unknown toast.
Task 7: Ruling: 409 `sent` for a schedule empties the field and closes the sheet with "ข้อความนี้ส่งไปแล้ว" — an id now stands for one text, so those very words are in the room; the plan's "keeps the words" would invite a second copy.
Task 7: note — implementer's rare case (leave, return before the answer, same words scheduled again, first succeeds, second lost → sheet over an empty field) goes to the reviewer as part of the report.
Task 7: note — shell tests time out when the CPU is busy, on c9cd815 too; run suites one at a time.
Task 7: Ruling: the menu open/close logic shared by AnchorMenu and MessageMenu moves into one hook that both use; the plan's "do not edit MessageMenu" was about not restyling or restructuring it, and its own tests guard the move. Cost if wrong: a small revert.
Task 7: ⚠️ iPhone/Android items go to Task 10 (iOS Simulator) and to Jean's own phone.
Task 7 → Task 8: Ruling: messages that arrive while the time sheet or the waiting list covers the room are not read; expose `covering` as usePinnedBar does and add it to Room's `covered` (review minor 3).
Task 7: minor (deferred): a cancelled touch leaves finger.current set, and Tab to the send button is thrown back (SendOptions.tsx:76, 88).
Task 7: minor (deferred): the context-menu key opens the menu on itself, not its first item, and focus returns to the field (SendOptions.tsx:72, 106).
Task 7: minor (deferred): rare leftover sheet over an empty field; close it when the draft it was opened for was cleared.
Task 7: minor (deferred): ScheduleSheet.tsx:14-18 comment about seconds; rows dimmed while busy lack aria-disabled (:82).
Task 7: minor (deferred, in Task 6's file): between a settle and the emptied field being drawn, a press sends the same words under a new id (useScheduled.ts); heldId/schedule could still answer with the unacknowledged settled id for those words.
Task 7: fix round 1/5 (2 addressed, 0 open; commits 82432a6..5fe7ecf)
Task 7: complete (commits c9cd815..5fe7ecf, review clean)
Task 8: Ruling: "คัดลอก" stays in the full menu of a waiting message (useful before a cancel, and the offline and closed menus have it); the controller adds it to the spec's table.
Task 8: Ruling: after "ส่งเลย" succeeds the room shows its end, as after an ordinary send — the sender asked for it and wants to see it. A message going out by itself at its time never moves the reader. Cost if wrong: one line.
Task 8 → Task 9: openList() does nothing until the items are loaded; Task 9 waits for them.
Task 8: minor (deferred): a late second press on "บันทึก" after the mode ended sends the draft (edits of sent messages already do).
Task 8: ⚠️ keyboard on iPhone during "แก้ข้อความ" and a save → Task 10. Screen-reader name "ตัวเลือกข้อความที่รอส่ง" accepted as a draft word like the rest.
Task 8: Ruling: the guard after an edit ends covers ordinary edits too — the same press sends the same unfinished draft today; it is one place and one rule.
Task 8: minor (deferred): a late "ส่งเลย" answer closes a search opened meanwhile (Room.tsx:474-475).
Task 8: minor (deferred): "ส่งไม่ได้ในตอนนี้" / "ยังยกเลิกไม่ได้" although the room already has the message, when answer and list are both lost (useScheduledBar.tsx:153).
Task 8: minor (deferred): saving again after a lost save sends an edit with the same text (useScheduledBar.tsx:129, Room.tsx:938).
Task 8: minor (deferred): the time over the composer does not follow the clock (ComposerBar.tsx:22).
Task 8: minor (deferred): useScheduledBar.tsx does several jobs; the edit part could be its own hook.
Task 8: minor (deferred): no test fails without the menu's container (ScheduledSheet.tsx:176).
Task 8: fix round 1/5 (1 addressed, 0 open — press after saving; commits 6e00377..a3d7319)
Task 8: complete (commits 5fe7ecf..a3d7319, review clean)
Task 8: minor (deferred): a held Enter with the focus on the send button still repeats after the 500 ms (Composer.tsx:248).
Task 8: minor (deferred): choosing "ตอบกลับ" during an edit also starts the wait (Composer.tsx:110).
Task 8: minor (deferred): `early` can stay true after an aborted press, swallowing one later click without a pointerdown (SendOptions.tsx:423-424).
Task 9: complete (commits a3d7319..a80f967, review clean)
Task 9: ⚠️ a real push tap on a phone → Jean, on Dev.
Task 9: minor (deferred): one test pins "a row press on a room already on screen does nothing", the opposite of the decision, though no user can reach it (scheduledBar.test.tsx ~1052).
Task 9: minor (deferred): a pending open is dropped when the room remounts: friend page and back, or a resize across 800 px (Room.tsx ~582-592).
Task 9: minor (deferred): the pending open does not wait for the password sheet or the composer's menus (Room.tsx ~677).
Task 9: minor (deferred): no test mounts the app straight on /r/<id>/scheduled.
Task 9: minor (deferred): Room.tsx grew; arrival mark, listDue and askForList could be a hook beside useScheduledBar.
Task 10: complete (commit 4eb3684, documents only; A1–A14, A17 seen to hold, A15–A16 by named tests; five faults → final fix wave)
Task 10: Ruling: fault 1 (sheets open at their end), fault 3 (a row's menu leaves a low window) and fault 5 (big text cuts the time) are fixed in the final wave.
Task 10: Ruling: fault 2 — when a schedule succeeds and the bar is not on screen (short screen, field focused: every iPhone with the keyboard up), a toast says "ตั้งเวลาส่งวันนี้ 20:00 แล้ว" with the time label. Where the bar shows, nothing is added. Spec 3/4 left the sender without a sign; tell Jean, it is a draft word like the rest. Cost if wrong: one toast.
Task 10: Ruling: fault 5 — the two bars wrap to a second line at large text instead of cutting the time off; one line stays the rule at normal size.
Task 10: Ruling: fault 4 (field behind the bar over the iOS keyboard, 1 in 6 in the simulator) is looked into in the wave, with a time limit; if the cause is not found it goes to Jean's phone as an open point.
Final review (opus, cace802..4eb3684): with fixes. 1 Important (restart while unknown → two messages), 3 Minor, fault causes found.
Final: Ruling: the held id AND its words are kept on the device while the fate is unknown — the reviewer said the id alone is enough, but the draft can change before the restart and an id must never carry other words. The one exception to "waiting text never in IndexedDB". Cost if wrong: a few words kept until the next list load.
Final: Ruling (replaces the Task 10 one on fault 2): the success toast always shows when the composer's words were scheduled — at that moment the bar is still there, so "only when it is hidden" can not be decided right; it also tells screen readers. Cost if wrong: one toast too many on a computer.
Final: Ruling: findings 2 and 3 and the small ones B3–B6 go in the same wave; the rest of the deferred minors stay deferred as the reviewer triaged them.
Final: accepted: each command costs the writer's device one extra list request (finding 4) — fine at this scale.
Final: dropped by the reviewer as no longer true or not worth it: routeSend type, silentSend wrapping, `answered` size, put answered `sent`, room_members read (already inside the try), 404 after sign-out, two lost tries, 400 on a retry, late press on save (fixed), wrong toast when both are lost, composer time vs clock, reply during an edit, unwrapped comment.
Final: fix wave done (4eb3684..17a144e): A1–A6, B1–B6; C1 not reproduced in 15 tries, nothing changed, open for Jean's phone.
Final: Ruling: ids to take back are not kept across a restart — the old words are then in the bar where the sender can cancel them, while a remembered cancel could remove a row edited on another device without a word. Same principle as Task 6. Cost if wrong: the old words also go out, visibly.
Final: Ruling: after a rollback an older app does not show a draft with a held id beside it — accepted; it needs a rollback inside the minutes a fate is unknown.
Final: note — MessageMenu leaves a low window too (667 × 375), as it did before this branch.
Final re-review (opus, 4eb3684..17a144e): ready to merge. All items addressed, no Critical/Important.
Final: minor (deferred): a row edited on another device can be cancelled silently after a lost answer, a restart, and a send before the list loads; compare the row's text before cancelling (useScheduled.ts:84, 258-267).
Final: minor (deferred): B4 can dismiss a later toast under the same id (useScheduleSheet.tsx:92, 103).
