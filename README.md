# Null[Chat]

A private two-person chat PWA: React client + Cloudflare Worker (Hono), Durable Objects for real-time rooms, D1 for storage.

## Local development

```sh
npm install
npm run db:migrate:local   # required once on a fresh checkout (local D1), otherwise signup fails
npm run dev                # Vite + the Worker on http://localhost:5173
npm run typecheck          # two passes: tsconfig.json (worker) and tsconfig.client.json (browser)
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
before the next dev deploy.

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
  declares). No `three` dependency: the kit's Switch, Checkbox and RangeSlider are not installed.
- Glass is for controls only (buttons, the selected tab's lens, dialogs, menus, toasts). Rows,
  bubbles and fields are plain. On glass controls: no `h-*`, `scale-*` or `w-*!`; a control that
  can't be pressed is `disabled`, not faded with `opacity-*`; glass buttons sit at least 8 px apart.
- The top and bottom bars float over the scrolling content with an iOS 26 style scroll edge.
  `CHROME` in `src/client/ui/TopBar.tsx` switches them to opaque bars in one line.
