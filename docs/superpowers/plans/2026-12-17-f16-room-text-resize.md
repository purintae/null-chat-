# F16 Room Text Resize Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** With a large root font or a short screen, the room's attach/send buttons stop growing at 56 px, the empty composer is one line, the composer grows at most to 30% of the screen, and the set-a-password banner shrinks to one line.

**Architecture:** Two pure helpers in `lib/room.ts` (`fitTextarea` gains an empty case and a line cap; `composerMaxLines`, `isShortScreen` are new) carry the numbers and are unit-tested. `Button` and `menuTriggerProps` gain an opt-in cap; `Banner` gains an opt-in `compact`. A small `useShortScreen()` hook (in `ui/useShortScreen.ts`) feeds `usePasswordNudge`.

**Tech Stack:** React 19, Tailwind v4 (arbitrary values with `!`), Vitest + happy-dom.

**Spec:** `docs/superpowers/specs/2026-12-17-f16-room-text-resize-design.md`

## Global Constraints

- Caps: sm 40 px · md 48 px · lg 56 px, as `min(<kit rem>, <cap>px)` (sm `2rem`, md `2.5rem`, lg `3rem`), so at root 17 px nothing changes.
- Opt-in only: `Button` without `capped`, `menuTriggerProps` without the option, `Banner` without `compact` render exactly the same classes as today. `FOCUS_RING` / `GLASS_FOCUS_RING` unchanged. Do not edit `ui/TopBar.tsx`.
- Short screen: `visualViewport.height` (else `innerHeight`) `< 36 ×` root font px.
- Short banner copy (exact): `ตั้งรหัสผ่านกันแชทหาย`, as `NUDGE_SHORT` in `src/client/copy.ts`.
- Compact banner: `py-[8px]` instead of `py-[12px]`; words on one line with ellipsis.
- Composer: max height ≤ 30% of `innerHeight`, between 2 and 5 lines; an empty field is one line.
- No hex in `.tsx`; opening JS stays within the 236 KB budget that `npm run build` reports.

## Review Focus

1. Root 17 px on a normal phone: the composer, send/attach and the full banner measure exactly as before (51 / 48 / 68 px at 390 wide).
2. The banner flips between full and compact while the keyboard opens/closes: no stale state after close; listeners removed on unmount.
3. A typed draft that wraps at 34 px: capped at the computed lines and scrolls inside; deleting it all returns to one line.
4. The compact banner at 320 px wide: ตั้งเลย and × keep their size, only the words truncate.
5. Other users of `Button` / `menuTriggerProps` / `Banner` (Activity, AttachPicker, offline strip) are unchanged — covered by the opt-in class tests.

---

### Task 1: Numbers (lib/room.ts)

**Files:** Modify `src/client/lib/room.ts`; Test `test/client/room.test.ts`

**Interfaces — Produces:**
```ts
fitTextarea(i: { scrollHeight: number; lineHeight: number; padding: number; border: number; empty?: boolean }, maxLines = 5): { height: number; scrolls: boolean }
composerMaxLines(i: { viewport: number; lineHeight: number; padding: number; border: number }): number // 2..5
isShortScreen(viewportPx: number, rootPx: number): boolean // viewportPx < 36 * rootPx
export const SHORT_SCREEN_REM = 36; export const COMPOSER_MAX_SHARE = 0.3;
```

- [ ] Tests: `fitTextarea({...one(34px: lineHeight 48), scrollHeight: 48*3+22, empty: true})` → `{ height: 72, scrolls: false }`; `fitTextarea(x, 3)` caps at `48*3+24 = 168` with `scrolls: true` for a 5-line scrollHeight. `composerMaxLines({ viewport: 568, lineHeight: 48, padding: 22, border: 2 })` → 3; `({ viewport: 568, lineHeight: 24, ... })` → 5; `({ viewport: 300, lineHeight: 48, ... })` → 2. `isShortScreen(568, 34)` true, `(568, 17)` true, `(667, 17)` false, `(852, 23)` false, `(852, 28)` true.
- [ ] Run `npx vitest run -c vitest.config.client.ts test/client/room.test.ts` → FAIL, implement, → PASS. Lines = `floor((viewport*0.3 - padding - border) / lineHeight)` clamped to 2..5.

### Task 2: Opt-in caps (Button, menuTriggerProps, Banner)

**Files:** Modify `src/client/ui/Button.tsx`, `src/client/ui/Banner.tsx`; Test `test/client/ui.test.ts` (or a new `test/client/textResize.test.tsx`)

**Interfaces — Produces:** `ButtonProps.capped?: boolean`; `menuTriggerProps(kind, size, opts?: { capped?: boolean })`; `Banner` prop `compact?: boolean`.

- [ ] Tests (render to DOM, read `className`): `Button size="lg" iconOnly capped` has `h-[min(3rem,56px)]!` and `w-[min(3rem,56px)]!`; `Button size="sm" capped` (label) has `h-[min(2rem,40px)]!` and no `w-[min`; ghost `sm iconOnly capped` has both sm caps; without `capped` none of them contain `min(`. `menuTriggerProps('secondary','lg',{capped:true}).className` contains `h-[min(3rem,56px)]!`; without the option it equals today's string. `Banner compact` has `py-[8px]`, default has `py-[12px]`.
- [ ] Implement with a `CAP` map per size (height for all, width also when `iconOnly`); place cap classes last.

### Task 3: Composer

**Files:** Modify `src/client/components/Composer.tsx`

- [ ] Send `Button` gets `capped`; `AttachButton`'s trigger uses `menuTriggerProps('secondary', 'lg', { capped: true })` (`components/AttachPicker.tsx`).
- [ ] The textarea gets `placeholder:truncate`; the fit effect passes `empty: text === ''` and `composerMaxLines({ viewport: innerHeight, ... })`.
- [ ] Existing `composerFocus` / `attachPicker` tests still pass.

### Task 4: Short screen banner

**Files:** Create `src/client/ui/useShortScreen.ts`; Modify `src/client/copy.ts`, `src/client/components/room/PasswordNudge.tsx`; Test `test/client/passwordNudge.test.tsx`

**Interfaces — Produces:** `useShortScreen(): boolean` — `isShortScreen(visualViewport?.height ?? innerHeight, parseFloat(getComputedStyle(documentElement).fontSize) || 17)`, re-read on window `resize`, `visualViewport` `resize`, and `visibilitychange`.

- [ ] Tests: with `innerHeight` 900 and root 17 → full words (`NUDGE_TEXT` visible); set `innerHeight` 568 and dispatch `resize` → words are `ตั้งรหัสผ่านกันแชทหาย`, banner has `py-[8px]`, ตั้งเลย and ปิดคำแนะนำ still there, ตั้งเลย still opens the sheet; back to 900 + `resize` → full words again. Both banner buttons carry the sm cap.
- [ ] Implement; compact words as `<span className="block truncate">`.
- [ ] `npm run typecheck && npm test && npm run build` all pass; build reports opening JS under 236 KB.

### Task 5: Browser check and PR

- [ ] Local dev, 390×568, a room with received messages and no password: measure root 17 and 34 px (buttons, empty field, field with a long draft, banner height, list space); screenshot both.
- [ ] Commit, push, open PR (no merge, no deploy).
