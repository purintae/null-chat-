# F13 Sign in Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The "มีบัญชีอยู่แล้ว" screen gets the waiting screen's "ไม่เหลือเครื่องไหนแล้ว? ใช้โค้ดจาก admin" fold under its two ways, so someone with no device and no password can sign in with an admin code without asking a device first.

**Architecture:** `AdminCode` moves out of `Waiting.tsx` into `src/client/screens/AdminCode.tsx` (same way-in chunk) and takes the username as a function instead of a string. Waiting passes the username it is waiting on; HaveAccount passes a function that checks the typed username, shows the field's own error and moves focus there when it is not a full one. HaveAccount renders the fold after its `<form>` (forms cannot nest). No server change: `POST /api/login/code` already takes a username and a code.

**Tech Stack:** React 19, Vitest + happy-dom.

**Spec:** `docs/superpowers/specs/2026-12-17-f13-sign-in-recovery-design.md`

## Global Constraints

- Copy, exact: fold `ไม่เหลือเครื่องไหนแล้ว? ใช้โค้ดจาก admin` · field label `โค้ดจาก admin` · button `ใช้โค้ด` · empty code `ใส่โค้ดที่ได้จาก admin` · 400/401 `โค้ดไม่ถูกต้องหรือหมดอายุ` · other errors `apiErrorText(err)` · bad username: HaveAccount's existing `FORMAT_ERROR` (`ใส่ username เต็ม ๆ เช่น jean-k3x9pq`).
- The two ways keep their order, look and disabled rules; the fold sits under them in both `choose` and `password` ways, 12 px below (`mt-[12px]`, the gap between ways).
- Check order on "ใช้โค้ด": empty code first, then the username. Errors sit under their field, never a toast; typed values stay.
- Success: `toast.dismiss(SIGNIN_FAILED)`, then `onSignedIn(user)`. No `requestLogin` call on this path.
- Waiting behaves exactly as before. No hex colours, no new tokens, no server or migration change.

## Review Focus

1. Enter in the code field submits the code form only: no ask-device request and no password submit.
2. A username typed as `@Jean-K3X9PQ` or a pasted `/add/` link signs in by code like it does by the other two ways.
3. A "ทำไม่สำเร็จ" toast left by a failed ask-device must not follow the person into the app after a code sign-in.
4. Bad username with the fold open low on a 320 px screen: focus moves to the username field and it scrolls into view (browser check, Task 2).
5. Tapping the fold on iPhone raises the keyboard in the same tap (flushSync focus kept as on Waiting; browser check, Task 2).

---

### Task 1: The admin-code fold on "มีบัญชีอยู่แล้ว"

**Files:**
- Create: `src/client/screens/AdminCode.tsx` (moved from `Waiting.tsx` lines 209–293, doc comment updated: spec v1 7.1, D6, F13)
- Modify: `src/client/screens/Waiting.tsx` (import it; `username={() => username}`; drop now-unused imports)
- Modify: `src/client/screens/HaveAccount.tsx` (render the fold after `</form>`; doc comment: spec 6.2 + F13)
- Modify: `docs/superpowers/specs/2026-12-11-null-chat-ui-design.md` (6.2 step 1: one line that the fold is also under the two ways, F13)
- Test: `test/client/adminCode.test.tsx` (new)

**Interfaces:**
- Produces:
  ```ts
  export function AdminCode(props: {
    /** The username to send, or null when there is none to send (the caller has already said why). */
    username: () => string | null;
    onSignedIn(me: Me): void;
  }): JSX.Element;
  ```
  Field id stays `admin-code`. HaveAccount's function: `() => { const u = username(); if (u === null) document.getElementById('signin-username')?.focus(); return u; }` (its existing `username()` already sets `FORMAT_ERROR`). When it returns null, AdminCode clears its own error and sends nothing.
- Consumes: `api.loginCode(username, code)`, `SIGNIN_FAILED` from `lib/signin`, `toast` from `ui/toast`.

- [ ] **Step 1: Write the failing tests** in `test/client/adminCode.test.tsx`

  Mock `@/client/api` (keep `ApiError` real; `api: { loginCode, requestLogin, loginPassword, pollLogin, me }` as `vi.fn`s, `pollLogin` resolving `{ status: 'pending' }`) and `@/client/ui/toast` (`toast: Object.assign(vi.fn(), { dismiss: vi.fn() })`, `failedToast: vi.fn()`). Clear `sessionStorage` in `beforeEach`. Helpers as in `setPasswordSheet.test.tsx` (`settle`, `button`, `press`, `type(id, value)` through the native value setter). `onSignedIn = vi.fn()`; `USER = { id: 'u1', username: 'jean-k3x9pq', profileName: 'Jean', isAdmin: false, hasPassword: false, avatarId: null }`; `FOLD = 'ไม่เหลือเครื่องไหนแล้ว? ใช้โค้ดจาก admin'`.

  HaveAccount rendered as `<HaveAccount onBack={() => {}} onSignedIn={onSignedIn} onWait={() => {}} />`:
  - `the fold sits under the two ways, folded` — button texts in DOM order end with `['ขออนุญาตจากเครื่องที่ใช้อยู่', 'ใส่รหัสผ่าน', FOLD]`; `document.getElementById('admin-code')!.closest('form')!.hidden === true`.
  - `opening it puts focus in the code field` — `press(FOLD)`: fold `aria-expanded="true"`, `document.activeElement?.id === 'admin-code'`.
  - `signs in with the code and the username typed above, asking no device` — type `signin-username` `@Jean-K3X9PQ`, open, type `admin-code` ` 48213907 `, `press('ใช้โค้ด')`: `loginCode` called with `('jean-k3x9pq', '48213907')`; `onSignedIn` called with `USER`; `requestLogin` not called; `toast.dismiss` called with `'signin-failed'`.
  - `Enter in the code field sends the code only` — as above but submit the code form (`form.requestSubmit()` or a `submit` event on `#admin-code`'s form): `loginCode` called once, `requestLogin` and `loginPassword` not called.
  - `a username that is not a full one: its field says so and takes focus, the code stays` — username `jean`, code `48213907`, press: `loginCode` not called; body contains `ใส่ username เต็ม ๆ เช่น`; `activeElement.id === 'signin-username'`; `#admin-code` value `48213907`.
  - `no code: says so under the code field and sends nothing` — username `jean-k3x9pq`, open, press: body contains `ใส่โค้ดที่ได้จาก admin`; `loginCode` not called.
  - `a wrong, used or run-out code: says so and keeps the code` — `loginCode` rejects `new ApiError(401, 'invalid')`: body contains `โค้ดไม่ถูกต้องหรือหมดอายุ`; value kept; `onSignedIn` not called.
  - `still there with the password field open` — `press('ใส่รหัสผ่าน')`: `button(FOLD)` not null.

  Waiting rendered as `<Waiting onSignedIn={onSignedIn} onCancel={() => {}} />` after `writeSignin(sessionStorage, { username: 'jean-k3x9pq', request: { requestId: 'r1', pollSecret: 's1', expiresAt: Date.now() + 300_000 } })`:
  - `the waiting screen still signs in with the username it waits on` — open, type `48213907`, press: `loginCode` called with `('jean-k3x9pq', '48213907')`, `onSignedIn` called with `USER`.

- [ ] **Step 2: Run them to see them fail**

  Run: `npx vitest run -c vitest.config.client.ts test/client/adminCode.test.tsx`
  Expected: the HaveAccount tests FAIL (no fold on that screen); the Waiting test passes.

- [ ] **Step 3: Implement** the interface above: move `AdminCode` to its own file with `username` as a function and the check order and success step from Global Constraints; wire Waiting and HaveAccount; update both doc comments and spec UI 6.2.

- [ ] **Step 4: Run the new tests, then the whole client suite and typecheck**

  Run: `npx vitest run -c vitest.config.client.ts test/client/adminCode.test.tsx` → PASS (9 tests)
  Run: `npm run typecheck && npm run test:client` → no errors; client count = today's 1,071 + 9, all passing.

- [ ] **Step 5: Commit** (only once Jean asks for it; until then leave the change uncommitted)

  ```bash
  git add -- src/client/screens/AdminCode.tsx src/client/screens/Waiting.tsx src/client/screens/HaveAccount.tsx test/client/adminCode.test.tsx docs/superpowers/specs/2026-12-11-null-chat-ui-design.md docs/superpowers/specs/2026-12-17-f13-sign-in-recovery-design.md docs/superpowers/plans/2026-12-17-f13-sign-in-recovery.md
  git commit -m "feat(F13): sign in with an admin code from มีบัญชีอยู่แล้ว"
  ```

### Task 2: Check it in the browser

- [ ] **Step 1:** `npm run build` passes (`scripts/check-dist.mjs` included) and the start JS stays under the 236 KB gzip budget it reports.
- [ ] **Step 2:** Local dev, signed out, `/signin` at 393 px and 320 px, light and dark: the fold is under the two ways with 12 px above it, centred, nothing overflows; with the password field open it is still there.
- [ ] **Step 3:** With `/api/login/code` mocked: a full username and a code sign in to the chats tab; `jean` + a code puts the error on the username field and scrolls it into view; no code says `ใส่โค้ดที่ได้จาก admin`; a 401 says `โค้ดไม่ถูกต้องหรือหมดอายุ`. The waiting screen's fold still works.
- [ ] **Step 4:** Screenshot for Jean; no deploy until she says so.
