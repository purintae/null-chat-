# SDD ledger — plan: docs/superpowers/plans/2026-12-12-null-chat-plan-2.md

> บันทึกการลงมือของแผน 2 (รูปแบบเดียวกับ ledger ของแผน 1 และแผน UI)
> - บรรทัด `R<n>` และ `Ruling` คือการตัดสินใจที่ Claude ทำแทน Jean ระหว่างลงมือ
> - บรรทัด `minor (deferred)` คือรายการที่เลื่อนไปเก็บใน final review หรือ task หลัง
> - ไฟล์นี้คือ ledger ตัวจริง (`.superpowers/sdd/2026-12-12-null-chat-plan-2/progress.md` เป็น symlink มาที่นี่)

Spec: docs/superpowers/specs/2026-12-11-null-chat-v1-design.md (binding, ข้อ 6, 7.1, 7.3–7.6, 8, 13) + docs/superpowers/specs/2026-12-11-null-chat-ui-design.md (binding for UI). The plan's "การตัดสินใจของแผน 2" and "Global Constraints" bind too.
Branch: `claude/plan-2-64c0d9` (worktree `plan-2-64c0d9`, cut from main @ d090020). Never commit to main. Deploys: dev only, run by the controller. Prod deploy / prod D1 write / restore only with Jean's approval in chat (Task 19 needs two).
Baseline (d090020): typecheck OK, worker 160/160, client 483/483.

## Dev test accounts (dev only — never prod, never Jean's)

| username | created | used for |
|---|---|---|
| `spike-2adffm` ("Spike Test") | 2026-12-12 02:2xZ by the spike agent | Tasks 1–2 spike routes on dev |

## Pre-flight scan (2026-12-12)

| Pair / task | Produces → consumes | Finding |
|---|---|---|
| T1 → T20 | `PREVIEW_MAX_HTML_BYTES`, "parse in ChatRoom DO" | OK; T1's 18/20 rule cannot be met if 4 of the 20 URLs are PDF/404 (no og:title at any size) → R9 |
| T1, T2, T3 (spikes) ↔ T5–T8 | T1/T2 add temp routes to `index.ts` + `chatroom.ts`; T3 adds a temp client route; T5–T8 edit the same files | parallel work on one tree would collide → R1 |
| T2 ↔ T5 | both edit `wrangler.jsonc` (`r2_buckets` vs `triggers.crons`, dev + `env.production`) | sequential commits; controller lands T2's change after T5 → R1 |
| T2 → T13, T17, T20, T22 | `FILES: R2Bucket`, buckets `null-chat-dev-files` / `null-chat-files` | OK |
| T2 Step 4 ↔ T3 Step 2 | both need Jean's iPhone | one sitting → R5 |
| T3 → T14, T16 | resize method, viewer back behaviour | OK |
| T4 → T12, T15, T16, T21, T22 (+T23) | P1–P12 node ids + Jean's verdicts | P12 (draft badge) is used by T23, which the gate list omits → R10 |
| T5 ↔ T7 | both edit `More.tsx`; T7 swaps `now` for `serverNow()` in `otherDeviceCount` | sequential (plan says so) |
| T5 → T13 | `CleanupReport.orphanUploads` stays 0 until T13 wires it | OK |
| T5, T6, T7, T8, T10, T13, T17 | all edit `userhub.ts` | sequential implementers |
| T6 → T10, T22 | `peersById`, `UserHub.presenceOf` | OK; T22 extends `peersById` with `avatarId` |
| T7 → T5 | `serverNow()` replaces `Date.now()` in `otherDeviceCount` caller | OK |
| T7 (protocol) ↔ T10, T13, T17, T20 | `ServerMsg` / `Message` additions in `protocol.ts` | additive, sequential |
| T8 (migration 0003) | `INSERT … SELECT blocked_by …` into `user_blocks(blocker_id NOT NULL)` | a `blocked` row with NULL `blocked_by` would abort the migration on prod → R11 |
| T9 → T10 → T11 → T12 | `buildPushRequest` → push RPC/HTTP → SW + client helpers → screen | ordered (plan says so) |
| T10 ↔ T6 | `onRoomEvent` vs `presenceOf` cache in hub | OK, different keys |
| T13 → T14 → T15 → T16 | attachments HTTP → client upload/outbox → bubbles → viewer | ordered |
| T13 → T17 | `deleteAttachments`, `messages.attachments` column | T17 after T13 (plan says so) |
| T17 → T19 | restore routes + runbook | OK; T19 is gated on two approvals |
| T23 ↔ T15 | `AttachmentBubble.tsx` thumbs from IDB | sequential |
| T24 ↔ T11 | `sw.ts` / `handlers.ts` | additive |
| T25 ↔ T11 | `check-dist.mjs` (sw.js check, then JS budget) | additive |
| T1 self | test URLs vs decision rule | → R9 |
| T2 self | Step 1 asks Jean to enable R2, but `wrangler r2 bucket list` already succeeds (2026-12-12) | → R8 |
| T2 self | Step 4 video seek needs Jean's iPhone to GET the blob without a dev account | → R3 |
| T3 self | spike page must open without a dev account (dev was wiped 2026-12-12) | client route outside the signed-in shell, as `/__spike/glass` did in the UI plan |
| T4 self | frames, checks, record | OK |
| T5 self | tests vs code vs files | OK; `revoked:<id>` already stores the revoke time (userhub.ts:553), so the 400-day prune can read it |
| T6 self | tests vs code | OK |
| T7 self | "first frame after upgrade is clock" | OK; the hub sends nothing on upgrade today (userhub.ts:301–333) |
| T8 self | tests vs Step 3 | OK |
| T9–T26 self | tests vs code vs files | OK at plan level; re-checked when each task is briefed |

## Rulings

- R1: Spikes (Tasks 1–3) run their temporary code in a separate scratch worktree off this branch, never in `plan-2-64c0d9`. The controller deploys dev from it, and only the spike docs plus Task 2's permanent `wrangler.jsonc` `r2_buckets` change are cherry-picked onto `claude/plan-2-64c0d9` (after Task 5's `triggers.crons` commit). — The spike code is deleted at the end of each spike and touches `index.ts` / `chatroom.ts`, which the Task 5–8 implementer edits at the same time; SDD forbids two writers on one tree. — Cost if wrong: one extra worktree and a cherry-pick.
- R2: One spike agent writes the spike code and runs the measurements for Tasks 1–3; the controller does every dev deploy and both `r2 bucket create` calls. — Implementers never deploy (Global Constraints). — Cost: a few round trips.
- R3: Spike routes that act (`/api/_spike/preview`, `PUT /api/_spike/blob`) sit behind the existing session middleware with a dev test account; `GET /api/_spike/blob` is open for keys under `spike/` only, so Jean's iPhone can play the test video without a dev account. — An open `?url=` fetcher on a public workers.dev URL is an SSRF/open proxy for as long as the spike runs; a read-only test object is harmless. — Cost: one dev account.
- R4: Task 4 (Figma) runs in parallel with Tasks 1–3 and 5–8 in its own design agent (most capable model); it writes only to Figma, and the controller writes "ผลออกแบบ (Task 4)" into the plan after Jean decides. — The plan allows T4 alongside T1–3 and T5–11; it touches no repo file until Step 4. — Cost: none.
- R5: Jean's device checks for Task 2 Step 4 (video seek) and Task 3 Step 2 (six iPhone items) are asked in one sitting once the spike build is on dev; the 30-second MP4 is generated locally with ffmpeg (no download). — R9 of the UI plan: real-device items go to Jean. — Cost: none.
- R6: CPU for Task 1: GraphQL `workersInvocationsAdaptive` quantiles per time window (each variant × size runs in its own window), as in `2026-12-cpu-pbkdf2.md`; per-request `cpuTime` from `wrangler tail --format json` is a supplement if Cloudflare reports it. DO CPU (variant B) is reported as available (sum/count or tail), since the decision only needs "no 1102 in the DO". — The plan names the GraphQL method; it cannot split variants except by time. — Cost: a coarser number for B.
- R7: The controller creates both buckets (`null-chat-dev-files`, `null-chat-files`). Creating the empty prod bucket is in the approved plan and writes no prod data, deploys nothing, and binds nothing live until Task 19. — Cost: an empty bucket.
- R8: R2 already answers `wrangler r2 bucket list` without error 10042 (2026-12-12), so Jean has enabled it; Task 2 Step 1 asks her what the enable page asked for (payment method or not) instead of asking her to enable it, and the controller reads today's free quota from the Cloudflare R2 pricing page. — Cost: none.
- R9: Task 1's size rule is read as "the smallest size that still gets og:title for at least 90 % (18/20) of the URLs that have og:title at 1 MB". — The plan's own URL list includes PDF, 404 and the Facebook login page, which have no og:title at any size, so a literal 18/20 could be unreachable and the rule would pick nothing. — Cost if wrong: the cap could sit one step lower than intended; it is one constant.
- R10: Task 23 also waits for Jean's verdict on Figma P12 (draft badge), though the plan's gate list names only 12, 15, 16, 21, 22. — P12 is the design T23 builds. — Cost: none (T4 lands long before T23).
- R11: Migration 0003 copies only `blocked` rows whose `blocked_by IS NOT NULL`. — `user_blocks.blocker_id` is NOT NULL; a single NULL would fail the INSERT and abort the migration on prod. Prod and dev hold no such row today, so nothing is lost. — Cost: none.
- R12: Order: Task 5 → 6 → 7 → 8 in this worktree, one implementer at a time, while the spike agent (own worktree) and the Figma agent (no repo files) run in parallel. — Plan's "หมายเหตุสำหรับคนทำ". — Cost: none.

## Progress

- Controller: buckets `null-chat-dev-files` and `null-chat-files` created 2026-12-12 02:13Z (R7). R2 free tier read from the pricing page (workspace `r2-pricing.md`).
- Task 5: implementer dispatched (base f6fef94, sonnet).
- Tasks 1–3: spike agent dispatched in scratch worktree `claude/plan-2-spikes` @ f6fef94 (sonnet, R1/R2); phases A code → controller deploys dev → B measure → Jean's iPhone check → C write-up.
- Task 4: design agent dispatched (opus, R4), Figma only.
- Task 5: implementer DONE_WITH_CONCERNS, commit 807acb3 (base f6fef94). Worker 164, client 485, build OK. Decisions: `revokedAll` key kept (it marks a disabled/deleted account); idle revoke = one D1 batch `UPDATE … RETURNING` + one `kickSessions` per affected user; More.tsx passes `otherDeviceCount(...) + 1` so `logoutAsk` is unchanged. Review dispatched.
- minor (deferred, pre-existing): worker suite prints two "uncaught exception" lines from ChatRoom (`no such table: members`, `not a member`); present in the d090020 baseline too.
- Task 5: complete (commits f6fef94..807acb3, review clean). ⚠️ "cron registers on deploy" → checked at the next dev deploy from this branch (the spike deploy is based on f6fef94, before Task 5).
- Task 5: minor (deferred): `cron.ts:162` copies the per-user id array on each row (O(n²), tiny sets); unbounded DELETEs have no row cap; no log line when kicked users exceed the ~49 subrequest budget; `pruneOldRevocations` scans all `revoked:` keys on every socket accept; cron string repeated in both envs (config not inherited).
- Task 6: implementer dispatched (base 850cfbd, sonnet).
- Tasks 1–3: Phase A done (spike code in scratch worktree, uncommitted). Controller deployed dev from it: version 86cb2c81 (FILES → null-chat-dev-files); smoke /api/health ok, /__spike/media 200, preview 401 unsigned. Phase B (measure) started.
- Task 2 Step 1: Jean says the R2 enable page asked for a payment method and she added a card (2026-12-12).
- Task 6: implementer DONE_WITH_CONCERNS, commit 6a42603 (base 850cfbd); worker 170, client 485. Concern = stale `online:<id>` cache after unfriend → re-friend (and ex-friends never evicted) → correctness, sent back before review (handling-reports).
- Task 6: fix before review → commit 939fef5 `forgetPresence` called from makeFriends/blockUser/unfriend on both hubs + re-friend test. Review dispatched (850cfbd..939fef5). Task 7 implementer dispatched.
- Task 6: review → spec ✅, quality Approved with 1 Important: presence cache is event-sourced from best-effort `online` deliveries with no TTL/repair, so one lost delivery leaves a wrong dot until the friend's next transition. Fix round 1 queued until the Task 7 implementer finishes (no parallel implementers).
- Ruling R13: presence cache entries carry the time they were written; a hit older than `PRESENCE_CACHE_TTL_MS` = 5 min re-asks that friend's hub once and refreshes. — The plan asks for "ask once then store" but not for staleness; spec 7.2 defines online as "has at least one socket now", so a bounded staleness is the smallest change that keeps the N+1 fix (≤ 1 re-ask per friend per 5 min). — Cost if wrong: a few extra DO calls on /api/rooms after idle periods.
- Task 6: minor (deferred): `rooms.ts:365` `peersById` outside the per-room try → a D1 error now 500s all of /api/rooms (before: dropped one room); delivery/`forgetPresence` race can re-create a stale entry (corrected by TTL after R13); `online` deliveries stored from any sender relies on the sender fanning out to friends only (comment); no test for the block path of `forgetPresence` or for listFriends skipping non-friends; `directPeers`/`friendPeers` two flatMaps over the same conditions.
- Task 7: implementer DONE_WITH_CONCERNS, commit 92c59f7 (base f142a21); worker 172, client 495, build OK. Concerns: TDD partly followed (most new tests never seen RED); Date header read in `api.ts` (every GET /api/me) instead of `session.tsx`; header samples ranked by RTT + 1000 ms resolution. Review dispatched. Task 6 fix round 1 dispatched (resume implementer).
- Task 7: review → spec ✅, quality Approved, no Critical/Important. ⚠️ "Date header from a stale cache" resolved by controller: API responses carry no validators/freshness (only assets.ts sets Cache-Control), and there is no SW fetch handler until Task 24, which keeps `/api/*` network-only → not a gap.
- Task 7: complete (commits f142a21..92c59f7, review clean).
- Task 7: minor (deferred): no skewed-clock test per call site (Waiting expiry, Devices, More, LoginApprovalDialog); best sample never ages out if the device clock is stepped mid-session; `activityTime` mixes serverNow() with device-timezone day keys; `api.ts` special-cases GET /me inside generic `call`; "does not replace a better socket sample" test uses error 0 (weak).
- Task 6: fix round 1 → commit 2bdcade (`{online, at}` entries, 5-min TTL re-ask, old-shape entries stale, failed re-ask keeps old value). Scoped re-review dispatched (2bdcade^..2bdcade). Task 8 implementer dispatched.
- Task 6: fix round 1/5 (1 addressed, 0 open — presence cache TTL/repair; commits 8db9e94..2bdcade).
- Task 6: complete (commits 850cfbd..2bdcade, review clean after 1 fix round).
- Task 6: minor (deferred): an unreachable friend hub is re-asked on every `presenceOf` call (no back-off); no direct test for the delivery-vs-ask race or the failed-ask fallback.
- Task 8: implementer DONE, commit fe2a2a1 (base 929c167); worker 178, client 495; 0003 applied locally. Extras beyond brief: rooms.ts `blockedByMe` reads user_blocks; admin user delete also deletes that user's user_blocks rows; health index list; setup.ts clears user_blocks; friends.test 'blocked user cannot take over' updated. Review dispatched (opus: migration runs on prod).
- Tasks 1–3: Phase B (measure) done. First T1 run 02:18:29–02:21:48Z was all 401 (bad cookie) — ignore that window. Valid windows A/B × 128k/512k/1m 02:22:29–02:27:55Z, 360 × 200, 2 upstream timeouts. Tail CPU (ms P50/P90/P99): A 128k 2/3/4, 512k 3/6/7, 1m 4/12/18; B (Worker event only) ≤ 1/1/5. og:title: 13/20 URLs have it at 1 MB, all 13 also at 128 KB → R9 gives `PREVIEW_MAX_HTML_BYTES` = 128 KB. SSRF probes (127.0.0.1, 169.254.169.254, [::1]) → 403 Cloudflare 1003, nothing leaked. T2: 3 × 95 MB PUT streamed 200 in 25–37 s, no 1102/memory error, bytes match; **101 MB was NOT cut at the edge (200)** → the Worker must enforce `FILE_MAX_BYTES` itself (Task 13 already tests "blob over FILE_MAX_BYTES … → 413 and nothing stays in R2"). MP4 for Jean: /api/_spike/blob/spike/spike30.mp4 (206 Range OK).
- Task 3 Step 2 (Jean, iPhone Safari, 2026-12-12): 48 MP camera photo resizes without hanging and orientation is right = ผ่าน · HEIC from the library arrives as `image/jpeg` · video poster from a library video: "timeout 10s" (spike's poster extraction failed on iOS) · R2 video seek question skipped (not answered). → spike agent fixes the poster method, controller redeploys, Jean re-checks poster + R2 seek + the viewer items (pinch-zoom, edge swipe, save) in one sitting.
- Task 8: review (opus) → spec ✅ (brief's "204" for block is wrong — endpoint has always returned 200 {}; test asserts 200), quality Needs fixes. Important: (1) backfill still skips old pending requests when the log is full (userhub.ts:221), contradicting the new "never drop an unresolved friend.request" rule; (2) friends.test "blocked user cannot take over" lost its guard on a non-owner lifting their own block.
- Ruling R14: Task 8's fix round also adds `AND blocked_by IN (user_a, user_b)` to migration 0003's copy (review Minor 3). — 0003 runs on prod at Task 19, before the end-of-plan whole-branch review, so a migration minor cannot wait for it; the guard only skips rows that would insert a bogus block or abort on a duplicate key. — Cost: none.
- Task 8: minor (deferred): `unblockUser` can return 404 after deleting the relationship when no user_blocks row exists (upsert and addUserBlock are separate statements); blockUser "other side already blocked" branch races a concurrent unblock (Bob lists Alice blocked but no blocked relationship); unresolved friend.request rows from hidden requesters are never pruned (bounded by distinct requesters); no test for admin-delete cleanup of user_blocks; activityAdd doc comment hard to parse; listFriends two sequential D1 round trips + fetches blocked rows to discard; listFriends incoming still lists disabled requesters (Activity hides them) → branch review.
- Task 19 note: 0003 needs to be applied before the new Worker goes live (new code reads user_blocks); blocks placed by the old Worker between migrate and deploy would not reach user_blocks — keep migrate → deploy back to back (Jean is the only prod user).
- Tasks 1: GraphQL cross-check (controller) agrees with tail: A 1 MB P90/P99 11.9/18.6 ms (> 10 ms Worker budget); A 128 KB 2.6/3.6/4.5; DO avg 2.2/3.8/4.9 ms per call at 128K/512K/1M, 0 errors. Saved to workspace t1-graphql.md for the spike doc.
- Task 8: fix round 1 → commit b3b4ddf (backfill keeps open requests; friends.test non-owner unblock guard; R14 migration guard + test). Local wrangler state already had the earlier 0003 (differs only for out-of-pair rows; none locally). Scoped re-review dispatched. Spike poster fix redeployed to dev (version 800cc937).
- Task 8: fix round 1/5 (2 addressed + R14, 0 open — backfill skip; non-owner unblock guard; migration out-of-pair guard; commits fe2a2a1..b3b4ddf).
- Task 8: complete (commits 929c167..b3b4ddf, review clean after 1 fix round).
- Task 3 Step 2 round 2 (Jean, iPhone Safari, dev 800cc937, screenshot 09:43): library video `IMG_1023.mov` (`video/quicktime`, 10.5 MB) → duration 8.22 s, poster in 222 ms via method 1 (`load()` → loadedmetadata → currentTime=0.1 → seeked → draw), attached + muted + playsinline. R2 test MP4 loads and plays (seen at 00:01/−00:28); mid-clip seek not confirmed by Jean (Range 206 verified with curl).
- Ruling R15: Task 3 Step 2 items 4–6 (pinch-zoom vs page zoom in the viewer, left-edge swipe, share sheet "บันทึกรูปภาพ") and the R2 mid-clip seek were not answered in the spike sittings and are not re-asked; they roll into Jean's Task 18 device walk, whose checklist already has "viewer: ซูม ปัด บันทึกรูป เล่นวิดีโอ และปิดด้วยการปัดหรือปุ่มได้". The spike doc records what is already known (hub gotcha: in the home-screen app an edge swipe fires `popstate`, in Safari the page reloads), so Task 16 keeps the plan's design (viewer is a layer on the nav stack, back closes it). Before Task 16 is dispatched the controller checks pinch-zoom and edge swipe in the iOS Simulator (standalone), as the UI plan did (its R14). — Cost if wrong: a fix round on Task 16 after Task 18.
- Tasks 1–3: Phase C done on `claude/plan-2-spikes` (ff7f3bb, 796bfd7, f24d757); temp code removed, five spike objects deleted from `null-chat-dev-files`. Cherry-picked clean onto this branch as e0f9c78 `docs: link preview cpu spike`, 357348a `chore: r2 buckets and spike notes`, 4809e8d `docs: images and viewer spike`. Gate on the merged branch: typecheck OK, worker 178, client 495, build OK. Review dispatched (dcac4a9..4809e8d).
- Controller: dev D1 `null-chat-dev` migrated (0003 applied). Dev redeployed from this branch without spike code: version dd058bf8, `schedule: 17 20 * * *` registered (resolves Task 5's ⚠️), FILES → null-chat-dev-files; /api/health ok, /api/_spike/* 404, /api/me 401 unsigned.
- Tasks 1–3: review → T1 ✅, T3 ✅, T2 ❌ (gap), quality Needs fixes. Important: (1) r2.md has no CPU figure for the 95 MB uploads (brief asks CPU/memory/time); (2) images-viewer.md leaves "viewer closes itself with history.back()?" open instead of stating the default for Task 16.
- Controller (GraphQL, for the fix): upload windows cpuTime 2.5 / 1.4 / 2.4 ms (95 MB ×3), 1.8 ms (101 MB); Worker wallTime 3.8 / 8.4 / 9.0 / 4.6 s; status success, 0 errors.
- Ruling R16: the spike fix round also corrects the review's factual minors (Range "copy the spike's behaviour" overclaim; edge limit not probed + 2.6–3.8 MB/s; "Safari tab" stated as inferred; "consistently overrun → ended" hedged + fetch also runs in the DO; T3 dev version 800cc937). — The docs are the deliverable that Tasks 13, 14, 16 and 20 read as fact; a wrong statement there costs more than the edit. — Cost: none. Remaining minors deferred: per-size resize numbers not recorded; HEIC generalisation wording; poster timeout/failure handling for Task 14; Method 2 unverified.
- Tasks 1–3: fix round 1 dispatched (spike agent, now in this worktree — no other implementer active).
- Task 4: design agent DONE — section "แผน 2" node 3438:1450, 46 frames (23 states × Light/Dark, 393×852), new tokens `media/bg` #0E0C0A / `media/ink` #F5F2ED (both modes), font Anuphan (Figma still can't load Ekkamai Vibe), 7 open questions for Jean. Task review dispatched (sonnet, read-only Figma). Jean asked the 7 design choices in parallel (they don't depend on review fixes).
- Tasks 1–3: fix round 1/5 (2 addressed + R16, 0 open — upload CPU from GraphQL; viewer closes via navigator back() → history.back(); factual minors; commit 77bb32a). Re-review: all addressed, no new Critical/Important.
- Task 1: complete (commits dcac4a9..e0f9c78 + 77bb32a, review clean after 1 fix round). Decision: link preview fetch + parse run in the room's ChatRoom DO; `PREVIEW_MAX_HTML_BYTES` = 131_072.
- Task 2: complete (commit 357348a + 77bb32a, review clean after 1 fix round). Buckets exist; `FILES` bound (dev → null-chat-dev-files, prod → null-chat-files); Worker must enforce `FILE_MAX_BYTES` itself; storage counted from D1 `size`.
- Task 3: complete (commit 4809e8d + 77bb32a, review clean after 1 fix round). Resize via createImageBitmap from-image → JPEG 0.85; poster = seeked method with the element attached/muted/playsinline; viewer items 4–6 → R15.
- Tasks 1–3: minor (deferred): r2.md states "Worker wall time counts from the edge" and "open-ended/416 were coded" without evidence; images-viewer.md "spike page also called history.back()" unverifiable; per-size resize numbers not recorded; HEIC generalisation wording; poster timeout/failure handling for Task 14 unstated; Method 2 unverified.
- Task 4: review (sonnet, read-only Figma) → spec ✅, Approved, no Critical/Important; contrast ratios recomputed and match; ⚠️ unbound fills across all 46 frames, untouched existing nodes, 44 pt targets, failed-bubble opacity by eye — covered by Jean's visual approval. Minor (deferred): tokens identical in both modes (right for an always-dark viewer); Dark frames are copies, not instances.
- Task 4: Jean's decisions (2026-12-12, Remote Control): 1 crop = **B drag-and-zoom (P11.2)** (not the recommended auto centre crop) · 2 tray before send = yes · 3 viewer always dark (`media/bg` / `media/ink`) · 4 draft label = bold "แบบร่าง:" · 5 delete profile photo at once, no confirm · 6 chat-list file preview "ไฟล์: <ชื่อไฟล์>" · 7 new switch style app-wide (fix FriendPage switch in Task 12). Then "อนุมัติ" for P1–P12 as the design for Tasks 12, 15, 16, 21, 22, 23; Thai wording still checked at acceptance.
- Task 4: complete (commit aea9d98 `docs: plan 2 screen designs approved`, results under "ผลออกแบบ (Task 4)" at the end of the plan).
- Gotcha (Figma, from the design agent): the Plugin API drops the opacity of a paint bound to a variable when the fill is first set and when a node is cloned — re-set it after; the iOS 26 kit swaps its own variant in Dark mode and drops overrides (fixed by hand in P9/P12 Dark).
- Controller: scratch worktree `claude/plan-2-spikes` removed after its commits were cherry-picked.

## Session 1 end state (2026-12-12)
- Tasks 1–8 complete and reviewed; branch `claude/plan-2-64c0d9` pushed to origin at Jean's request (no PR yet, not merged). Dev runs this branch (version dd058bf8) with migration 0003 applied to dev D1. Prod untouched (no deploy, no D1 write; the empty `null-chat-files` bucket exists).
- Next: Task 9 (Web Push crypto + VAPID) → 10 → 11 → 12, and Task 13 → 14 → 15 → 16, Task 17 after 13; Task 18 = Jean's round-1 acceptance on dev; Task 19 = prod gate (two approvals).
- Carry into later dispatches: R13 (presence TTL), R14 (0003 guard), R15 (viewer items to Task 18 + Simulator check before Task 16), Task 19 note (apply 0003 then deploy back to back), Jean's 7 design decisions above, the deferred minors list for the final review.

## Session 2 (2026-12-12, same session — Jean: "ทำต่อ Task 9 เลย")
- Ruling R17 (Task 9 keys): the implementer writes `scripts/vapid-keys.mjs` printing dotenv lines `VAPID_PUBLIC_KEY=<raw P-256 public, base64url>` and `VAPID_PRIVATE_JWK=<JWK JSON on one line>` so the output can go straight into `.dev.vars` (gitignored) without being shown; the controller then generates the dev pair, pipes the private JWK into `wrangler secret put VAPID_PRIVATE_JWK` (dev) and commits only the dev public key into the top-level `vars`. `VAPID_SUBJECT: "https://chatbynull.site"` goes into both envs' `vars` (vars are not inherited). The prod public key + prod secret wait for Task 19 Step 1 as the plan says. Worker tests use a test-only key pair committed in `vitest.config.worker.ts` bindings (Global Constraints allow test keys). — Cost if wrong: a config line.
- Task 9: implementer dispatched (base b2f7a0f).
- Task 9: implementer DONE, commit 90c32d3 (base b2f7a0f); push-crypto 5/5 incl. RFC 8291 App. A byte-for-byte; worker 183, client 495. Only key material in repo = test-only pair in vitest.config.worker.ts. Review dispatched (opus: crypto).
- Controller (Task 9 Step 4 / R17): dev VAPID pair generated into `.dev.vars` (gitignored, mode 600), private JWK piped into `wrangler secret put VAPID_PRIVATE_JWK` for null-chat-dev without being printed; dev public key committed in top-level vars (1a3b818). push-crypto still 5/5 with the test pair. Prod pair waits for Task 19 Step 1.
- Task 9: review (opus) → spec ✅ (test compares decoded header+ciphertext instead of the joined RFC body — equivalent), quality Needs fixes. Important: malformed `auth` (any length) encrypts silently to an undecryptable push (push service still 201, so Task 10's pruning never sees it); bad `p256dh` fails with an unnamed error.
- Ruling R18: Task 9 fix round 1 also takes review minors 1, 2 and 4 — plaintext cap = RFC 8291 §4's 3993 octets (4096 − 86 − 1 − 16) so pushes never 413 at the push service; a malformed `VAPID_PRIVATE_JWK` throws a fixed message without quoting the JSON (V8's SyntaxError quotes part of `d` — a secret must never reach logs, Global Constraints); JSDoc `now` = epoch ms. — Task 10 builds on these and logs push errors. — Cost: none. Deferred minors: fresh-key test only asserts whole outputs differ (salt alone guarantees it); `.dev.vars.example` setup line overwrites the file (`>`); no check that VAPID_PUBLIC_KEY matches the private JWK.
- Task 9: fix round 1/5 (1 addressed + R18a–c, 0 open — p256dh/auth validation with named errors; 3993-octet cap; secret-free VAPID errors; `now` = epoch ms; commits 1a3b818..72cf534). Re-review: all addressed, no new breakage.
- Task 9: complete (commits b2f7a0f..72cf534 incl. controller's 1a3b818 dev public key, review clean after 1 fix round). push-crypto 9/9; worker 187, client 495.
- Task 9: minor (deferred): exported `fromBase64Url` still throws a raw atob error for other callers; the malformed-JWK test's second case is not pinned to the importKey path.
- Next: Task 10 (push subscriptions, delivery rules, badge) — R13 presence TTL and Task 8's re-request push point (`activityAdd` re-request branch in userhub.ts) feed into it.
