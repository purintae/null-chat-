# F12 Password Banner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The room's set-a-password banner gets a "ตั้งเลย" button that opens the existing set-a-password sheet over the room.

**Architecture:** `usePasswordNudge` (in `src/client/components/room/PasswordNudge.tsx`) returns two nodes instead of one: the banner, and the sheet. The sheet is mounted apart from the banner, because a save flips `me.hasPassword` and removes the banner at once while the sheet still has to animate closed and hand focus on. `Room` places the banner where it does today (`below` of the nav bar) and the sheet anywhere in its view (the drawer portals). Where focus goes after a save is Room's call, passed in as a function.

**Tech Stack:** React 19, UI SDK Drawer via `ui/BottomSheet`, Vitest + happy-dom.

**Spec:** `docs/superpowers/specs/2026-12-17-f12-password-banner-design.md`

## Global Constraints

- Banner order: words · `Button size="sm" label="ตั้งเลย"` · the existing ghost ✕ (`label="ปิดคำแนะนำ"`). Banner copy unchanged (`NUDGE_TEXT`).
- Toast after a save: exactly `ตั้งรหัสผ่านแล้ว`.
- ✕ keeps hiding the banner for good (`localStorage['nc.passwordNudgeDismissed'] = '1'`).
- No hex colours in components; no new tokens; the banner must not get taller than today's at 390 px.
- Reuse `SetPasswordSheet` as is; no change to `SetPasswordForm`.

## Review Focus

1. A save removes the banner in the same render: the sheet must still close with its animation and run `finalFocus` (not unmount with the banner).
2. Touch or mouse press on "ตั้งเลย", then save: focus must go to the message list, never the composer textarea (it would raise the iPhone keyboard).
3. Closed without saving (✕ on the sheet, swipe, dim, Escape): banner stays, ✕ on the banner still hides it for good.
4. 320 px wide: the words wrap, neither button shrinks or overflows the banner.
5. A half-typed composer draft and the scroll position are the same after the sheet closes.

---

### Task 1: "ตั้งเลย" in the room's password banner

**Files:**
- Modify: `src/client/components/room/PasswordNudge.tsx`
- Modify: `src/client/screens/Room.tsx` (line ~358 `usePasswordNudge(...)`, `below` at ~405, and the `view` JSX)
- Test: `test/client/passwordNudge.test.tsx` (new)

**Interfaces:**
- Produces:
  ```ts
  export function usePasswordNudge(
    wanted: boolean,
    focusAfterSet: (viaKeyboard: boolean) => HTMLElement | null | undefined,
  ): { banner: ReactNode; sheet: ReactNode };
  ```
  `banner` is null when `!wanted` or dismissed. `sheet` is null until "ตั้งเลย" is first pressed, then stays mounted (independent of `wanted`). `viaKeyboard` is whether the "ตั้งเลย" button matched `:focus-visible` when pressed (same rule as `scrollToEnd` in `Room.tsx`). `focusAfterSet` is only used after a successful save; closing without saving keeps the sheet's default (back to "ตั้งเลย").
- Consumes: `SetPasswordSheet({ open, onClose, onDone, finalFocus })` from `src/client/components/SetPasswordSheet.tsx`; `toast` from `src/client/ui/toast`.

- [ ] **Step 1: Write the failing tests** in `test/client/passwordNudge.test.tsx`

  Mock `@/client/session`, `@/client/api` and `@/client/ui/toast` exactly as `test/client/setPasswordSheet.test.tsx` does (reuse its `settle`, `button`, `field`, `type`, `press` helpers). Clear `localStorage` in `beforeEach`. Harness:
  ```tsx
  function Harness({ focusAfterSet }: { focusAfterSet: (k: boolean) => HTMLElement | null | undefined }) {
    const { me } = useSession();
    const { banner, sheet } = usePasswordNudge(!me.hasPassword, focusAfterSet);
    return (<>{banner}<div id="list" tabIndex={-1} /><textarea id="composer" />{sheet}</>);
  }
  ```
  Room's real rule as `focusAfterSet`: `(k) => k ? byId('composer') : byId('list')`, wrapped in `vi.fn`.

  Tests:
  - `shows the words, then ตั้งเลย, then ✕` — the banner's buttons in DOM order are `['ตั้งเลย', 'ปิดคำแนะนำ']` (by text or aria-label); no sheet yet (`[data-slot="drawer-content"]` is null).
  - `ตั้งเลย opens the set-a-password sheet over the page` — after `press('ตั้งเลย')`: sheet present, `field()` present, banner words still in `document.body`.
  - `closed without saving: the banner stays` — open, `press('ปิด')`, settle: `field()` null, `button('ตั้งเลย')` not null, `setPassword` not called, `focusAfterSet` not called.
  - `set by touch: the sheet closes, the banner goes, a toast says so, focus goes to the list` — `press('ตั้งเลย')` without focusing it first, type `long-enough-1`, `press('ตั้งรหัสผ่าน')`, settle: `setPassword` called with `('long-enough-1', false)`; `toast` called with `'ตั้งรหัสผ่านแล้ว'`; `button('ตั้งเลย')` null; `field()` null; `focusAfterSet` called with `false`; `await vi.waitFor(() => expect(document.activeElement?.id).toBe('list'))`.
  - `set by keyboard: focus goes to the composer` — `button('ตั้งเลย')!.focus()` before the click (happy-dom matches `:focus-visible` as focused); same flow; `focusAfterSet` called with `true`; activeElement id `composer`.
  - `✕ still hides it for good` — `press('ปิดคำแนะนำ')`: banner gone and `localStorage.getItem('nc.passwordNudgeDismissed') === '1'`; re-render a fresh `Harness` → still no banner.
  - `not wanted: neither banner nor sheet` — `meState.hasPassword = true` before render: no `ตั้งเลย`, no `ปิดคำแนะนำ`, no sheet.

  If the activeElement assertions fail only because happy-dom's drawer never runs `finalFocus` (check: the callback assertion passes but focus stays on body), keep the `focusAfterSet` call assertions, drop the two activeElement lines, and say so in the commit message; the browser check in Task 2 covers real focus.

- [ ] **Step 2: Run them to see them fail**

  Run: `npx vitest run -c vitest.config.client.ts test/client/passwordNudge.test.tsx`
  Expected: FAIL (`usePasswordNudge` returns a node, not `{ banner, sheet }`; no "ตั้งเลย").

- [ ] **Step 3: Implement** the interface above in `PasswordNudge.tsx`

  State: `hidden` (as today), `open`, `used` (sheet mounted once opened). Refs: `viaKeyboard`, `saved`. "ตั้งเลย" onClick: record `event.currentTarget.matches(':focus-visible')`, reset `saved`, set `used` and `open`. `onDone`: `saved = true`, `toast('ตั้งรหัสผ่านแล้ว')`, close. `finalFocus`: `saved ? focusAfterSet(viaKeyboard) : undefined`. Update the doc comment (spec 7.2 + F12).

- [ ] **Step 4: Wire `Room.tsx`**

  `const { banner: nudge, sheet: passwordSheet } = usePasswordNudge(<same condition>, (viaKeyboard) => …)` where the callback returns `scroller.current` for a pointer press, and for a keyboard press `bottomBar.current?.querySelector<HTMLTextAreaElement>('textarea:not(:disabled)') ?? scroller.current`. `below` keeps using `nudge`. Render `{passwordSheet}` once inside `view` (after the bottom bar div).

- [ ] **Step 5: Run the new tests, then the whole client suite and typecheck**

  Run: `npx vitest run -c vitest.config.client.ts test/client/passwordNudge.test.tsx` → PASS
  Run: `npm run typecheck && npm run test:client` → no errors; client count = today's 1,062 + the new tests, all passing.

- [ ] **Step 6: Commit** (only once Jean asks for it; until then leave the change uncommitted)

  ```bash
  git add -- src/client/components/room/PasswordNudge.tsx src/client/screens/Room.tsx test/client/passwordNudge.test.tsx docs/superpowers/specs/2026-12-17-f12-password-banner-design.md docs/superpowers/plans/2026-12-17-f12-password-banner.md
  git commit -m "feat(F12): set a password from the room's banner"
  ```

### Task 2: Check it in the browser

- [ ] **Step 1:** `npm run build` passes (`scripts/check-dist.mjs` included) and the login JS stays under the 236 KB gzip budget it reports.
- [ ] **Step 2:** Local dev with a mock account that has no password and a room with a received message (the same mock-API approach as the F5–F7 checks): at 393 px and 320 px the banner reads words · ตั้งเลย · ✕ on one row with no overflow, its height is the same as before at 393 px; light and dark.
- [ ] **Step 3:** Type a draft, scroll up a little, press ตั้งเลย, set a password: sheet closes, toast `ตั้งรหัสผ่านแล้ว`, banner gone, draft and scroll unchanged, focus on the list (no keyboard). Repeat with Tab + Enter: focus in the composer. At 1280 px the same sheet opens over the room. Close without saving once: banner stays.
- [ ] **Step 4:** Screenshot for Jean; no deploy until she says so.
