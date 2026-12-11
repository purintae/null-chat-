# Plan 1 — บันทึกการลงมือ (execution ledger)

> สำเนาจาก ledger ของ subagent-driven-development ณ วันที่ Plan 1 จบ (2026-12-11) เก็บไว้ใน git เพราะ workspace เดิมถูกลบ
> - บรรทัดที่ขึ้นต้นด้วย `Ruling:` คือการตัดสินใจที่ Claude ทำแทน Jean ระหว่างลงมือ
> - บรรทัด `minor (deferred)` คือรายการที่ต้องเก็บใน Plan 2 / 3

# SDD ledger — plan: docs/superpowers/plans/2026-12-11-null-chat-plan-1-foundation.md

Spec: docs/superpowers/specs/2026-12-11-null-chat-v1-design.md (approved 2026-12-11)
Branch: feat/plan-1-foundation (base main 18f50d4)

## Setup rulings
- Ruling: work on branch `feat/plan-1-foundation` in the main checkout (no separate worktree) — folder holds nothing else and Jean works alone; avoids committing to main — if wrong: move commits with a rebase, cheap.
- Ruling: Workers plan (Free vs Paid) not verifiable via MCP (403 on subscriptions); proceed assuming Free (account has 0 Workers, never upgraded) — if wrong: Task 2 CPU numbers don't reflect Free limits; re-run spike after Jean confirms.

## Pre-flight scan
| Pair / Task | Produces → Consumes | Finding |
|---|---|---|
| T1 → all | Env, app, stub DO classes, vitest configs | clean |
| T1 ↔ T2 | wrangler.jsonc placeholder D1 id → T2 deploys to dev | CONFLICT: deploy fails with fake database_id. Ruling below (R1) |
| T2 self | spike measured via dashboard metrics | subagent cannot read dashboard → Ruling R2 |
| T2 → T3 | T2 creates `src/shared/limits.ts`; T3 says create-if-missing | clean |
| T2 → T5 | hashPassword/verifyPassword/PBKDF2_ITERATIONS | clean |
| T3 → T4, T8, T13 | validateProfileName, deriveUsernameBase, randomSuffix, normalizeUsername | clean |
| T3 self | tests vs rules (strip ' . ; collapse/trim '-'; 20-char cut) | consistent |
| T4 → T5–T11 | schema 0001 (incl. relationships.declined_at), createSession, requireSession, hit, checkOrigin, helpers | clean |
| T5 ↔ T6 | logoutOthers revokes in D1 (T5); T6 adds kickSessions + modifies auth.ts | clean after plan fix |
| T6 → T7–T12 | protocol.ts types, UserHub.deliver/isOnline/kickSessions | clean |
| T6 self | Files lists http/sessions.ts not in File Structure | minor; allowed (R3) |
| T7 ↔ T8 | admin delete moved to T8 (needs ChatRoom.setCanSend) | clean after plan fix |
| T8 → T9, T11 | ChatRoom.init/setCanSend, Peer type | clean |
| T9 → T10, T11 | messages/events SQL, send result reasons == nack reasons | clean |
| T11 → T12, T14 | eventsSince/history/mark/summary, RoomSummary | clean |
| T12 → T13, T14 | api, ChatSocket, applyEvents, addPending | clean |
| T13, T14 self | UI tasks verified manually, no automated tests | R4 |
| T2 ↔ T15 | both create/deploy dev | R1 moves D1 creation into T2 |

- R1 Ruling: Task 2 creates the dev D1 database (`wrangler d1 create null-chat-dev`) and fills its id before deploying; Task 15 Step 1 then only verifies it — the plan already approved creating it; doing it earlier is the only way the spike deploy works — if wrong: an empty free D1 db exists earlier, no cost.
- R2 Ruling: spike pass/fail = count of HTTP 1102 / "exceeded CPU" responses over 20 calls per iteration level via curl; dashboard CPU percentiles optional (Jean can add later) — the plan's selection rule only needs the failure count — if wrong: chosen iterations slightly conservative.
- R3 Ruling: `src/worker/http/sessions.ts` is allowed though not in File Structure — one responsibility, fits the http/ pattern — no cost.
- R4 Ruling: Tasks 13–14 are UI; verification is the plan's manual checklist plus typecheck/build; reviewer still reviews code quality — if wrong: UI regressions caught in Task 15 acceptance.

## Tasks
- Task 1: dispatched (BASE 18f50d4, implementer a1dde1d5330841e34, model sonnet)
- Task 1: implementer DONE_WITH_CONCERNS (374139e). Concerns are tooling observations, not correctness.
  - Ruling: accept `@cloudflare/vitest-plugin` (renamed successor of vitest-pool-workers) — upstream rename; later briefs saying "pool-workers" mean this package — if wrong: config swap only.
  - Ruling: accept `@cloudflare/vite-plugin` pinned ^1 to keep `wrangler.jsonc` (v2 wants cloudflare.config.ts) — plan + spec reference wrangler.jsonc; migrating is out of scope — if wrong: one config migration later.
  - Ruling: accept vite 8 / TS 7 / vitest 5 / hono 5 / React 19.3 — current majors, satisfy "React 19 + TS" — no cost.
- Task 1: review Approved (0 Critical/Important; 5 Minor). ⚠️ test evidence verified by controller re-run of npm test + typecheck.
  - Minor parked: shared placeholder D1 id dev/prod → resolved by R1 (Task 2 creates dev D1) + Task 15 must set prod id; tsconfig DOM+workers mix → revisit if type collisions; SELF deprecated → plan tests keep SELF for consistency.
- Task 1: complete (commits 18f50d4..374139e, review clean)
- Task 2: dispatched (BASE 374139e, implementer abecd7d87116d03f6, model sonnet)
- Note: Jean verified in dashboard 2026-12-11 — account is on Workers Free. Setup ruling on plan assumption is now confirmed; told Task 2 implementer.
- Task 2: implementer DONE_WITH_CONCERNS (2ace5bc). PBKDF2_ITERATIONS=100000 (0/20 failures at 100k/50k/25k/10k). Dev deployed at null-chat-dev workers.dev; dev D1 created; spike route removed + redeployed.
  - Ruling: accept 100000 despite no dashboard CPU percentiles — it is also the Workers WebCrypto max, and password hashing runs only on set-password/login — if wrong: occasional 1102 on login; lower the constant (stored hashes carry their own iteration count, so no migration).
- Task 2: review Approved with 1 Important (iteration count rests on weak evidence) + Minors.
  - Controller evidence: Cloudflare GraphQL analytics for null-chat-dev, hour 2026-12-11T03Z, 86 requests (spike levels + health), 0 errors: cpuTime P50 5.1 ms, P90 19.1 ms, P99 30.5 ms. Docs: Workers Free = 10 ms CPU per HTTP request, infrequent overruns tolerated, consistent overruns terminated; Durable Objects get 30 s CPU per incoming request/RPC.
  - Task 2: Ruling: Important finding is real and load-bearing (Task 5 login) — keep PBKDF2_ITERATIONS=100000 and hashPassword/verifyPassword as written, but password hashing/verification MUST run inside a Durable Object (plan Step 7 fallback). Task 5 adds RPC methods on UserHub (`hashPassword(password)`, `verifyPassword(password, stored)`), keyed idFromName(userId); unknown-username dummy verify uses idFromName('__dummy__'). Task 5 also appends the measured percentiles + this conclusion to docs/superpowers/spikes/2026-12-cpu-pbkdf2.md — evidence shows ~20–30 ms at 100k vs 10 ms Worker limit — if wrong: one extra DO hop per login (cheap).
  - Task 2: minor (deferred): verifyPassword has no upper bound on stored iterations and deriveBits is outside try/catch — tampered DB row could throw instead of returning false.
  - Task 2: minor (deferred): no test pins the default PBKDF2_ITERATIONS path.
  - Task 2: minor (deferred): spike doc contains the personal workers.dev subdomain (repo is private).
- Task 2: complete (commits 374139e..2ace5bc, 1 Important resolved by ruling carried into Task 5)
- Task 3: dispatched (BASE 2ace5bc, implementer a3049c3a6ad96e938, model haiku — plan contains full test table)
- Task 3: implementer DONE_WITH_CONCERNS (a796d47). Ruling: Co-Authored-By names the model that actually wrote the commit (Haiku) — accurate attribution, no amend — no cost.
- Task 3: review Approved (0 Critical/Important). ⚠️ commit trailer → already ruled (Haiku attribution accurate).
  - Task 3: minor (deferred): randomSuffix test checks format only, not the rejection branch.
  - Task 3: minor (deferred): deriveUsernameBase precondition (validated input) not documented.
- Task 3: complete (commits 2ace5bc..a796d47, review clean)
- Task 4: dispatched (BASE a796d47, implementer a260bd16bcb4ff1f8, model sonnet)
- Task 4: implementer DONE_WITH_CONCERNS (58929f1): RED captured after the fact; renewal, WS-origin path and collision retry untested; deviceLabel in session.ts. Sent to review as-is (test gaps are review's call).
- Task 4: review Approved with 1 Important (requireSession disabled-user 401 and 24h renewal untested) → fix round 1 sent to implementer a260bd16bcb4ff1f8 (FIX_BASE 58929f1).
  - Task 4: minor (deferred): signup route retries INSERT 3x via magic number + brittle `includes('UNIQUE')`; race path untested.
  - Task 4: minor (deferred): username_collision thrown by generateUsername surfaces as bare 500.
  - Task 4: minor (deferred): user INSERT + createSession not atomic (orphan user possible) — consider DB.batch.
  - Task 4: minor (deferred): signup rate limit counts invalid bodies (hit before validation).
  - Task 4: minor (deferred): no test for GET exemption / `Upgrade: websocket` Origin check — Task 6 socket tests should cover upgrade-without-Origin → 403.
  - Task 4: minor (deferred): cookie regex test skips Path/Max-Age; hash test doesn't assert id === sha256(token).
  - Task 4: minor (deferred): rate_limits rows never pruned.
  - Task 4: minor (deferred): renewal Set-Cookie appended before next() — raw Response handlers (e.g. socket upgrade) drop it; harmless for upgrades, watch later.
- Task 4: fix round 1/5 (1 addressed, 0 open — requireSession disabled/renewal tests; commits 58929f1..218edbe)
- Task 4: complete (commits a796d47..218edbe, review clean)
- Task 5: dispatched (BASE 218edbe, implementer a6ad5a7ebc184b344, model sonnet) — carries Task 2 ruling (hash/verify inside UserHub DO via RPC) + spike-doc percentiles
- Task 5: implementer DONE (3842678)
- Task 5: review Approved (0 Critical/Important).
  - Task 5: minor (deferred): no max length on password/username before rate-limit + DO RPC (suggest 256 / 64).
  - Task 5: minor (deferred): rejected dummy-hash promise cached forever in UserHub.
  - Task 5: minor (deferred): password UPDATE + session revocation not batched.
  - Task 5: minor (deferred): DO RPC failure → 500 only on real-user path (existence leak under failure).
  - Task 5: minor (deferred): "hashed inside DO" test doesn't prove DO execution; no per-IP limit test; logoutOthers cross-user test missing; 429 body unasserted.
  - Task 5: minor (deferred): success logins count toward username limit (lockout trade-off, matches brief).
- Task 5: complete (commits 218edbe..3842678, review clean)
- Task 6: dispatched (BASE 3842678, implementer a2678d4b4edaf8d80, model sonnet) — carries Task 4 deferred minor: test upgrade without Origin → 403
- Task 6: implementer DONE (d7f8781)
- Task 6: review Approved (0 Critical/Important).
  - Task 6: minor (deferred): syncOnline flips kv flag before D1 fan-out — D1 failure loses the notification permanently and can fail the upgrade.
  - Task 6: minor (deferred): upgrade waits on D1 + N friend RPCs (wakes offline friends' DOs); consider fire-and-forget/debounce.
  - Task 6: minor (deferred): logout / DELETE session can 500 after revoke if kickSessions RPC throws (cookie not cleared).
  - Task 6: minor (deferred): stale online=true after DO crash; beatAt unused (Plan 2 push rules will use it).
  - Task 6: minor (deferred): shallow ClientMsg validation (cursors arrays, replyToId, no frame/text length cap) — Task 9 enforces text limits in ChatRoom.
  - Task 6: minor (deferred): kickSessions has no per-socket try/catch.
  - Task 6: minor (deferred): no spoofed X-User-Id test; presence-in-attachment unasserted; unawaited ws.close in tests; 2 s next() timeout may flake.
- Task 6: complete (commits 3842678..d7f8781, review clean)
- Task 7: dispatched (BASE d7f8781, implementer a0ab77650a7889aab, model sonnet)
- Task 7: implementer DONE (d417c06)
- Task 7: review Approved (0 Critical/Important).
  - Task 7: minor (deferred): timing oracle — known usernames await hub deliver on /login/request; /login/code returns early for unknown user.
  - Task 7: minor (deferred): login codes hashed with unsalted SHA-256 over 8 digits (HMAC with secret would harden); no per-username code-attempt limit.
  - Task 7: minor (deferred): disable race may miss kicking a just-created session (cookie dead anyway); claim flips before createSession (safe direction).
  - Task 7: minor (deferred): test gaps — per-IP 429s, unknown username on /login/code, cannot_disable_self/404/kick-throws, 150 ms sleeps in negative tests, weak stored-hash assertion.
  - Task 7: minor (deferred): no cleanup of login_requests/login_codes; username length uncapped in rate-limit key; make-admin.sh silent on zero rows.
- Task 7: complete (commits d7f8781..d417c06, review clean)
- Task 8: dispatched (BASE d417c06, implementer a432733513be298d1, model sonnet)
  - Task 8: Ruling: relationship edge cases fixed in dispatch (mutual request auto-accepts even if declined; decline keeps pending+declined_at; block overwrites any state, only blocker sees/unblocks; unblock deletes row; admin delete removes users row but message history keeps the id) — spec §7.1 + plan Task 8 leave these open — if wrong: small service-level changes.
  - Task 8: Ruling: ChatRoom `meta` + `members` tables created in Task 8 with the exact DDL from plan Task 9 so Task 9 only adds messages/events — avoids conflicting schemas — no cost.
- Task 8: implementer DONE (64a4c36)
- Task 8: review Needs fixes — 2 Important (block takeover by blocked user; unfriend/block D1-then-DO non-retry-safe).
  - Task 8: Ruling: block on a row already blocked by the other user = silent no-op 200 {} (no notify, blocked_by unchanged) — refines the earlier "block overwrites any state" ruling, which literally allowed takeover — if wrong: second blocker doesn't see their own block listed (accepted; contact is impossible either way).
  - Task 8: Ruling: unfriend/block close the room (setCanSend false x2) BEFORE the D1 write, so failure leaves D1 retryable — if wrong: a room may be closed while still friends until retry.
  - Fix round 1 sent to implementer a432733513be298d1 (FIX_BASE 64a4c36).
  - Task 8: minor (deferred): block/decline leak via friends.changed events and vanishing outgoing entry; makeFriends UPDATE lacks status guard (stale-read race with block); presence exposed for outgoing/incoming peers + N hub calls per list; timing oracle on unknown username; block 404 on unknown id (UUIDs, low); after admin delete peers keep can_send=1 and get no rooms.changed; roomId returned for non-friend rows; test gaps (accept own request, wrong-party decline, hub failures, pooled notification assertions).
- Task 8: fix round 1/5 (2 addressed, 0 open — block takeover; close-room-before-D1; commits 64a4c36..b90502c). Controller ran full suite after fix: worker 69/69, client 18/18.
  - Task 8: minor (deferred): injected-failure test logs "no such table: members" (harmless noise).
- Task 8: complete (commits d417c06..b90502c, review clean after 1 fix round)
- Ruling (cross-task, for Task 9 + Task 12): ChatRoom fan-out to UserHubs is concurrent RPC, so a recipient can receive `events` out of cursor order. Task 9 fans out after persisting (not blocking the ack); Task 12's store MUST detect gaps (event.cursor > state.cursor + 1) and resync that room via `hello`/eventsSince instead of silently dropping — plan Task 12 only said "skip cursor <= state.cursor" — if wrong: occasional extra resync, cheap.
- Task 9: dispatched (BASE b90502c, implementer a15cc1c545832057f, model sonnet)
- Task 9: implementer DONE (7179e59)
- Task 9: review (opus) Needs fixes — 1 Important: permission check before idempotency lookup refuses retries of stored messages. Fix round 1 sent (FIX_BASE 7179e59).
  - Task 9: minor (deferred → carried into Task 10 dispatch): e2e test assumes `ack` arrives before `events` on the sender socket (wanted() discards non-matching frames) — flaky by design; Task 12 client must also accept events-before-ack.
  - Task 9: minor (deferred): concurrency test doesn't assert events rows 1..10 / next_cursor 11; "4000 is fine" title without a 4000-char case.
  - Task 9: minor (deferred): mixed-case UUIDs accepted but not normalised (case-changed retry would duplicate).
  - Task 9: minor (deferred): any user can instantiate ChatRoom DOs by sending to arbitrary roomIds (constructor writes tables before not_allowed).
  - Task 9: minor (deferred): per-sender order not guaranteed across fast sends (Task 12 outbox can send one at a time).
  - Task 9: minor (deferred): `result as SendResult` cast; fan-out failures unlogged; stray comment; MESSAGE_MAX lacks doc; test room lookup without ORDER BY.
  - Task 9: minor (deferred): "no such table: members" test noise from a ChatRoom outliving per-test storage reset (Task 8 area) — trace before final review so background failures aren't masked.
- Task 9: fix round 1/5 (1 addressed, 0 open — idempotency before permission; commits 7179e59..19facc4)
- Task 9: complete (commits b90502c..19facc4, review clean after 1 fix round)
- Task 10: dispatched (BASE 19facc4, implementer ae0e771ebc6acf0e6, model sonnet) — scope extension ruling: also fix Task 9's ack/events ordering assumption in the e2e test helper usage and trace/silence the "no such table: members" test noise — both are test hygiene in the ChatRoom area Task 10 already touches; flaky/noisy suite would mislead every later task — cost: slightly larger Task 10 diff.
- Task 10: implementer DONE_WITH_CONCERNS (e9eb8ef, 9578dcf).
  - Ruling: keep the "no such table: members" log line — it is workerd logging any exception thrown out of a DO RPC (even when the caller handles it), produced by the friends test's deliberate failure injection; removing it would change what that test proves — if wrong: one known noise line in test output (documented here; reviewers should not treat it as a new failure).
- Task 10: review Approved (0 Critical/Important).
  - Task 10: minor (deferred → Plan 2 link preview): unsend doesn't clear messages.link_preview nor linkPreview in scrubbed created payload (always NULL in Plan 1); Plan 2 must add both, and scrub any message.preview events.
  - Task 10: minor (deferred): messageInfo RPC has no membership check (seq/createdAt only).
  - Task 10: minor (deferred): scrubEvents uses instr() full scan per unsend.
  - Task 10: minor (deferred): in-flight send fan-out can deliver an unscrubbed created event just before message.deleted (no server-side buffering exists, so client applies delete).
  - Task 10: minor (deferred): no scrub test with a reply pointing at the unsent message; no socket nack test for can_send=0; `collect` helper duplicated across test files.
- Task 10: complete (commits 19facc4..9578dcf, review clean)
- Task 11: dispatched (BASE 9578dcf, implementer ae2bdccffeb807093, model sonnet)
  - Task 11: Ruling: mark() clamps to max message seq and raises delivered when read passes it; peer of an admin-deleted user renders with empty names; collect helper moved to helpers.ts — spec silent on these — if wrong: small adjustments.
- Task 11: implementer DONE (04f9784). Notes: hello sends no frame for rooms with nothing new (client must not wait for one); Peer moved to src/shared/types.ts; repo has no enforced prettier (36 files fail an ad-hoc prettier run) — not in scope.
- Task 11: review (opus) Needs fixes — 2 Important: (1) live event can overtake hello reply and plan's client rule would discard catch-up (partly plan-mandated); (2) hello suppresses empty/failed rooms so client can't tell "nothing new" from "lost".
  - Task 11: Ruling (1): resolved by the existing cross-task ruling — Task 12 client treats cursor > state.cursor+1 as a gap and re-syncs; server sends each room's reply as soon as it resolves; no server buffering — if wrong: extra resyncs only.
  - Task 11: Ruling (2): server always answers every member room (events [] / events / reset on reset-or-throw); D1 failure → close 1011; per-room send isolation. Fix round 1 sent (FIX_BASE 04f9784).
  - Task 11: minor (deferred): read receipts count toward the 500-event gap (plan-mandated number; consider counting only message.* events later).
  - Task 11: minor (deferred): /api/rooms N+1 (summary + users + isOnline per room); catch→null drops a room on transient error.
  - Task 11: minor (deferred): read/delivered/typing skip hello's D1 pre-filter (any roomId spawns a ChatRoom); typing unthrottled server-side.
  - Task 11: minor (deferred): history `around` short pages at ends; before+around → around wins silently; limit=0 clamped not 400.
  - Task 11: minor (deferred): hello frame could be very large (500 events x 4000 chars).
  - Task 11: minor (deferred): test gaps (read below delivered; invalid hello cursor 1008; second socket not receiving hello reply; `SELECT id FROM rooms` without ORDER BY; befriend/nextOfType helpers duplicated).
  - Task 11: minor (deferred): RoomSummaryData.members duplicates RoomSummary shape.
  - Task 11: Ruling: second accepted noise line 'uncaught exception … not a member' from the deliberate failing-room hello test — same workerd DO-RPC logging behaviour as the friends test — cosmetic.
- Task 11: fix round 1/5 (2 addressed, 0 open — per-room immediate hello replies; always-answer + 1011 on D1 failure; commits 04f9784..2523161)
  - Task 11: minor (deferred): 1011 close and send-failure branches untested; ws.close(1011) not wrapped.
- Task 11: complete (commits 9578dcf..2523161, review clean after 1 fix round)
- Task 12: dispatched (BASE 2523161, implementer a3b46dc975fb649fa, model sonnet)
  - Task 12: Ruling: applyEvents applies only the contiguous prefix; an event with cursor > state.cursor+1 sets `stale: true` on RoomState and stops; the app re-sends `hello` for that room; `reset` clears the room and reloads history. (implements the cross-task gap ruling)
  - Task 12: Ruling: ChatSocket sends chat `send` messages one at a time (next after ack/nack/timeout) to preserve per-sender order (Task 9 minor) — if wrong: slightly slower bursts.
- Task 12: implementer DONE (9092ac2). Notes: ChatSocket needs explicit connect() + getCursors; ack timer runs while offline (head fails after 10 s offline → UI retry; acceptable since offline queueing is v1.x per spec); stops reconnecting on 4001/1008; extras onSendFailed/markSending/mergeMessages.
- Task 12: review (opus) Needs fixes — 4 Important (stale cleared before recovery; server copies regress edits/unsends; resetRoom drops unsent; ack timer not restarted on resend) + confirmed ⚠️ (no way to set cursor on first load/reset).
  - Task 12: Ruling (amends earlier gap ruling): RoomState gets `seen`; stale = cursor < seen — earlier "contiguous batch clears stale" wording lost messages — no cost.
  - Task 12: Ruling (amends resetRoom ruling): resetRoom keeps sending/failed local messages — earlier wording destroyed the only copy — no cost.
  - Task 12: Ruling: one no-regress merge helper (deleted stays deleted; newer editedAt wins) + pendingOps for edits/deletes of unknown ids; ack timer restarts on every wire write; loadInitial(state,{cursor,messages}) with lastCursor read before history fetch.
  - Fix round 1 sent (FIX_BASE 9092ac2).
  - Task 12: minor (deferred → Task 13/14 dispatch): onStatus('closed') can't distinguish permanent (4001/1008) from transient — app needs it to route to sign-in; 401 at upgrade arrives as 1006 and retries forever; no jitter; 1011 accept-then-close loops every 500 ms.
  - Task 12: minor (deferred): onmessage lacks superseded-socket guard / connect() twice leaks; nack notifies twice (onSendFailed + onMessage); sendChat doesn't dedupe queued ids; presence on open only when activeRoom set; read/delivered dropped while offline (app must resend); no pong deadline.
  - Task 12: minor (deferred): FriendLists duplicated in api.ts vs worker service; test gaps (1008 no-reconnect, close() cleanup, immutability); mislabelled test at store.test.ts:103.
- Task 12: fix round 1/5 (5 addressed, 0 open — seen/stale; no-regress merge + pendingOps; resetRoom keeps unsent; ack timer restart on wire; loadInitial; commits 9092ac2..cb1cf42)
  - Task 12: minor (deferred → Task 13 scope extension): onclose after close() pumps and starts a stray ack timer — guard with `if (!this.stopped)`.
  - Task 12: minor (deferred): pendingOps has no cap/TTL.
- Task 12: complete (commits 2523161..cb1cf42, review clean after 1 fix round)
- Task 13: dispatched (BASE cb1cf42, implementer a8c03b4a2fbf95f4f, model sonnet) — scope extension ruling: (a) guard stray ack timer after close(); (b) ChatSocket reports the close code so the app routes 4001 (session revoked) to sign-in — both needed by the app shell this task builds — cost: two small socket changes with tests.
- Task 13: implementer DONE (3a56062). getCursors left for Task 14 to wire; extra Thai strings added (tab labels, buttons, waiting/error messages).
  - Ruling: Task 13 Step 4 manual browser check is combined with Task 14's walkthrough (controller does both after Task 14) — saves a dev-server cycle; review still gates the code now — if wrong: Task 13 UI bugs found one task later.
- Task 13: review Approved (0 Critical/Important).
  - Task 13: minor (deferred → Task 14 dispatch): approved-then-me() failure re-polls a consumed request and shows "expired"; context lacks getCursors wiring, refreshMe, and pendingAdd clearing on logout; permanent 1008 leaves shell on "กำลังเชื่อมต่อ…".
  - Task 13: minor (deferred): HaveAccount can't switch from password path back to approval path; clipboard fallback is message-only; expired queued approval requests flash briefly; dialog lacks focus trap/Escape; logout swallows non-401 errors; Start serverError not cleared on edit.
- Task 13: complete (commits cb1cf42..3a56062, review clean)
- Task 14: dispatched (BASE 3a56062, implementer a3709401bfb7294d7, model sonnet)
  - Task 14: Ruling: admin disable/delete in the UI needs a username→id lookup that no endpoint provides; add admin-only `GET /api/admin/users/by-username/:username` → {id, username, profileName, disabledAt} (404 unknown, 403 non-admin) with a worker test — spec says admin can disable/delete accounts; without lookup the UI can't — cost: one small endpoint.
- Task 14: implementer DONE_WITH_CONCERNS (b410471). Ruling: accept reply-jump by paging `before` (Message has replyToId only, no seq; add replyToSeq in a later plan) — if wrong: slow jump for very old replies. Helper tests written after code (admin endpoint was TDD) — noted. read = highest loaded seq while visible (acceptable for v1).
- Walkthrough finding: local dev D1 needs `wrangler d1 migrations apply null-chat-dev --local` before first use; no npm script/README documents it → add a `db:migrate:local` script (deferred → Task 15 / final review).
- Controller browser walkthrough (local dev, two origins localhost/127.0.0.1 for separate cookies), after Task 14 b410471: PASS —
  Thai name → "ใช้ได้เฉพาะตัวอักษรภาษาอังกฤษ"; signup "Jean Purin" → jean-xxxxxx with copy screen; /add/<username> through signup auto-sent request ("ส่งคำขอแล้ว", outgoing list); accept → direct room appears; send → ถึงแล้ว → (peer opens) อ่านแล้ว; peer sees unread 1, "ข้อความใหม่" divider, password nudge; edit → "(แก้ไขแล้ว)" live on both; unsend → "ยกเลิกข้อความแล้ว" live on both; reload → tombstone from history, no old text; reply from peer arrives live. Console errors only from pre-migration 500 / pre-login 401.
  - Walkthrough minor (deferred): status label "อ่านแล้ว" still shown under an unsent (tombstoned) message.
  - Not walked (covered by server tests): block/unblock, device approval, admin screens, offline toggle.
- Task 14: review (opus) Needs fixes — 1 Important: read receipts dropped while offline not resent on reconnect (only on-screen room). Fix round 1 sent (FIX_BASE b410471).
  - Task 14: minor (deferred): duplicate resync hellos during a gap burst (no in-flight guard); Friends presence dots reset to snapshot on rooms refresh; composer defaults enabled when summary unknown; leftover prependSnap skips one auto-scroll; failed-load rooms show stale preview; /add notice never clears; Settings shows error when save succeeded but refreshMe failed; menus lack Escape/focus; rooms.tsx 500 lines + provider integration untested.
- Task 14: fix round 1/5 (1 addressed, 0 open — resend read+delivered for all rooms on reconnect; commits b410471..61a006a). Controller full suite: worker 107/107, client 69/69.
  - Task 14: minor (deferred): reconnect resend of read/delivered untested at provider level (helper tested); stale reads for left rooms → one not_allowed refetch.
- Task 14: complete (commits 3a56062..61a006a, review clean after 1 fix round)
- Task 15: dispatched (BASE 61a006a, implementer a254963b33d85a3bf, model sonnet) — Ruling: implementer deploys dev only and smoke-tests with GET /api/health and GET / ; it must NOT create accounts on the deployed dev site (account creation on a hosted site needs Jean's explicit OK) — Jean signs up, runs make-admin, and does the two-device acceptance. Also adds `db:migrate:local` / `db:migrate:dev` npm scripts (walkthrough finding).
- Task 15: implementer DONE (4818260). Dev URL https://null-chat-dev.purin-tae1997.workers.dev; remote dev D1 migrated; controller re-checked health 200 / me 401.
- Task 15: review Approved (0 Critical/Important).
  - Task 15: minor (deferred): plan body Task 15 step checkboxes unticked (results in appended section); stale wrangler.jsonc comment "prod database created in Task 15" (now plan 2); README deploy mechanism wording.
- Task 15: complete (commits 61a006a..4818260, review clean)
- All 15 tasks complete. Final whole-branch review next (MERGE_BASE 18f50d4).
- Out-of-plan user request (Jean): app font Ekkamai Vibe (OFL 1.1, Thai+Latin, 5 weights) → commit 6ae49f2 by controller: TTFs served unmodified from public/fonts/ekkamai-vibe with LICENSE, @font-face + Tailwind --font-sans; verified in browser (400/700 load, Thai renders); build + client tests pass. Not part of the final review range (18f50d4..4818260) — include in the fix-wave re-review range.
- Final review (opus, 18f50d4..4818260): With fixes — 0 Critical, 8 Important (revoked sockets keep authority; unauthenticated D1 fill via uncapped rate-limit keys; /add auto-sends request [plan issue]; presence leaks to non-friends; 401-at-upgrade infinite reconnect; no liveness check [partly plan]; failed logout treated as success; edit/unsend after block UI mismatch [Jean decision]).
  - Final: Ruling: /add confirm step for already-signed-in users; auto-send only right after sign-up — amends plan Task 14 — if wrong: one extra tap.
  - Final: Ruling: edit/unsend stay disallowed after block/unfriend (server unchanged); UI hides the actions — default pending Jean's decision — if wrong: small server+UI change later.
  - Final: Ruling: liveness = pong deadline 10 s + one forced reconnect/resend before marking failed — amends plan Task 12's plain 10 s fail — if wrong: slightly slower failure notice.
  - Final: Ruling: bundle 9 cheap minors (ack→sent, makeFriends guard + self-heal, decline/block notify, deleted-account label, tombstone status, hello reset fallback, setPassword type, uuid v7 ids, index migration 0002) into the single fix wave.
- Fix wave dispatched (FIX_BASE 58674cf incl. font commits 6ae49f2/58674cf), findings file final-fix-wave.md.
  - Fix wave implementer a13cdc12297df405b (model opus).
- Fix wave DONE_WITH_CONCERNS (58674cf..00be684, 5 commits): worker 130/130, client 78/78, typecheck+build pass. Concerns: mid-upgrade revoke → accept+4001 (not HTTP 401); /logout no longer requireSession (retry still kicks); double kick-RPC failure leaves an open socket until reconnect; I3/I7/I8/notice UI untested (browser smoke only); remote dev D1 needs 0002 before redeploy.
- Fix wave re-review (opus): all I1–I8 and M1–M9 ADDRESSED, no new Critical/Important. Minor (deferred): revoked-session set never pruned; stale presence on blocker side after block; up to ~3 tries per head after natural reconnect; revoked socket still auto-pongs (can't act).
- Dev redeployed with 0002 migration (remote dev D1) after fix wave; health 200, me 401.
- PLAN 1 COMPLETE.
