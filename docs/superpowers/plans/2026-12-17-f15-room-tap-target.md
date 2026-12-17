# F15 Room Tap Target Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the room header, the name and the status line are one tap target: the whole middle cell on the phone, the picture + name + status on the desktop, with a pressed/hover look and a focus ring around the name block (Jean's option C).

**Architecture:** Only `NavBar` with `onTitleTap` changes. The `<button>` stays inside the `h1` and holds only the name (and the phone's chevron); its `::after` (`after:absolute after:inset-0`) stretches over the nearest positioned ancestor, which is the phone's middle column or the desktop's block. A wrapper `[data-title-block]` around the name and the status draws the pressed/hover fill and the ring with `has-[…]` variants, so the button has no ring of its own. Room's desktop picture stops being its own mouse-only button.

**Tech Stack:** React 19, Tailwind v4, Vitest + happy-dom.

**Spec:** `docs/superpowers/specs/2026-12-17-f15-room-tap-target-design.md`

## Global Constraints

- Phone block: `rounded-[12px] px-[12px] min-h-[44px]`, pressed `has-[button:active]:bg-chip`, no hover style.
- Desktop block: `rounded-[12px] px-[8px] -mx-[8px] min-h-[48px]`, `has-[button:hover]:bg-chip has-[button:active]:bg-chip`; the picture stays 20 px from the edge.
- Ring on the block, same values as `FOCUS_RING`: `has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink`. The button gets `focus-visible:outline-none`. `ui/Button.tsx` is not edited.
- The button's accessible name is the title only; the `h1` text is the title only; the status `<p aria-live="polite">` stays outside the button and the `h1`.
- Bars without `onTitleTap` render exactly as before. Header heights unchanged (phone row `min-h-12`, desktop `h-[64px]`).
- Do not edit `Composer.tsx`, `ui/Button.tsx`, `PasswordNudge.tsx` (F16's files).

## Review Focus

1. Tapping the status line or the empty space beside a short name on the phone opens the friend (browser measurement, Task 2).
2. The stretched area must not cover the back button or the desktop's trailing buttons: back still goes back, panel button still toggles (browser check, Task 2).
3. A long name still truncates with the block inside the middle column (browser check at 320 px, Task 2).
4. A status change ("กำลังพิมพ์…") is still announced and does not rename the button (Task 1 test: `p[aria-live]` outside the button).
5. Keyboard on desktop: Tab reaches the block once (the picture is not a second stop) and Enter toggles the panel (Task 2 test).

---

### Task 1: NavBar title block (phone and desktop)

**Files:**
- Modify: `src/client/ui/TopBar.tsx` (`NavBar` only)
- Test: `test/client/navBarWide.test.tsx`

**Interfaces:**
- Produces: `NavBar` props unchanged. DOM hook `[data-title-block]` on the wrapper (only when `onTitleTap` is given); Task 2's tests use it.

- [ ] **Step 1: Write the failing tests** in `navBarWide.test.tsx`
  - `393 px: the name and the status are one block, the button stretches over the middle cell (F15)`: render `<NavBar onBack title="Mint" subtitle="ออนไลน์" onTitleTap />`. `button = header h1 button`; `button.textContent === 'Mint'`; `h1.textContent === 'Mint'`; `block = button.closest('[data-title-block]')` is not null and contains `p[aria-live="polite"]` with text `ออนไลน์`, which is not inside the button; block class has `min-h-[44px]`, `rounded-[12px]`, `has-[button:active]:bg-chip`, `has-[:focus-visible]:outline-2`, and not `relative` and not `has-[button:hover]`; `block.parentElement` class has `relative` and `self-stretch`; button class has `after:absolute`, `after:inset-0`, `focus-visible:outline-none` and not `focus-visible:outline-2`.
  - `1024 px: the picture, the name and the status are one block (F15)`: render with `leading={<i data-testid="lead" />}`, `subtitle="กำลังพิมพ์…"`, `onTitleTap`. Block contains `[data-testid="lead"]` and the `p`; block class has `relative`, `min-h-[48px]`, `-mx-[8px]`, `has-[button:hover]:bg-chip`, `has-[button:active]:bg-chip`, `has-[:focus-visible]:outline-2`; button has `after:inset-0`; clicking the button calls `onTitleTap` once.
  - `without onTitleTap there is no block, on either width`: `[data-title-block]` is null at 393 and 1024 for `<NavBar title="Mint" subtitle="ออนไลน์" />`.

- [ ] **Step 2: Run** `npx vitest run -c vitest.config.client.ts test/client/navBarWide.test.tsx` — expected: the two F15 tests FAIL (no `[data-title-block]`), the third passes.

- [ ] **Step 3: Implement in `NavBar`**
  - Phone: the middle column becomes `relative flex min-w-0 flex-col items-center justify-center self-stretch text-center`; with `onTitleTap`, the `h1` and the `p` go inside `<div data-title-block>` with the phone block classes; without it, they stay as they are.
  - Desktop: with `onTitleTap`, `leading` and the title column go inside `<div className="flex min-w-0 flex-1 items-center"><div data-title-block …desktop block classes, flex items-center gap-[12px] min-w-0>`; the title column loses `flex-1` there. Without it, the old layout.
  - Button (both): `after:absolute after:inset-0 focus-visible:outline-none cursor-pointer`, no `FOCUS_RING`; keep the phone chevron. Drop `FOCUS_RING` from the import only if nothing else uses it.

- [ ] **Step 4: Run** the same file — expected: all PASS, including the older chevron and layout tests.

- [ ] **Step 5: Commit** `feat: room header name + status as one tap target (F15)`.

### Task 2: Room's desktop picture, checks and measurement

**Files:**
- Modify: `src/client/screens/Room.tsx` (`leading` only)
- Test: `test/client/roomPanel.test.tsx` (the R3 test)

**Interfaces:**
- Consumes: `[data-title-block]` from Task 1.

- [ ] **Step 1: Change the R3 test** to: the picture `header [data-panel-avatar]` is inside `titleButton().closest('[data-title-block]')`, is not a `button` and has no `tabIndex`; the header has exactly one focusable control before the panel button (the title button); clicking the title toggles the panel and the route stays `{ name: 'room', roomId: 'r1' }`.
- [ ] **Step 2: Run** `npx vitest run -c vitest.config.client.ts test/client/roomPanel.test.tsx` — expected: FAIL (the picture is still a button).
- [ ] **Step 3: Implement**: `leading` renders `<span aria-hidden data-panel-avatar className="shrink-0"><Avatar … /></span>` (no button, no onClick); the empty 40 px slot stays for the loading frame.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run build` — expected: all pass; `check-dist` reports the opening JS within budget (236 KB).
- [ ] **Step 5: Browser measurement** on the local dev server: room open at 393 px and at 1280 px. Measure the stretched area (`getBoundingClientRect` of the button's positioned ancestor) ≥ 44 × 44 on both; `document.elementFromPoint` on the status line and on blank space beside the name returns the title button; on the back button and the panel button it returns those buttons. Screenshots of rest, pressed (or hover) and focus.
- [ ] **Step 6: Commit** `feat: the room's desktop picture is part of the title block (F15)`.
