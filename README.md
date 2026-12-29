# Null[Chat]

A self-hosted chat PWA built to run entirely on Cloudflare's free tier, with no monthly bill at small
scale (2–10 people): React client + Cloudflare Worker (Hono), Durable Objects for real-time rooms, D1 for
storage and R2 for files.

## Local development

```sh
npm install
npm run db:migrate:local   # on a fresh checkout and after pulling new D1 migrations
npm run dev                # Vite + the Worker on http://localhost:5173
npm run typecheck          # worker, browser and service worker
npm run build
npm test                   # worker tests (workerd), then client tests (happy-dom)
```

- **Typecheck is split** because `@cloudflare/workers-types` declares globals (`Element` and others)
  that clash with the DOM types the Liquid Glass kit relies on. `tsconfig.json` checks the worker,
  shared code and worker tests; `tsconfig.client.json` checks `src/client`, `src/components`,
  `src/shared` and the client tests without the workers types.
- Tests: `npm run test:worker` and `npm run test:client` run one side each.

## Dev deploy (Cloudflare, requires `npx wrangler login`)

```sh
npm run db:migrate:dev     # applies migrations to the remote null-chat-dev D1
npm run build
npx wrangler deploy        # picks up dist/null_chat_dev/wrangler.json via the vite plugin
```

Dev URL: https://null-chat-dev.purin-tae1997.workers.dev

## Production deploy

Prod is the `null-chat` worker on https://chatbynull.site only (custom domain; `workers_dev` and
preview URLs are off, so there is one origin to install the PWA from). Its D1 is `null-chat` (APAC),
separate from dev.

```sh
npm run db:migrate:prod                       # remote null-chat D1
CLOUDFLARE_ENV=production npm run build       # flattens env.production into dist/*/wrangler.json
npx wrangler deploy
```

`CLOUDFLARE_ENV` is read at build time; a plain `npm run build` builds dev again, so build without it
before the next dev deploy. Both builds can write to `dist/null_chat_dev/`. Check the generated
Worker name, `ENVIRONMENT`, bindings and route with `npx wrangler deploy --dry-run` before uploading.

Run the migrations and the deploy back to back: new code needs the new tables, while the old code keeps
working on them (migrations only add), so a rollback to the previous version stays safe.

What prod needs besides the code (all set up 2026-12-12):

- **R2:** bucket `null-chat-files`, bound as `FILES`. Storage caps come from `src/shared/limits.ts`
  (warn 8 GB, stop new files 9.5 GB); dev overrides them in its top-level `vars`, which prod does not
  inherit (wrangler warns about that on purpose).
- **Push:** prod has its own VAPID pair. The public key is `env.production.vars.VAPID_PUBLIC_KEY`; the
  private key is the secret `VAPID_PRIVATE_JWK`, set by piping `node scripts/vapid-keys.mjs` into
  `npx wrangler secret put VAPID_PRIVATE_JWK --env production` without printing it. A new pair makes
  every existing subscription invalid, so each device has to turn notifications on again.
- **Cron:** `17 20 * * *` (03:17 Thai time) runs `src/worker/cron.ts`: it clears expired rate limits and
  sign-in requests, revokes idle sessions and deletes unfinished uploads.
- **Secrets:** `VAPID_PRIVATE_JWK` only. `RESTORE_TOKEN` exists only during a restore or a drill and is
  deleted right after (`docs/runbooks/restore.md`).

To make a user admin: `scripts/make-admin.sh <username>` (dev) or
`scripts/make-admin.sh <username> --env production`.

**Migrations go first, always.** Since 0005, `requireSession` reads `users.avatar_id`, so new code on
an old schema fails every signed-in request. Record a D1 bookmark first
(`npx wrangler d1 time-travel info null-chat --env production`), then migrate, then build and deploy
straight after.

After a deploy, installed apps pick up the new code on their next open: `/sw.js` is `no-cache`, and the new
worker precaches the new build before it takes over (about 15 s on a slow line; the old worker keeps
serving meanwhile). A tab left open from before the deploy should be closed and reopened once.

Prod deploys so far (the plan-2 and desktop ledgers have every command and bookmark up to `e32b94b4`; later
rows come from `npx wrangler deployments list --env production` and the merged PRs):

| Date | Version | What | Migrations |
|---|---|---|---|
| 2026-12-12 | `04f14317` | plan 2 round 1: push, files, viewer, restore routes | 0003, 0004 |
| 2026-12-12 | `92585313` | read receipts only for what has scrolled into view | none |
| 2026-12-13 | `d2e10038` | plan 2 round 2: link previews, profile photos, offline cache and drafts, offline app shell, smaller start JS | 0005 |
| 2026-12-15 | `8d80b2ea` | deployed 11:51 (+07), just after `d6709b8` (password sheet); not recorded at the time | none |
| 2026-12-15 | `534c2083` | Liquid Glass audit: kit menus for "…" and attach, kit upgraded to the registry, kit Switch / Checkbox, solid confirm on chosen deletions, list room past the scroll edge's fade, quick glass tempo | none |
| 2026-12-15 | `14f9f8bc` | scroll edge fade back to 28 px (the wash under the room's header took too much of the messages) | none |
| 2026-12-15 | `e32b94b4` | desktop layout from 800 px: rail, list column, main area, room panel (docked from 1280 px, floating below), Cmd/Ctrl+K, Alt+Up/Down, reply on hover, drop files on a room | none |
| 2026-12-16 | `d9450043` | PR #11 and #12 on main. Reliability: pending texts survive a reload and are checked against the server by message id before a manual resend; drafts stay when a partial refresh leaves out a room you still belong to; a cached room that fails to load retries once quietly; messages that arrive while the media viewer is open stay Delivered, not Read | none |
| 2026-12-16 | `f67e0899` | PR #13: add-friend and sent-request sheets on mobile, Friends search hands off to add friend, spring motion for the shared bottom sheet, which scrolls only when its content overflows | none |
| 2026-12-17 | `ddad7bca` | PR #14: logging out with no password and no other recent device opens a sheet that sets the password in place, then confirms the logout | none |
| 2026-12-17 | `eab2c7bb` | PR #15: softer TextField and Composer borders that keep 3:1 contrast in both themes | none |
| 2026-12-17 | `71c99e9b` | PR #16: the desktop empty pane follows the room list (no rooms: share a link or add a friend; rooms: pick a chat; list failed to load: no hint) | none |
| 2026-12-17 | `58d213c3` | PR #17: one search rule for Chats, Friends, New Chat and Cmd/Ctrl+K (name, username, @username, invite link) | none |
| 2026-12-17 | `51d2f8fb` | PR #18: New Chat and Friends show the filtered count against the total | none |
| 2026-12-17 | `e241bc00` | PR #19: room messages fade out under the composer, and the room background continues under the iOS keyboard toolbar | none |
| 2026-12-17 | `fedd567c` | PR #21: the room's set-a-password banner has "ตั้งเลย", which opens the set-password sheet over the room (F12) | none |
| 2026-12-17 | `9d32cd0d` | PR #23: "มีบัญชีอยู่แล้ว" offers signing in with an admin code under the two ways in (F13) | none |
| 2026-12-17 | `68486247` | PRs #24–#27: Activity accept/decline names include who is asking (F17); entry pages are a centred 680 px card on screens 800 px and wider (F14); the room keeps space for messages at large text sizes and on short screens, with a one-line password banner there (F16); the room header's name and status are one tap target (F15) | none |
| 2026-12-17 | `db80bbc2` | PRs #29–#30: the header's back and + buttons stop growing at 56 px at large text sizes; on screens 800 px and wider the way-in set-password sheet is a centred dialog | none |
| 2026-12-18 | `87c12b61` | PR #32 adds Message Reactions and shared Activity seen state in direct chats | No D1 changes. ChatRoom adds a SQLite column and an outbox table on initialization. |
| 2026-12-18 | `ebc9b597` | PR #34 ships Message Reactions V.0.4 with one choice per person per message, explicit removal and unchanged Seen status on replacement | No D1 changes. ChatRoom normalizes legacy choices on read and UserHub compacts Activity on startup. |
| 2026-12-19 | `a6b9e882` | PR #36 ships Forward Message V.0.5 in direct chats and isolates Liquid Glass buttons across overlays | 0006 adds forward sessions, quota windows, delivery receipts and attachment indexes. |
| 2026-12-23 | `3f637567` | PR #38 closes a direct room for both sides when an account is deleted; a room left open by an earlier deletion closes when the remaining friend next loads their rooms | No D1 changes. ChatRoom only updates existing `can_send` values. |
| 2026-12-23 | `74a7433b` | PR #40 removes a deleted account's directly sent files from the friend's device (thumbs, blurred placeholders and the browser's cached copies), and tells friends about a deletion only after its files are gone | No D1 changes. Devices update their own IndexedDB copy. |
| 2026-12-23 | `3fd49412` | PR #42 adds pinned messages in direct chats: up to three pins shared by both people, a bar that goes round them, and a sheet for a pin too old to scroll to | No D1 changes. ChatRoom adds a `pins` table on initialization. |
| 2026-12-23 | `95d023ce` | PR #44 continues a typed list on a new line in the room's message field (`- ` or the next number), and leaves an empty last item out of what is sent; messages stay plain text | none |
| 2026-12-28 | `129b0659` | PR #46 gives the app its own icon (home screen, Android, notifications, install guide) and browser tabs an icon; people who installed before keep the old one until they add the app again | none |
| 2026-12-29 | `576b1506` | PR #48 adds message search in a room (text, document names and link titles; online only). A result, an old pin or a Reply opens the messages around its target, and quotes show originals that are not loaded | No D1 changes. A search reads the ChatRoom and writes nothing. |
| 2026-12-29 | `f8135d0a` | PR #51 lets a pin be taken away from the pinned bar itself (hold it, right-click it, or its "…"); PR #50 stops a text recovered after a restart from leaving a gap in the room | none |
| 2026-12-29 | `077ec922` | PR #53 adds two ways to send behind a hold on the send button: silently (no push, no banner) and at a set time (texts only; they wait in the sender's hub, with a bar and a list over the composer, and a notice when one can not be sent). For half a second after an edit is saved, the send button does nothing | No D1 changes. UserHub adds a `scheduled` table on initialization and uses its alarm. |

The current deploy (`077ec922`, main `944573b`) passed health, sign-in shell, asset and signed-out API checks, the
scheduled routes included. It can roll back to `f8135d0a` with `npx wrangler rollback f8135d0a --env production`; no
migrations ran. The D1 recovery reference before it is 2026-12-29T10:53:59Z. **Prefer a corrective deploy:** scheduled
messages do not go out while an older Worker runs. The hubs' `scheduled` tables stay, and after moving forward again a
hub takes them up when it next wakes; a message more than an hour late by then is marked as not sent, and its sender is told.

The PR #51 deploy (`f8135d0a`, main `ed45ade`) changes client files only and passed health, sign-in shell, asset and
signed-out API checks. It can roll back to `576b1506` with `npx wrangler rollback 576b1506 --env production`; no
migrations ran. The D1 recovery reference before it is 2026-12-29T04:27:45Z.

The PR #48 deploy (`576b1506`, main `5f5c8c5`) passed health, sign-in shell, asset and signed-out API checks, the
search and lookup routes included. It can roll back to `129b0659` with
`npx wrangler rollback 129b0659 --env production`; no migrations ran and nothing stored changes shape. The D1 recovery
reference before it is 2026-12-29T03:51:45Z.

The PR #46 deploy (`129b0659`, main `82434c4`) changes only `index.html` and `public/icons`, and can roll back to
`95d023ce` with `npx wrangler rollback 95d023ce --env production`; no migrations ran. The D1 recovery reference before
it is 2026-12-28T02:11:14Z.

The PR #44 deploy (`95d023ce`, main `2ea92c2`) changes client files only and can roll back to `3fd49412` with
`npx wrangler rollback 3fd49412 --env production`; no migrations ran. The D1 recovery reference before it is 2026-12-23T07:56:19Z.

The PR #42 deploy (`3fd49412`, main `dd90f26`) passed health, sign-in shell, asset and signed-out API checks,
the pin routes included. It can roll back to `74a7433b` with `npx wrangler rollback 74a7433b --env production`; no
migrations ran. The D1 recovery reference before it is 2026-12-23T06:49:42Z. Leave the rooms' `pins` tables in place:
the older Worker ignores them, and a pin whose message was unsent meanwhile is never shown after moving forward again.
Right after a deploy the edge can serve the previous `/sw.js` for a few seconds; check it again before acting on it.

The PR #40 deploy (`74a7433b`, main `da16885`) can roll back to `3f637567` with
`npx wrangler rollback 3f637567 --env production`; no migrations ran. The D1 recovery reference before it is
2026-12-23T05:04:23Z. Copies already dropped from a device do not come back.

The PR #38 deploy (`3f637567`, main `0f7861a`) can roll back to `a6b9e882` with
`npx wrangler rollback a6b9e882 --env production`; no migrations ran. The D1 recovery reference before it is
2026-12-23T04:51:24Z. Rooms it has closed stay closed after a rollback.

The PR #36 deploy (`a6b9e882`, main `a6b8471`) passed health, sign-in shell, asset and signed-out Forward checks.
The pre-migration D1 recovery reference is 2026-12-19T04:10:10Z. The exact bookmark is kept outside Git.
Migration 0006 is additive. Leave it in place during a Worker recovery.
**Shared files need reference-aware cleanup.** Workers before `a6b9e882` (such as `ebc9b597`) can delete an R2 object
that a forwarded message still uses. Once files have been forwarded, prefer a corrective deploy that
retains the live-reference check in `src/worker/files/service.ts` and the cleanup in `src/worker/forward.ts`.

The PR #34 deploy (`ebc9b597`, main `5890039`) can roll back to `87c12b61` with `npx wrangler rollback 87c12b61 --env production`.
The pre-deploy D1 bookmark was `00000051-00000000-00005145-9000dc629a4b277c9d649441addc3359` at 2026-12-18T07:01:16Z.
Use that same pre-deploy time as the reference for [Durable Object recovery](docs/runbooks/restore.md) if needed.
The preflight found no duplicate active choices for a person on a message in either ChatRoom or UserHub.
Rolling back the Worker alone cannot restore compacted data.

The PR #32 deploy (`87c12b61`) can roll back to `db80bbc2` with `npx wrangler rollback db80bbc2 --env production`.
The pre-deploy D1 bookmark was `0000004e-00000000-00005145-a9162c1898b28c990631e5e94a4cc35d` at 2026-12-18T01:53:36Z.
Reaction data lives in Durable Objects. A Worker rollback leaves their SQLite data in place.

Rollback target for the PRs #29–#30 deploy (`db80bbc2`) is `68486247` (`npx wrangler rollback 68486247 --env production`;
D1 bookmark before it `00000049-00000000-00005144-d189f9d2d83a831071b92760119d3372`, recorded at 2026-12-17T08:19:35Z just before
the deploy, no migrations). Rollback target for the PRs #24–#27 deploy (`68486247`) is `9d32cd0d` (`npx wrangler rollback 9d32cd0d --env production`;
D1 bookmark before it `00000048-00000000-00005144-c2f2465fe37def8800d09700bb36820d`, recorded at 2026-12-17T05:31:19Z just before
the deploy, no migrations). Rollback target for the PR #23 deploy (`9d32cd0d`) is `fedd567c` (`npx wrangler rollback fedd567c --env production`;
D1 bookmark before it `00000047-00000000-00005144-7edda1d069b6f7b4dd543d014ea23684`, no migrations). Rollback target for the PR #21 deploy (`fedd567c`) is `e241bc00` (`npx wrangler rollback e241bc00 --env production`;
D1 bookmark before it `00000045-00000000-00005144-59e6ada12f14331a91045e35363dcd9e`, recorded at 2026-12-17T04:08:55Z just before
the deploy, no migrations). Rollback target for the PR #19 deploy (`e241bc00`) is `51d2f8fb` (`npx wrangler rollback 51d2f8fb --env production`;
D1 bookmark before it `00000043-00000002-00005144-53935c6b38137b9f481ff07ba316ec12`, looked up afterwards with
`npx wrangler d1 time-travel info null-chat --env production --timestamp 2026-12-17T03:08:00Z`, no migrations). No
deploy since `e32b94b4` ran a migration, so any version from there on rolls back without touching D1.

Rollback target for the desktop deploy is `14f9f8bc` (`npx wrangler rollback 14f9f8bc --env production`; D1 bookmark before it `0000002d-00000000-00005142-14155d7d4ef867b2c7bb3ce0e11302af`, no migrations). Rollback target for the 28 px fade deploy is `534c2083` (D1 bookmark before it `0000002b-00000000-00005142-7410fc065578798da1582ad5011d4b87`). Rollback target for the 2026-12-15 audit deploy is `8d80b2ea` (`npx wrangler rollback 8d80b2ea --env production`; D1 bookmark before it `0000002a-00000000-00005142-4cb50081a6d1a64a151a73f8cf4f4b98`, no migrations). Rollback target for round 2 is `92585313` (`npx wrangler rollback 92585313 --env production`). D1 only ever
gains columns and tables, so the older Worker runs on the newer schema. With the old code, profile photos
show as initials, and unsending no longer removes link-preview cards or their pictures.

## Files

- **R2 holds every file:** message files, thumbs, link-preview pictures, and profile photos. Prod uses
  `null-chat-files` and dev uses `null-chat-dev-files`.
  - **D1 `attachments`:** one row per object, with `purpose` set to message, preview or avatar. It is
    also the storage counter for the caps.
  - **Uploads:** they stream through the Worker, which enforces `FILE_MAX_BYTES` itself. The server
    sniffs the real type from the bytes.
- **Serving:** `/api/files/:id` answers signed-in users only, with `Cache-Control: private,
  max-age=31536000, immutable`, so every new object gets a new id.
  - Message files and thumbs go only to members of the room.
  - Profile photos go to any signed-in user.
- **Unsend:** unsending a message deletes its files and its link-preview picture from R2. It also clears
  the preview from the room's old events.
- **Link previews:** the room's ChatRoom DO fetches and parses the page, so this CPU never runs in the
  Worker.
  - **Limits:** 5 s, at most 3 redirects, 128 KB of HTML and a 1 MB picture.
  - **Blocked hosts:** loopback, private, link-local and other internal addresses. DNS is not resolved,
    and Workers cannot reach a private network.
  - **The picture:** it is copied to R2 and never hotlinked. YouTube shows only its hostname, because it
    serves a bot wall.
- **Profile photos:** the crop screen makes a 512 px square. `PUT /api/me/avatar` takes JPEG, PNG or WebP
  up to `THUMB_MAX_BYTES`. A new photo or a delete removes the previous object.

## Push and the service worker

- **Push:** Web Push messages are encrypted in the UserHub DO (VAPID + aes128gcm). Subscriptions are kept
  per session, and the hub skips a device that has the room open on screen (heartbeat every 25 s).
  - **App badge:** the unread count of rooms that have notifications on.
  - **Silent messages** (`SILENT` in `flags`): no push and no banner in the app. They still count as unread,
    so the next push carries them in its badge.
  - **`schedule.failed`:** a scheduled message that could not be sent adds a row to the activity list and pushes
    once each time it was scheduled. The push holds none of the message's text and opens `/r/:id/scheduled`,
    the room with its waiting list.
  - **Keys:** a new VAPID pair invalidates every subscription.
- **Scheduled messages:** they wait in the sender's UserHub (`src/worker/do/schedule.ts`), whose alarm sends
  them at their time with the app closed. One that is over an hour late is not sent; its sender decides. Only
  the sender's own devices can list them, and the list is never kept on a device. When a schedule gets no answer,
  its id and words stay beside the room's draft in IndexedDB until its fate is known, so that a restart does not
  send them twice.
- **`/sw.js`:** built separately (`vite.sw.config.ts`) and served `no-cache`. It handles `push` and
  `notificationclick`, and since round 2 it is also the offline app shell.
  - **Precache:** `/` and `/assets` of this build, plus the fonts, icons and manifest, in one cache per
    build (`nullchat-shell-<sha>`).
  - **Navigations:** network first, falling back to the cached `/` after 3 s or when offline.
  - **Not cached:** `/api/*`, `/sw.js`, other origins and non-GET requests are never handled. So the SW
    never holds anyone's messages or files.
- **Offline data:** it lives in IndexedDB, one database per account (`nullchat:<userId>`).
  - **Contents:** me, the rooms list, each room's last 200 messages, drafts, thumbs and pending text
    messages (IndexedDB v2 upgrades existing accounts in place).
  - **A deleted account's files** leave the device when the rooms list next loads: the thumbs, and the browser's
    cached copies as far as possible (`src/client/lib/deletedFiles.ts`). The text of the messages stays.
  - **Text and replies:** a send moves the draft into the account's outbox in one transaction. The
    current session retries with the same ID. After a reload, `POST /api/rooms/:id/sent-texts`
    checks those IDs first. Only confirmed misses offer manual retry. A failed check waits for
    another check. Uploads and captions stay in the in-memory file queue. Without working
    IndexedDB, chat still works but pending texts cannot be recovered across reloads.
  - **Partial refresh:** `GET /api/rooms?membership=1` returns D1 membership independently of live
    summaries. Keep cached entries for unavailable rooms, retry quietly once after 1 s, then offer
    manual refresh. Only lost membership prunes a room. Legacy clients get 503 on a partial list.
  - **Viewer:** delivery continues behind full-screen media. The room stays at its reading position,
    shows the new-message divider and measures visible messages again when the viewer closes.
  - **Wipe:** the database is deleted on sign-out, on a remote sign-out (close 4001) and on a 401.
  - **Cold start:** a room opened from the cache waits for its catch-up from the socket (or 3 s) before it
    places the "ข้อความใหม่" line and marks anything read.

## Restore

The runbook is `docs/runbooks/restore.md` (Thai): D1 Time Travel, plus Durable Object PITR through
`/api/restore/*`.

- **`RESTORE_TOKEN`:** set only for the length of a restore or drill, then deleted. Without it the routes
  answer 404.
- **Drills:** the full drill ran on dev and on prod on 2026-12-12.
- **After a room restore:** every device holding a cursor ahead of the restored room gets `reset` and
  reloads the room once. The device's IndexedDB copy is replaced by the reloaded one.
- **After a hub restore:** no scheduled message goes out by itself. Those the room already has are dropped, and
  the rest show as "ส่งไม่ได้" with no notice, until their sender confirms them. Until the restore is finished
  (`/finish` when `apply` did not answer 200) the hub sends none and takes no change to them.
- **R2 cannot be restored.** Files, preview pictures and profile photos deleted after the restore point
  stay gone.
  - A restored profile-photo id then shows as initials, and a restored message's file answers 404.
  - The runbook's rule 3 covers the storage count.

## UI

The design is `docs/superpowers/specs/2026-12-11-null-chat-ui-design.md` (Thai). Everything the user
reads is Thai; identifiers and commit messages are English.

### Screens

- **Signed out:** start (sign up), "มีบัญชีอยู่แล้ว" (`/signin`) and waiting for the old device
  (`/signin/wait`), the install guide (`/install`; on iOS Safari it is the first screen until skipped),
  and the add-friend link landing (`/add/:username`).
- **Signed in:** four tabs, in this order: เพื่อน (`/friends`), แชท (`/`), การแจ้งเตือน (`/activity`),
  เพิ่มเติม (`/more`). Pages stack over a tab: a room (`/r/:id`), a friend (`/u/:id`), add friend
  (`/friends/add`), new chat (`/new`), and the more pages `/more/{profile,password,devices,blocked,admin}`.
- Navigation is `src/client/nav/` (a history-backed stack; back from a deep link lands on the tab,
  never outside the app). `src/client/AppShell.tsx` holds the tab roots and the page on top;
  `src/client/App.tsx` picks signed-in or signed-out.
- Shared building blocks are in `src/client/ui/` (bars, buttons, list rows and groups, fields,
  switch, dialogs, toasts); screens are in `src/client/screens/`.

### Design tokens

- Colours are CSS variables in `@theme` in `src/client/styles.css` (light), with dark values in a
  `prefers-color-scheme: dark` block. Use the Tailwind names (`bg-bg`, `text-ink`, `bg-surface`,
  `text-sub`, `bg-primary`, `text-danger`, ...). **No hex and no Tailwind palette colours in
  `.tsx`**: `grep -rnE '#[0-9a-fA-F]{3,6}\b' src/client --include='*.tsx'` must stay empty.
  `test/client/contrast.test.ts` checks the AA pairs in both themes.
- Type: Ekkamai Vibe 400 and 700 only. Sizes are `text-title-xl`, `text-title-lg`, `text-title`,
  `text-body`, `text-secondary`, `text-caption`, `text-meta` (and `text-display`), in rem: on iOS the
  root follows the user's text size (`font: -apple-system-body`).
- Spacing is px on a 4/8 grid (`px-[16px]`, `gap-[12px]`, `rounded-[16px]`): the root is 17 px, so
  Tailwind's rem steps land off the grid (a `px-4` gutter is 17 px next to a 16 px one). The
  deliberate rem exceptions are measures that should grow with the iOS text size: the tab bar's
  height (its top padding, the capsule's padding and its 2.5rem tabs) and the room `ui/Screen.tsx`
  leaves under it; sizes that match the kit's rem-sized glass buttons (the 48 px bar rows and the
  NavBar's `3rem` side columns); avatar circles and the 48 slots beside them; and type.
- Icons: `lucide-react` only. An icon-only button needs a Thai `aria-label`.
- Focus: controls show the `ink` ring (`FOCUS_RING` / `GLASS_FOCUS_RING` in `ui/Button.tsx`). Page
  titles the shell focuses on navigation (`h1[tabindex="-1"]`) show none.
- `index.html` repeats the `bg` colour inline (first paint) and in the two `theme-color` metas;
  `lib/themeColor.ts` keeps Safari's bars in step when the appearance changes while the app is open.
- After a deploy, a page that still names an old chunk reloads itself once (`lib/staleChunk.ts`,
  inlined before the entry by `vite.config.ts`); a missing `/assets/*` file is a real 404
  (`src/worker/assets.ts`), not the SPA page. `npm run build` ends with `scripts/check-dist.mjs`, which
  fails the build unless the built `index.html` holds the inline first-paint background (both
  appearances) and the guard before the entry script.

### Liquid Glass

- The kit lives in `src/components/liquid-glass/` and is **never edited**. Adjust it only through the
  props and classes it documents; read https://liquidglass.onemorethink.dev/llms-full.txt before
  choosing a component.
- **Install rule:** the kit's files are verbatim copies of the registry JSON
  (`https://liquidglass.onemorethink.dev/r/<name>.json`, `rsc: true`). `shadcn@4.24.1` corrupts some of
  them when it writes, so **never re-run `shadcn add --overwrite`** over the installed files. To add a
  component, take its files from the registry JSON byte for byte and check them against it.
- `@ui-sdk/core` and `@ui-sdk/react` are pinned to exactly `0.1.0-beta.13` (what the registry
  declares). The kit's Switch and Checkbox (`controls/`) are installed (they need no `three` any
  more); RangeSlider is not.
- Switch and Checkbox are drawn by the kit and take no `className`. `ui/glassControl.ts` gives
  them what they can't read themselves (the appearance, since they follow `data-theme` / `.dark`
  and the app follows `prefers-color-scheme`, and `primary` as a colour value) and puts our type
  on their own `<label>` from the wrapper. Accepted on purpose (Jean, 2026-12-15): their off track
  is the kit's grey (about 1.5:1 on our surfaces, under WCAG 1.4.11's 3:1), their knob stays
  white (in dark, on a `primary` track, it barely shows; on/off still reads from the track), and
  their focus ring is the kit's blue, not `ink`.
- Glass is for controls only (buttons, the selected tab's lens, dialogs, menus, toasts). Rows,
  bubbles and fields are plain. On glass controls: no `h-*`, `scale-*` or `w-*!`; a control that
  can't be pressed is `disabled`, not faded with `opacity-*`; glass buttons sit at least 8 px apart.
- The top and bottom bars float over the scrolling content with an iOS 26 style scroll edge.
  `CHROME` in `src/client/ui/TopBar.tsx` switches them to opaque bars in one line.

## License

Null[Chat] is MIT licensed ([LICENSE](LICENSE)). Third-party parts keep their own licenses:

- **Liquid Glass UI** (`src/components/liquid-glass/`): MIT, Copyright (c) 2026 Bilal Abdullah Gürşen,
  from https://github.com/bilalgursen/liquid-glass. Its notice is in
  [src/components/liquid-glass/LICENSE](src/components/liquid-glass/LICENSE).
- **Ekkamai Vibe font** (`public/fonts/ekkamai-vibe/`): SIL Open Font License 1.1, in
  [public/fonts/ekkamai-vibe/LICENSE.txt](public/fonts/ekkamai-vibe/LICENSE.txt).
