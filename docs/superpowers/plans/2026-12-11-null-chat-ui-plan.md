# Null[Chat] แผน UI (เดิมคือแผน 3 ทำก่อนแผน 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** เปลี่ยน UI เรียบ ๆ ของแผน 1 เป็นดีไซน์ที่ Jean อนุมัติ ได้แก่:
- 4 แท็บพร้อม navigator ที่มี URL
- Liquid Glass ตามกฎของ kit
- โทนสีขาวดำอุ่นทั้ง light และ dark
- แท็บการแจ้งเตือนที่มีประวัติเก็บใน UserHub
- หน้าเข้าใช้งานและคู่มือติดตั้ง

ส่วนปัญหา UX สี่ข้อจากการตรวจรับต้องหายที่ต้นเหตุ

**Architecture:**
- **logic ฝั่ง client คงเดิม:** `session.tsx`, `rooms.tsx`, `socket.ts` และ `store.ts`
- **ของที่เพิ่ม:**
  - navigator ที่เขียนเองบน History API (`src/client/nav/`)
  - ชุด UI กลาง (`src/client/ui/`) ที่ห่อ component ของ Liquid Glass ซึ่งติดตั้งด้วย shadcn ไว้ที่ `src/components/liquid-glass/` และห้ามแก้
  - หน้าจอใหม่ใน `src/client/screens/`
- **ฝั่ง server:**
  - เพิ่มตาราง activity ใน SQLite ของ UserHub, route `/api/activity` และค่า `notify` กับ `blockedByMe` ใน `RoomSummary`
  - ไม่มี migration ของ D1

**Tech Stack:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Liquid Glass UI (shadcn registry, UI SDK beta), lucide-react, Hono, Cloudflare Workers + Durable Objects (SQLite) + D1 และ Vitest (happy-dom / `@cloudflare/vitest-plugin`)

**Spec:** `docs/superpowers/specs/2026-12-11-null-chat-ui-design.md` (Jean อนุมัติแล้ว 2026-12-11) อ่านคู่กับ `docs/superpowers/specs/2026-12-11-null-chat-v1-design.md` ส่วนหน้าจอดูที่ Figma ตามลิงก์ในหัว spec (หน้าหลัก `3408-192`, รายละเอียด `3419-900`)

**ลำดับ:** แผนนี้ทำก่อนแผน 2 หน้าใหม่ในแผน 2 (รูป, viewer, push) ให้ใช้ `src/client/ui/` และ token ชุดนี้

## Global Constraints

- **Liquid Glass:**
  - ติดตั้งด้วย `npx shadcn@4.24.1 add https://liquidglass.onemorethink.dev/r/<name>.json` เท่านั้น ห้ามใช้ `@latest` ห้ามแก้ไฟล์ใน `src/components/liquid-glass/` และปรับได้แค่ผ่าน props กับ class ที่ kit ระบุ
  - ก่อนเลือก component ให้อ่าน https://liquidglass.onemorethink.dev/llms-full.txt (ทุกหน้า ทุกตัวอย่าง และทุก prop) ถ้าเครื่องติดตั้ง skill `liquid-glass` ไว้ ให้โหลด skill นั้นด้วย
  - ถ้า kit ทำไม่ได้ ให้ไล่ตามลำดับในข้อ 11.2 ของ spec ก่อนจะคิดทางอื่น
- **กระจกใช้กับ control เท่านั้น:**
  - แถวสูง 40 หรือ 48 ส่วนแถว compact 32 ใช้ได้เฉพาะปุ่ม sm
  - ปุ่มกระจกห่างกันอย่างน้อย 8 px
  - ปุ่มที่กดไม่ได้ใช้ `disabled` ไม่ใช่ `opacity-*`
  - ห้ามใช้ `h-*` หรือ `scale-*` กับ control ที่เป็นกระจก
- **ห้ามมี dependency `three`:** ไม่ติดตั้ง Switch, Checkbox หรือ RangeSlider ของ kit
- **สี:** สีทุกจุดมาจาก token ในข้อ 10.1 ของ spec (Task 2) ห้ามใช้ hex ใน `.tsx` contrast ต้องผ่าน AA ทั้ง light และ dark
- **ฟอนต์:** Ekkamai Vibe ใช้แค่ 400 กับ 700 line-height ไม่ต่ำกว่า 1.35 ขนาดตามตารางในข้อ 10.2 ของ spec
- **ไอคอน:** ใช้ `lucide-react` เท่านั้น ปุ่มที่มีแต่ไอคอนต้องมี `aria-label` (ภาษาไทย)
- **ข้อความใน UI:** เป็นภาษาไทยตาม spec และ Figma ถ้า spec ไม่ได้เขียนไว้ ให้เขียนไทยสั้น ๆ ในโทนเดียวกัน identifier และ commit message เป็นภาษาอังกฤษ
- **การเลื่อน:**
  - หนึ่งหน้ามีส่วนที่เลื่อนได้ส่วนเดียว และใช้ `overscroll-behavior: contain`
  - body ใช้ `overflow: hidden` ตามเดิม
  - หัวจอ แถบแท็บ และช่องพิมพ์ใช้ `env(safe-area-inset-*)`
- **ห้ามให้ผลตรวจรับของแผน 1 ถอยหลัง:**
  - วางลิงก์ในช่อง username ได้
  - iOS เลื่อนแค่รายการ
  - เมนูไม่ถูกตัดขอบ
  - ข้อความไม่เบิ้ลและไม่สลับลำดับ
- **ข้อห้ามของแผน 1 ยังใช้ทั้งหมด:** ห้ามลบหรือเปลี่ยนชื่อ DO class, dev กับ prod แยกกัน และแผนนี้ deploy แค่ dev
- **การตรวจหน้าจอ:** งาน UI ตรวจด้วย `npm run typecheck`, `npm run build` และการตรวจด้วยมือตาม step ส่วน logic ที่แยกเป็นฟังก์ชันได้ต้องมี unit test (เหมือน R4 ในแผน 1)

## Review Focus

1. **iPhone เปิดคีย์บอร์ดในห้องแชท:** ช่องพิมพ์ต้องอยู่เหนือคีย์บอร์ด และข้อความล่าสุดต้องไม่ถูกบัง → test ของ `keyboardInset` ใน Task 3 และตรวจด้วยมือใน Task 9
2. **เปิดลิงก์ลึก `/r/:id` ตอนแอปยังไม่เปิด แล้วกด back:** ต้องกลับไปที่รายการแชท ไม่ใช่ออกจากแอป และ back ที่หน้าแรกของแท็บอื่นต้องไปแท็บแชท → test ใน Task 4
3. **ข้อความไทยยาวที่ไม่มีช่องว่าง หรือ URL ยาว ๆ:** ต้องไม่ดันฟองเกินจอ และต้องตัดบรรทัดในฟอง (`overflow-wrap: anywhere`) → ตรวจด้วยมือด้วยข้อความทดสอบใน Task 9
4. **รายการแจ้งเตือนของบัญชีที่ถูกลบ หรือของคนที่ไม่ได้เป็นเพื่อนแล้ว:** ต้องไม่พัง ไม่มีปุ่ม และแตะไม่ได้ → test ใน Task 6
5. **คำขอเป็นเพื่อนที่ค้างอยู่ตั้งแต่ก่อนมีตาราง activity:** ต้องโผล่ในแท็บการแจ้งเตือน และไม่ซ้ำเมื่อโหลดหลายครั้ง → test ใน Task 6

## File Structure

```
components.json                        ใหม่ · config ของ shadcn (alias @/ → src/)
index.html                             แก้ · manifest, theme-color, apple meta, preload ฟอนต์
public/manifest.webmanifest            ใหม่
public/icons/{icon-192,icon-512,apple-touch-icon}.png   ใหม่ · ภาพชั่วคราว Jean ใส่ของจริงเอง
src/components/liquid-glass/**         ใหม่ · ติดตั้งด้วย shadcn ห้ามแก้
src/shared/activity.ts                 ใหม่ · ชนิดของ activity
src/shared/protocol.ts                 แก้ · ServerMsg activity.*, RoomSummary.notify/blockedByMe
src/worker/do/userhub.ts               แก้ · ตาราง activity และ RPC
src/worker/http/activity.ts            ใหม่ · GET /api/activity, POST /api/activity/seen
src/worker/http/rooms.ts               แก้ · notify, blockedByMe, PATCH /rooms/:id/notify
src/worker/friends/service.ts          แก้ · บันทึก activity ของเพื่อน
src/worker/http/login.ts               แก้ · บันทึก activity ของการเข้าบัญชี
src/client/styles.css                  แก้ · token, dark mode, ตัวอักษร
src/client/nav/{routes.ts,stack.ts,NavProvider.tsx}     ใหม่
src/client/lib/{platform,format,connection,keyboard,gesture,share}.ts   ใหม่
src/client/lib/{timeline,messageStatus}.ts              แก้
src/client/ui/{Button,TopBar,TabBar,Avatar,ListRow,TextField,Switch,Banner,EmptyState,confirm,toast}.tsx   ใหม่
src/client/activity.tsx                ใหม่ · ActivityProvider
src/client/AppShell.tsx                เขียนใหม่ · แท็บกับ stack
src/client/App.tsx                     แก้ · หน้าตอนยังไม่ login + install gate
src/client/screens/                    Chats, Room, Friends, FriendPage, AddFriend, AddLanding, Activity, More,
                                       more/{Profile,Password,Devices,Blocked,Admin}, Install, Start, Created,
                                       HaveAccount, Waiting   (Rooms.tsx กับ Settings.tsx เดิมถูกลบใน Task 15)
src/client/components/                 MessageItem, MessageMenu, Composer, ClosedRoomBar, LoginApprovalDialog (เขียนใหม่)
test/client/{nav,platform,format,connection,keyboard,gesture,share,contrast}.test.ts   ใหม่
test/client/lib.test.ts                แก้ · timeline grouping, lastStatusId
test/worker/{activity,rooms-notify}.test.ts                ใหม่
```

---

### Task 1: ติดตั้ง Liquid Glass + ทดลองกระจกบน iPhone (spec ข้อ 11.3)

**Files:**
- Create: `components.json`, `src/components/liquid-glass/**` (ใช้ shadcn), `src/client/screens/SpikeGlass.tsx`
- Modify: `src/client/App.tsx` (route ชั่วคราว `/__spike/glass`), `package.json` (dependency ที่ shadcn เพิ่ม)

**Interfaces:**
- Produces: `@/components/liquid-glass/*` ที่ติดตั้งแล้ว ได้แก่ GlassButton, GlassDialog, GlassDropdownMenu, GlassToaster/toast และ GlassTabs (ใช้ `GlassLens`) และบันทึกผลการทดลองลงท้ายไฟล์แผนนี้

- [ ] **Step 1: สร้าง `components.json`**
  - ตั้ง alias `@/` → `src/`, Tailwind v4 และ CSS ที่ `src/client/styles.css`
  - ปลายทางของ component คือ `src/components/liquid-glass/`
- [ ] **Step 2: ติดตั้งทีละตัวด้วยคำสั่งตายตัว**
  ```bash
  for n in button dialog dropdown-menu toast tabs; do npx shadcn@4.24.1 add "https://liquidglass.onemorethink.dev/r/$n.json"; done
  ```
  - **ตรวจ:** `git diff package.json` ต้องไม่มี `three`
  - **ถ้าอยากรู้ว่า `GlassPopup*` มากับ component ไหน:** ดู export ใน `src/components/liquid-glass/` และจดไว้ ใช้ใน Task 10
- [ ] **Step 3: ทำหน้าทดลอง `SpikeGlass.tsx`** ที่ `/__spike/glass` (route ชั่วคราว ลบใน Task 15)
  - **ข้อความ:** รายการ 80 ข้อความ (ไทยปนอังกฤษ ฟองสองฝั่ง) เลื่อนได้เต็มจอ
  - **หัวห้อง:** ลอยด้านบน มี `GlassButton` ไอคอนล้วน lg (`ChevronLeft`) และชื่อ "Mint Chanida" ที่มีแถบไล่สีจาง `bg` → โปร่งใส สูง 24 px ใต้หัวห้อง
  - **ช่องพิมพ์:** ลอยด้านล่าง เป็น textarea ธรรมดา คู่กับ `GlassButton material="tinted"` lg (`ArrowUp`)
- [ ] **Step 4:** `npm run typecheck && npm run build` ต้องผ่าน แล้ว deploy ขึ้น dev ด้วย `npm run build && npx wrangler deploy`
- [ ] **Step 5: ให้ Jean ตรวจบน iPhone ในโหมด standalone** ที่ `https://null-chat-dev.purin-tae1997.workers.dev/__spike/glass`
  - **สี่เรื่องที่ต้องตรวจ:**
    1. กระจกวาดภาพใหม่ตามข้อความที่เลื่อนผ่านไหม
    2. ลื่นไหม
    3. ตัวหนังสือไทยบนกระจกคมไหม
    4. ปัดจากขอบซ้ายแล้ว `history.back()` ทำงานไหม ในหน้านี้ให้ `pushState` ไว้หนึ่งชั้นก่อนตรวจ
  - บันทึกผลลงท้ายไฟล์แผนนี้ในหัวข้อ "ผลทดลองกระจก"
  - **ถ้าไม่ผ่านข้อ 1 หรือ 2:** Task 9 ใช้แบบ "ไม่ผ่าน" ในข้อ 11.3 ของ spec
  - **ระหว่างรอผล:** ทำ Task 2–8 ต่อได้
- [ ] **Step 6: Commit** `chore: install liquid glass kit and add glass scroll spike`

### Task 2: Token สี, dark mode, ตัวอักษร, manifest (spec ข้อ 10, 14)

**Files:**
- Modify: `src/client/styles.css`, `index.html`
- Create: `public/manifest.webmanifest`, `public/icons/*.png`, `test/client/contrast.test.ts`

**Interfaces:**
- Produces: utility ของ Tailwind จาก `@theme` ใช้ได้ทั้งแอป
  - สี: `bg-bg`, `bg-surface`, `bg-chip`, `bg-bubble-peer`, `bg-bubble-mine`, `bg-primary`, `bg-field`, `bg-avatar`, `bg-attention`, `text-ink`, `text-sub`, `text-on-mine`, `text-mine-meta`, `text-peer-meta`, `text-on-primary`, `text-placeholder`, `text-danger`, `bg-danger`, `border-line`, `border-field-stroke`, `bg-online`
  - ขนาดตัวอักษร: `text-title-xl` (34/44), `text-title-lg` (28/36), `text-title` (20/28), `text-body` (17/24), `text-secondary` (15/22), `text-caption` (13/18), `text-meta` (12/16)

- [ ] **Step 1: เขียน `contrast.test.ts` (ต้อง fail ก่อน)**
  - อ่าน `src/client/styles.css` เป็นข้อความ แยกค่า `--color-*` ของ light (`@theme`) กับ dark (`@media (prefers-color-scheme: dark)`)
  - คำนวณ contrast ตามสูตร WCAG แล้ว assert:
    - ≥ 4.5: `ink/bg`, `sub/bg`, `sub/bubble-peer`, `ink/bubble-peer`, `on-mine/bubble-mine`, `mine-meta/bubble-mine`, `peer-meta/bubble-peer`, `on-primary/primary`, `placeholder/field`, `danger/bg`, `on-primary/danger`, `ink/attention`, `sub/surface`
    - ≥ 3: `online/bg`
- [ ] **Step 2:** `npx vitest run -c vitest.config.client.ts test/client/contrast.test.ts` → FAIL เพราะยังไม่มีค่า
- [ ] **Step 3: ใส่ token ใน `styles.css`**
  - **ค่าสี:** ตามตารางในข้อ 10.1 ของ spec ทั้ง 20 ค่า ใช้ชื่อ `--color-bg`, `--color-surface`, `--color-chip`, `--color-bubble-peer`, `--color-bubble-mine`, `--color-on-mine`, `--color-mine-meta`, `--color-peer-meta`, `--color-line`, `--color-ink`, `--color-sub`, `--color-primary`, `--color-on-primary`, `--color-field`, `--color-field-stroke`, `--color-placeholder`, `--color-avatar`, `--color-attention`, `--color-online` และ `--color-danger`
  - **dark mode:** ค่า dark เขียนทับใน `@media (prefers-color-scheme: dark)`
  - **ขนาดตัวอักษร:** ตาม Interfaces ด้านบน
  - **ฟอนต์:** ลบ `@font-face` ของ Thin, Light และ Heavy ออก (ไฟล์ยังอยู่ใน `public/` ตาม OFL)
  - **ราก:** `html { font-size: 17px }` แล้วใส่ `@supports (font: -apple-system-body) { html { font: -apple-system-body; font-family: var(--font-sans) } }` บน iOS 1rem จึงเท่ากับขนาด body ที่ผู้ใช้ตั้ง (ค่าตั้งต้น 17 px)
  - **ขนาดเป็น rem (px/17):** 34 → `2rem`, 28 → `1.647rem`, 20 → `1.176rem`, 17 → `1rem`, 15 → `0.882rem`, 13 → `0.765rem`, 12 → `0.706rem` ส่วน line-height ใช้อัตราส่วนตามตาราง เช่น 44/34
  - body ใช้ `bg-bg text-ink`
- [ ] **Step 4:** test contrast ต้องผ่าน
- [ ] **Step 5: `index.html`**
  - `<link rel="manifest">`
  - `theme-color` สองตัวแยกตาม `media` (`#FAF8F5` / `#161412`)
  - `apple-mobile-web-app-title` = `Null[Chat]` และ `apple-touch-icon`
  - preload `EkkamaiVibe-Regular.ttf` กับ `EkkamaiVibe-Bold.ttf`
  - `lang="th"`
- [ ] **Step 6: `manifest.webmanifest`**
  - name และ short_name `Null[Chat]`, `display: standalone`, `start_url: /`, `background_color` และ `theme_color` = `#FAF8F5`
  - ไอคอน 192, 512 (`purpose: any maskable`)
  - PNG ชั่วคราวเป็นพื้น `#2B2723` กับตัว `N[ ]` สี `#FAF8F5`
- [ ] **Step 7:** `npm run typecheck && npm run build` ต้องผ่าน แล้ว commit `feat: design tokens, dark mode, type scale and web app manifest`

### Task 3: Helper ล้วน (format, platform, connection, keyboard, gesture, timeline)

**Files:**
- Create: `src/client/lib/{format,platform,connection,keyboard,gesture,share}.ts`, `test/client/{format,platform,connection,keyboard,gesture,share}.test.ts`
- Modify: `src/client/lib/timeline.ts`, `src/client/lib/messageStatus.ts`, `test/client/lib.test.ts`

**Interfaces (Produces):**
```ts
// format.ts
export function listTime(ts: number, now: number): string;      // 'HH:mm' วันนี้ · 'เมื่อวาน' · ชื่อวันย่อ th-TH ('จ.') ใน 7 วัน · ไม่งั้น วันที่ย่อ th-TH
export function countLabel(n: number): string;                  // 0..99 → String(n) · >99 → '99+'
export function usernamePreview(profileName: string): string | null; // ชื่อผ่าน validateProfileName → `${deriveUsernameBase(name)}-••••••` · ไม่ผ่าน → null
export function countdown(msLeft: number): string;              // 'm:ss' ไม่ติดลบ
// platform.ts
export const INSTALL_SKIP_KEY = 'nc.installSkipped';
export function isIos(ua: string, maxTouchPoints: number): boolean;   // iPhone|iPad|iPod หรือ Macintosh + maxTouchPoints > 1
export function inAppBrowser(ua: string): 'line' | 'facebook' | 'instagram' | null;
export function isStandalone(nav: { standalone?: boolean }, displayModeStandalone: boolean): boolean; // nav.standalone === true || displayModeStandalone
export function shouldShowInstallGate(e: { ios: boolean; standalone: boolean; skipped: boolean }): boolean; // ios && !standalone && !skipped
// share.ts — ข้อความ `แอดฉันใน Null[Chat]: ${username}` + url `${origin}/add/${username}`
export function shareMyLink(username: string, origin: string, nav: Pick<Navigator, 'share' | 'clipboard'>): Promise<'shared' | 'copied' | 'failed'>;
//   มี nav.share → share (ผู้ใช้กดยกเลิก AbortError = 'failed' แบบเงียบ) · ไม่มี → clipboard.writeText(ข้อความ + url) · ล้มเหลว → 'failed'
// connection.ts
export type ConnBanner = 'offline' | 'failed' | 'connecting' | null;
export function connBanner(i: { online: boolean; status: SocketStatus; failed: boolean; notOpenForMs: number }): ConnBanner;
// keyboard.ts
export function keyboardInset(innerHeight: number, vv: { height: number; offsetTop: number } | null): number; // max(0, innerHeight - vv.height - vv.offsetTop)
// gesture.ts
export const SWIPE_REPLY_PX = 60; export const EDGE_GUARD_PX = 24;
export function swipeReplyState(startX: number, dx: number, dy: number): 'ignore' | 'tracking' | 'trigger';
// timeline.ts: TimelineItem ชนิด message เพิ่ม groupStart: boolean
export const GROUP_GAP_MS = 5 * 60_000;
// messageStatus.ts
export function lastStatusId(messages: Pick<LocalMessage, 'id' | 'senderId' | 'deletedAt'>[], meId: string): string | null; // id ของข้อความล่าสุดของเราที่ยังไม่ถูกยกเลิกส่ง
```

- [ ] **Step 1: เขียน test (ต้อง fail ก่อน)**
  - **`listTime`:** วันเดียวกันได้ `'13:26'`, เมื่อวานได้ `'เมื่อวาน'`, 3 วันก่อนได้ชื่อวันย่อ (ตรวจด้วย `toLocaleDateString('th-TH',{weekday:'short'})`) และ 10 วันก่อนได้วันที่ย่อ
  - **`countLabel`:** 99 ได้ `'99'` และ 100 ได้ `'99+'`
  - **`usernamePreview`:** `'Jean Purin'` ได้ `'jean-••••••'`, `'จีน'` ได้ `null` และ `"Mary-Jane Lee"` ได้ `'mary-jane-••••••'`
  - **`countdown`:** 272000 ได้ `'4:32'` และ -5 ได้ `'0:00'`
  - **`isIos`:** UA ของ iPhone ได้ true, UA ของ Mac + maxTouchPoints 5 ได้ true และ Mac + 0 ได้ false
  - **`inAppBrowser`:** UA ที่มี `Line/` ได้ `'line'`, `FBAN` ได้ `'facebook'` และ `Instagram` ได้ `'instagram'`
  - **`shouldShowInstallGate`:** ครบตาราง 8 กรณี
  - **`isStandalone`:** `{standalone:true}` กับ false ได้ true และ `{}` กับ true ได้ true
  - **`shareMyLink`:**
    - มี share แล้วได้ `'shared'` และ argument มี url `https://x/add/jean-k3x9pq`
    - ไม่มี share แล้วคัดลอกได้ `'copied'`
    - share throw `AbortError` แล้วได้ `'failed'`
  - **`connBanner`:**
    - online=false ได้ `'offline'` แม้ failed=true
    - failed ได้ `'failed'`
    - status `'connecting'` กับ notOpenForMs 999 ได้ `null` และ 1000 ได้ `'connecting'`
    - open ได้ `null`
  - **`keyboardInset`:** 844 กับ `{height:500, offsetTop:0}` ได้ 344 และ `null` ได้ 0
  - **`swipeReplyState`:**
    - startX 10 ได้ `'ignore'`
    - |dy| > |dx| ได้ `'ignore'`
    - dx 30 ได้ `'tracking'` และ dx 61 ได้ `'trigger'`
    - dx ติดลบได้ `'ignore'`
  - **timeline:** ข้อความที่ห่างกัน 4 นาทีจากคนเดียวกันได้ `groupStart:false` ส่วนที่ห่าง 6 นาที, ข้อความแรกหลังตัวคั่นวันที่ และข้อความแรกหลังเส้น unread ได้ `true`
  - **`lastStatusId`:** ข้ามข้อความที่ถูกยกเลิกส่งและข้อความของเพื่อน
- [ ] **Step 2:** รัน `npx vitest run -c vitest.config.client.ts test/client` → test ใหม่ FAIL
- [ ] **Step 3:** เขียนฟังก์ชันตาม signature ส่วน `listTime` ใช้ `dayKey` ที่มีอยู่แล้ว
- [ ] **Step 4:** รันชุดเดิมอีกครั้ง → PASS ทั้งหมด ทั้งของเดิมและของใหม่
- [ ] **Step 5: Commit** `feat: pure helpers for formatting, platform, connection and gestures`

### Task 4: Navigator (spec ข้อ 5)

**Files:**
- Create: `src/client/nav/routes.ts`, `src/client/nav/stack.ts`, `src/client/nav/NavProvider.tsx`, `test/client/nav.test.ts`

**Interfaces (Produces):**
```ts
// routes.ts
export type Tab = 'friends' | 'chats' | 'activity' | 'more';
export type MorePage = 'profile' | 'password' | 'devices' | 'blocked' | 'admin';
export type Route =
  | { name: 'tab'; tab: Tab }
  | { name: 'room'; roomId: string }
  | { name: 'friend'; userId: string }
  | { name: 'addFriend' }
  | { name: 'more'; page: MorePage }
  | { name: 'install' }
  | { name: 'addLink'; username: string }
  | { name: 'signin' }
  | { name: 'signinWait' };
export const TAB_PATH: Record<Tab, string>; // friends '/friends' · chats '/' · activity '/activity' · more '/more'
export function parsePath(pathname: string): Route; // URL ตามข้อ 5.2 · ไม่รู้จัก → { name:'tab', tab:'chats' }
export function toPath(r: Route): string;
// stack.ts (ไม่มี DOM)
export interface NavState { tab: Tab; stack: Route[] }        // stack ไม่รวมหน้าแรกของแท็บ
export function fromRoute(r: Route): { state: NavState; seed: string[] }; // seed = path ที่ต้องใส่ใน history ตามลำดับ
export function push(s: NavState, r: Route): NavState;
export function pop(s: NavState): NavState;
export function switchTab(s: NavState, tab: Tab): NavState;    // stack ต้องว่าง ถ้าไม่ว่างให้คืน s เดิม
export function back(s: NavState): { state: NavState; exit: boolean };
export function top(s: NavState): Route;
export function historyOp(from: Tab, to: Tab): 'push' | 'replace' | 'back'; // แชทเป็นฐานของ history เสมอ
// NavProvider.tsx
export function NavProvider(p: { initial: Route; children: ReactNode }): JSX.Element;
export function useNav(): { route: Route; tab: Tab; depth: number; push(r: Route): void; back(): void; switchTab(t: Tab): void; replace(r: Route): void };
```

- [ ] **Step 1: เขียน `nav.test.ts` (ต้อง fail ก่อน)**
  - **round-trip:** `parsePath(toPath(r))` ได้ r เดิมทุก Route
  - **path ที่มี encode:** `parsePath('/add/jean-k3x9pq')` ได้ addLink และ `parsePath('/r/a%2Fb')` ได้ roomId `'a/b'`
  - **ลิงก์ลึก:**
    - `fromRoute({name:'room',roomId:'x'})` ได้ seed `['/', '/r/x']` และได้ state `{tab:'chats', stack:[room]}`
    - `fromRoute({name:'tab',tab:'friends'})` ได้ seed `['/', '/friends']`
    - `fromRoute({name:'friend',userId:'u'})` ได้ seed `['/', '/friends', '/u/u']`
  - **back:**
    - `back` ที่ stack ว่าง tab `'friends'` ได้ `{tab:'chats'}` และ exit=false
    - `back` ที่ stack ว่าง tab `'chats'` ได้ exit=true
    - `back` ที่มี stack จะ pop
  - **switchTab ตอน stack ไม่ว่าง:** ได้ state เดิม
  - **`historyOp`:**
    - แชท → เพื่อน ได้ `'push'`
    - เพื่อน → การแจ้งเตือน ได้ `'replace'`
    - เพื่อน → แชท ได้ `'back'`
- [ ] **Step 2:** รัน `npx vitest run -c vitest.config.client.ts test/client/nav.test.ts` → FAIL
- [ ] **Step 3: เขียน `routes.ts` กับ `stack.ts`** ให้ test ผ่าน
- [ ] **Step 4: เขียน `NavProvider`**
  - **ตอนเริ่ม:** ใช้ `replaceState` กับ seed[0] แล้ว `pushState` ที่เหลือ
  - **`push`:** ใช้ `pushState`
  - **`switchTab`:** ทำตาม `historyOp`
  - **`back()`:** เรียก `history.back()`
  - **`popstate`:** อ่าน path แล้วตั้ง state ตาม `back`/`parsePath` ส่วนที่แท็บแชทซึ่งเป็นฐาน ระบบจะออกจากแอปเอง
  - **ต่างจาก spec ข้อ 5.3 เล็กน้อย:** แท็บแชทอยู่ใต้แท็บอื่นใน history เสมอ เพื่อให้ back ที่หน้าแรกของแท็บอื่นกลับไปแชทได้ เพราะถ้าใช้ `replaceState` อย่างเดียว Android จะออกจากแอปทันที
  - **แอนิเมชัน:** ห่อการเปลี่ยน state ด้วย `document.startViewTransition` เมื่อมีและ `matchMedia('(prefers-reduced-motion: reduce)')` ไม่ match
- [ ] **Step 5:** test ผ่าน และ `npm run typecheck` ผ่าน แล้ว commit `feat: history-based tab and stack navigator`

### Task 5: ชุด UI กลาง (spec ข้อ 10–11)

**Files:**
- Create: `src/client/ui/{Button,TopBar,TabBar,Avatar,ListRow,TextField,Switch,Banner,EmptyState,confirm,toast}.tsx`

**Interfaces (Produces):**
```ts
// Button.tsx — ห่อ GlassButton material="tinted" · ghost = <button> ธรรมดาที่ไม่ใช่กระจก
export function Button(p: { kind?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'md' | 'lg'; icon?: LucideIcon; iconOnly?: boolean; label: string; full?: boolean } & ButtonHTMLAttributes): JSX.Element;
//   primary → bg-primary text-on-primary · secondary → bg-chip text-ink · danger → bg-danger text-on-primary · iconOnly → aria-label=label, w-12 !px-0 (lg)
export function LargeTitleBar(p: { title: string; action?: ReactNode; below?: ReactNode }): JSX.Element; // หัวใหญ่ 34/44 + ปุ่ม 48 ทางขวา
export function NavBar(p: { onBack(): void; title?: ReactNode; subtitle?: ReactNode; onTitleTap?(): void; muted?: boolean }): JSX.Element; // ปุ่มกลับ GlassButton lg + ชื่อตรงกลาง (+ '›' เมื่อมี onTitleTap)
export function TabBar(p: { tab: Tab; onChange(t: Tab): void; badges: Partial<Record<Tab, number>> }): JSX.Element; // แคปซูล backdrop-filter + GlassLens, role tablist, ลูกศรซ้ายขวา
export function Avatar(p: { name: string; size: 40 | 48 | 56 | 96; online?: boolean }): JSX.Element; // อักษรย่อตัวแรก ตัวใหญ่ บน bg-avatar
export function ListRow(p: { leading?: ReactNode; title: ReactNode; subtitle?: ReactNode; trailing?: ReactNode; onClick?(): void; danger?: boolean }): JSX.Element;
export function TextField(p: { id: string; label: string; value: string; onChange(v: string): void; hint?: ReactNode; error?: string | null } & InputHTMLAttributes): JSX.Element; // 48, rounded-3xl, error = border-danger 2px + CircleX + ข้อความ
export function Switch(p: { checked: boolean; onChange(v: boolean): void; label: string; disabled?: boolean }): JSX.Element; // button role="switch" aria-checked
export function Banner(p: { icon?: LucideIcon; children: ReactNode; action?: ReactNode }): JSX.Element; // bg-attention
export function EmptyState(p: { icon: LucideIcon; title: string; body: string; actions?: ReactNode }): JSX.Element;
// confirm.tsx
export interface ConfirmOptions { title: string; body?: string; confirmLabel: string; cancelLabel: string; destructive?: 'confirm' | 'cancel'; focus?: 'cancel' | 'confirm' } // destructive = ปุ่มไหนเป็น variant destructive
export function ConfirmProvider(p: { children: ReactNode }): JSX.Element;
export function useConfirm(): (o: ConfirmOptions) => Promise<boolean | null>; // GlassDialog alert · กด confirm = true · กด cancel = false · Escape/ปิด = null · คืน focus
// toast.tsx
export function AppToaster(): JSX.Element;                  // GlassToaster side="top" align="center"
export { toast } from '@/components/liquid-glass/...';      // path ตามที่ติดตั้งใน Task 1
```

- [ ] **Step 1: เขียนแต่ละ component ตาม signature**
  - ค่า class ของ kit ตามข้อ 11.1 ของ spec
  - ระยะ: ปุ่มในแถวห่างกัน `gap-2`
  - กรอบ focus: `focus-visible:outline-2 outline-offset-2 outline-ink`
- [ ] **Step 2: ทำหน้าดูตัวอย่างชั่วคราว** ที่ `/__spike/ui` แสดงทุก component ทั้ง light และ dark
  - ตรวจด้วยมือว่าแถวไม่ปนขนาด
  - ตรวจว่า `disabled` ไม่ใช้ opacity
  - ตรวจว่า `useConfirm` ปิดด้วย Escape ได้แล้ว focus กลับไปที่ปุ่มที่เปิด
- [ ] **Step 3:** `npm run typecheck && npm run build` ต้องผ่าน แล้ว commit `feat: shared ui components over liquid glass`

### Task 6: Server — การแจ้งเตือน (spec ข้อ 9)

**Files:**
- Create: `src/shared/activity.ts`, `src/worker/http/activity.ts`, `test/worker/activity.test.ts`
- Modify: `src/shared/protocol.ts`, `src/worker/do/userhub.ts`, `src/worker/friends/service.ts`, `src/worker/http/login.ts`, `src/worker/index.ts`

**Interfaces (Produces):**
```ts
// shared/activity.ts
export type ActivityKind = 'friend.request' | 'friend.accepted' | 'login.request' | 'login.new' | 'admin.storage';
export type ActivityResolution = 'accepted' | 'declined' | 'blocked' | 'approved' | 'denied' | 'expired';
export interface ActivityActor { userId: string; username: string; profileName: string; isFriend: boolean } // บัญชีที่ถูกลบ: username ''
export interface ActivityItem {
  id: string; kind: ActivityKind; createdAt: number; actor: ActivityActor | null; refId: string | null;
  data: { deviceLabel?: string; method?: 'password' | 'admin_code'; expiresAt?: number };
  resolution: ActivityResolution | null; resolvedAt: number | null;
}
export interface ActivityPage { items: ActivityItem[]; seenAt: number; unseen: number; hasMore: boolean }
// protocol.ts ServerMsg เพิ่ม
| { t: 'activity.changed' } | { t: 'activity.seen'; seenAt: number }
// UserHub RPC (ทุกตัวที่เปลี่ยนข้อมูลจะ deliver activity.changed ไปทุก socket ของคนนั้น)
activityAdd(i: { kind: ActivityKind; actorUserId: string | null; refId: string | null; data?: ActivityItem['data']; createdAt?: number }): Promise<string | null>;
//   ถ้ามีรายการที่ยังไม่ resolve ซึ่ง (kind, refId) เดียวกันอยู่แล้ว คืน null และไม่เพิ่ม · เก็บล่าสุด 200 รายการ
activityResolve(kind: ActivityKind, refId: string, resolution: ActivityResolution): Promise<boolean>;
activityPage(before: number | null, limit: number): Promise<{ rows: ActivityRow[]; seenAt: number; unseen: number; hasMore: boolean }>;
activityMarkSeen(at: number): Promise<number>; // ค่าเพิ่มอย่างเดียว · deliver activity.seen
// HTTP
GET  /api/activity?before=<createdAt>&limit=<1..50, ค่าตั้งต้น 30>  → 200 ActivityPage
POST /api/activity/seen  { at: number }                              → 204
```

- [ ] **Step 1: เขียน `activity.test.ts` (ต้อง fail ก่อน)** ใช้ helper ใน `test/worker/helpers.ts`
  1. **คำขอใหม่:** A ส่งคำขอถึง B แล้ว B `GET /api/activity` ต้องได้ `friend.request` ที่ actor = A, resolution null และ unseen 1 ส่วน socket ของ B ต้องได้ `activity.changed`
  2. **รับคำขอ:** B รับแล้ว รายการของ B ต้องได้ resolution `'accepted'` ส่วน A ต้องได้ `friend.accepted` ที่ actor = B
  3. **ปฏิเสธ:** B ปฏิเสธ รายการของ B ได้ `'declined'` และ A ต้องไม่ได้รายการใด ๆ
  4. **บล็อก:** B บล็อก A ตอนคำขอค้างอยู่ ได้ `'blocked'`
  5. **คำขอเข้า:** `POST /login/request` สำหรับ A แล้ว A ต้องได้ `login.request` ที่ data.deviceLabel และ data.expiresAt มีค่า
     - หลัง `login.decide` approve ได้ `'approved'`
     - คำขอที่หมดอายุแล้วตอน `GET` ได้ `'expired'`
  6. **เข้าด้วยรหัสผ่าน:** เข้าด้วยรหัสผ่านแล้วได้ `login.new` ที่ method `'password'` ส่วนเข้าด้วยโค้ดจาก admin ได้ `'admin_code'`
  7. **เห็นแล้ว:** `POST /api/activity/seen {at: now}` แล้ว unseen 0 และ socket อีกเครื่องของคนเดียวกันได้ `activity.seen`
  8. **ไม่เป็นเพื่อนแล้ว:** A ลบเพื่อน B แล้ว `friend.accepted` ของ A ต้องได้ actor.isFriend false
  9. **บัญชีที่ถูกลบ:** admin ลบบัญชี A แล้วรายการของ B ที่ actor = A ได้ username `''` และ `GET` ไม่ error
  10. **คำขอเก่า:** มีแถว `relationships` สถานะ pending ที่ใส่ตรงลง D1 โดยไม่มีรายการ activity แล้ว `GET /api/activity` สองครั้ง ต้องได้ `friend.request` เพียงรายการเดียว
- [ ] **Step 2:** รัน `npx vitest run -c vitest.config.worker.ts test/worker/activity.test.ts` → FAIL
- [ ] **Step 3: ตารางใน UserHub**
  - `CREATE TABLE IF NOT EXISTS activity (id TEXT PRIMARY KEY, kind TEXT, actor_user_id TEXT, ref_id TEXT, data TEXT, created_at INTEGER, resolution TEXT, resolved_at INTEGER)` + index `(created_at)`
  - ค่า `activity_seen_at` เก็บใน `ctx.storage` แบบ KV
  - สร้างตารางตอน constructor ด้วย `ctx.storage.sql`
- [ ] **Step 4: ต่อจุดที่สร้างรายการ**
  - **`service.ts`:**
    - `sendRequest` (ตอนเกิดคำขอใหม่จริง) → `activityAdd` ที่ hub ของผู้รับ
    - `acceptRequest` → resolve + `activityAdd(friend.accepted)` ที่ผู้ส่ง
    - `declineRequest` และ `blockUser` → resolve
  - **`login.ts`:**
    - สร้างคำขอ → `activityAdd(login.request, refId=requestId)`
    - เข้าด้วยรหัสผ่านหรือโค้ด → `activityAdd(login.new)`
  - **`userhub.ts`:** `decideLogin` → resolve
  - **การเรียก hub:** ห่อด้วย try/catch ให้การ์ดเพื่อนกับการ login ยังสำเร็จแม้ hub ล่ม เหมือน `notify` เดิม
- [ ] **Step 5: เขียน route `activity.ts`**
  - **actor:** ดึงชื่อจาก D1 `users` และดู `isFriend` จาก `relationships` ด้วย query เดียวแบบ `IN (...)`
  - **รายการที่หมดอายุ:** `login.request` ที่เลย `expiresAt` แล้วแต่ยังไม่ resolve ให้คืน `'expired'` (คำนวณตอนอ่าน)
  - **คำขอเก่า:** ก่อนอ่าน ให้ `activityAdd` คำขอ pending ที่ส่งถึงเราจาก D1 (ใช้ refId = requester id จึงไม่ซ้ำ)
- [ ] **Step 6:** รัน `npm run test:worker` → ผ่านทั้งหมด (test เดิม 132 ต้องไม่ถอย)
- [ ] **Step 7: Commit** `feat: per-user activity log in UserHub with api and socket events`

### Task 7: Server — ปิดแจ้งเตือนห้อง และสถานะห้องที่ปิด (spec ข้อ 6.4, 7.2, 9.4)

**Files:**
- Modify: `src/shared/protocol.ts`, `src/worker/http/rooms.ts`
- Create: `test/worker/rooms-notify.test.ts`

**Interfaces (Produces):**
```ts
// RoomSummary เพิ่ม
notify: 'all' | 'none';   // ค่าของเราใน room_members.notify
blockedByMe: boolean;     // relationships.status = 'blocked' และ blocked_by = เรา (ห้ามบอกว่าอีกฝั่งบล็อกเรา)
// HTTP
PATCH /api/rooms/:id/notify  { notify: 'all' | 'none' }  → 204 · ไม่ได้เป็นสมาชิก 404 · ค่าอื่น 400 · deliver rooms.changed ให้ตัวเอง
```

- [ ] **Step 1: เขียน test (ต้อง fail ก่อน)**
  - **ค่าตั้งต้น:** `notify` เป็น `'all'`
  - **PATCH:** `PATCH 'none'` แล้ว `GET /api/rooms` ได้ `'none'`
  - **ไม่ใช่สมาชิก:** ได้ 404
  - **ค่าแปลก:** ได้ 400
  - **blockedByMe:**
    - A บล็อก B: ฝั่ง A ได้ `blockedByMe:true` ฝั่ง B ได้ `false` และ `canSend` false ทั้งคู่
    - ลบเพื่อน: ได้ `false` ทั้งสองฝั่ง
- [ ] **Step 2:** FAIL → เขียน route → PASS ด้วยคำสั่ง `npx vitest run -c vitest.config.worker.ts test/worker/rooms-notify.test.ts`
- [ ] **Step 3: Commit** `feat: room notify setting and blocked-by-me flag in room summary`

### Task 8: เปลือกแอป + แท็บแชท (spec ข้อ 5.1, 7.1, 12) — Figma 01, D13, D16

**Files:**
- Rewrite: `src/client/AppShell.tsx`
- Create: `src/client/screens/Chats.tsx`, `src/client/components/FriendPicker.tsx`
- Modify: `src/client/rooms.tsx`, `src/client/main.tsx`

**Interfaces:**
- Consumes: `useNav`, `TabBar`, `LargeTitleBar`, `ListRow`, `Avatar`, `EmptyState`, `Banner`, `AppToaster`, `ConfirmProvider`, `listTime`, `countLabel`, `connBanner`
- Produces:
  - `Rooms` เพิ่ม `setNotify(roomId: string, notify: 'all' | 'none'): Promise<void>` และ `totalUnread: number`
  - `AppShell` mount หน้าแรกของสี่แท็บค้างไว้ (ซ่อนด้วย `hidden` ไม่ unmount) และแสดง `top(state)` ทับเมื่อ stack ไม่ว่าง ส่วน `TabBar` แสดงเฉพาะเมื่อ `depth === 0`

- [ ] **Step 1: `main.tsx` และ `AppShell`**
  - `main.tsx` ห่อด้วย `NavProvider initial={parsePath(location.pathname)}`
  - `AppShell` ใช้ `ConfirmProvider`, `AppToaster` และ `LoginApprovalDialog`
  - **ปุ่มออกจากระบบที่หัวจอเดิม:** เอาออก
  - **บนคอม:** เปลือกแอปเป็นคอลัมน์เดียวกลางจอ `mx-auto max-w-[560px]`
  - **`pendingAdd`:** ตามเดิม แต่ใช้ `useConfirm` แทน dialog ที่เขียนเอง
- [ ] **Step 2: `Chats.tsx`**
  - **หัวจอ:** `LargeTitleBar` "แชท" พร้อมปุ่ม + (`Plus`, aria-label "แชทใหม่") ที่เปิด `FriendPicker` เมื่อเลือกเพื่อนแล้ว `push({name:'room', roomId})`
  - **ค้นหา:** ช่องค้นหาธรรมดา (placeholder "ค้นหา") กรองชื่อห้อง และซ่อนเมื่อไม่มีห้อง
  - **แถว:** ตามข้อ 7.1 ของ spec
    - เวลาใช้ `listTime` ส่วนตัวเลขใช้ `countLabel`
    - ห้องที่ปิดแจ้งเตือนมีไอคอน `BellOff` ขนาด 14 สี `text-sub`
    - แถวต้องมี `aria-label` ที่บอกชื่อ ข้อความล่าสุด และจำนวนที่ยังไม่อ่าน
  - **ไม่มีห้อง:** `EmptyState` ตาม D13 ปุ่ม "แชร์ลิงก์ของฉัน" เรียก `shareMyLink` (Task 3) ถ้าได้ `'copied'` ให้ toast "คัดลอกแล้ว" ส่วน "เพิ่มด้วย username" ไป `push({name:'addFriend'})`
  - **สถานะการเชื่อมต่อ:** แสดงบรรทัดตาม `connBanner` ใต้หัวจอ
    - `connecting`: "กำลังเชื่อมต่อ…" พร้อม `LoaderCircle`
    - `failed`: Banner "เชื่อมต่อกับเซิร์ฟเวอร์ไม่ได้ ข้อความใหม่อาจยังไม่ขึ้น" พร้อมปุ่ม "ลองใหม่" ที่เรียก `reconnect`
    - `offline`: "ออฟไลน์อยู่"
- [ ] **Step 3: ตัวเลขบนแท็บ** แท็บแชทใช้ `totalUnread` ส่วนแท็บการแจ้งเตือนต่อใน Task 12 (ใส่ 0 ไว้ก่อน) แล้วแสดงบน `TabBar`
- [ ] **Step 4: ตรวจด้วยมือ** บน `npm run dev` สองหน้าต่าง
  - เปลี่ยนแท็บแล้วตำแหน่งเลื่อนของแชทยังอยู่
  - เปิด `/r/<id>` ตรง ๆ แล้วกด back ต้องกลับมาที่รายการ
  - เปิด devtools offline แล้วเห็น "ออฟไลน์อยู่"
- [ ] **Step 5:** `npm run typecheck && npm run build && npm run test:client` ต้องผ่าน แล้ว commit `feat: tab shell, navigator wiring and chats tab`

### Task 9: ห้องแชท ส่วนที่ 1 — layout, ฟอง, ช่องพิมพ์, สถานะ (spec ข้อ 7.2, 12) — Figma 02, D11 (ส่วนส่งไม่สำเร็จ), D12, D17–D19

**Files:**
- Rewrite: `src/client/screens/Room.tsx`, `src/client/components/MessageItem.tsx`, `src/client/components/Composer.tsx`
- Create: `src/client/components/ClosedRoomBar.tsx`

**Interfaces:**
- Consumes: `NavBar`, `Avatar`, `Banner`, `useConfirm`, `buildTimeline` (`groupStart`), `lastStatusId`, `keyboardInset`, `connBanner`, `RoomSummary.blockedByMe`
- Produces:
  - `MessageItem` props เพิ่ม `groupStart: boolean`, `showStatus: boolean` และ `onOpenMenu(anchor: HTMLElement): void` (Task 10 ใช้)
  - `Composer` props เพิ่ม `disabledReason: 'offline' | null`

- [ ] **Step 1: layout**
  - **การเลื่อน:** ส่วนที่เลื่อนได้มีส่วนเดียว
  - **หัวห้องกับช่องพิมพ์:** ใช้ `position:absolute` ลอยเหนือรายการ แบบ "ผ่าน" หรือ "ไม่ผ่าน" ตามผลใน Task 1
  - **padding:** บนและล่างของรายการเท่ากับความสูงของแถบทั้งสองบวก safe area
  - **คีย์บอร์ด:** ฟัง `visualViewport` resize/scroll แล้วตั้ง CSS var `--kb` = `keyboardInset(...)` ให้ช่องพิมพ์อยู่ที่ `bottom: var(--kb)`
- [ ] **Step 2: `NavBar`**
  - ชื่อพร้อม "›" แตะแล้ว `push({name:'friend', userId: peer.userId})`
  - ใต้ชื่อเป็นสถานะ "ออนไลน์" หรือ "กำลังพิมพ์…" (`aria-live="polite"`) ห้องที่ปิดไม่แสดงสถานะ
  - ห้องที่ปิดแจ้งเตือนมีไอคอน `BellOff`
- [ ] **Step 3: ฟอง** ตามข้อ 7.2 ของ spec
  - **ขนาดและการตัดบรรทัด:** `max-w-[75%]`, `rounded-[20px]`, `whitespace-pre-wrap` และ `[overflow-wrap:anywhere]`
  - **เวลาในฟอง:** มี "แก้ไขแล้ว" นำหน้าเวลาเมื่อข้อความถูกแก้
  - **ระยะ:** ใช้ `groupStart` เลือกระหว่าง 12 กับ 4 px
  - **สถานะ:** แสดงเฉพาะเมื่อ `id === lastStatusId` หรือเมื่อ status `'failed'`
  - **ส่งไม่สำเร็จ:** ฟองจาง พร้อมบรรทัด `text-danger` และไอคอน `RefreshCw` "ส่งไม่สำเร็จ · แตะเพื่อส่งอีกครั้ง" แตะแล้วเรียก `retry`
  - **ปุ่ม "…" ใต้ฟองแบบเดิม:** เอาออก
- [ ] **Step 4: Composer**
  - **ช่องพิมพ์:** textarea สูงตั้งแต่ 48 และยืดได้ถึง 5 บรรทัด
  - **ปุ่มส่ง:** `Button kind="primary" size="lg" iconOnly icon={ArrowUp} label="ส่ง"`
  - **Enter:** บนคอม (`matchMedia('(pointer: fine)')`) Enter คือส่ง Shift+Enter คือขึ้นบรรทัดใหม่ บนมือถือ Enter ขึ้นบรรทัดใหม่
  - **ระหว่างพิมพ์ด้วย IME:** ไม่ส่ง (`isComposing`)
  - **ตอนออฟไลน์:** `disabledReason 'offline'` ทำให้ปุ่มส่งเป็น disabled
  - **ก่อนรู้สถานะห้อง:** ช่องพิมพ์ยังใช้ไม่ได้จนกว่าจะรู้ `canSend` ซึ่งแก้ minor ใน ledger
- [ ] **Step 5: `ClosedRoomBar`**
  - **`blockedByMe`:** "คุณบล็อก {ชื่อ} อยู่ ส่งข้อความไม่ได้" พร้อมปุ่ม "ยกเลิกการบล็อก" (`api.unblockUser`)
  - **กรณีอื่น:** "ยังไม่ได้เป็นเพื่อนกัน ส่งคำขอเป็นเพื่อนเพื่อคุยต่อ" พร้อมปุ่ม "ส่งคำขอ" (`api.requestFriend(peer.username)` แล้ว toast "ส่งคำขอแล้ว")
- [ ] **Step 6: สถานะของห้อง**
  - **ออฟไลน์:** Banner `WifiOff` "ออฟไลน์อยู่ อ่านข้อความเดิมได้ ส่งได้เมื่อกลับมาออนไลน์"
  - **กำลังโหลด:** skeleton 7 ฟองตาม D18 ไม่มี shimmer ตอนลด motion
  - **โหลดไม่สำเร็จ:** หน้าตาม D19
  - **โหลดข้อความเก่าไม่สำเร็จ:** toast
  - **แถบเตือนรหัสผ่าน:** แสดงครั้งเดียวด้วย Banner ตามเดิม (`NUDGE_KEY`)
  - **ปุ่มเลื่อนลงล่างสุด:** `Button size="sm" iconOnly icon={ArrowDown}` พร้อมตัวเลขข้อความใหม่ โผล่เมื่ออยู่ห่างจากล่างสุดเกิน `clientHeight`
- [ ] **Step 7: ตรวจด้วยมือ** บน dev สองเครื่อง (ใช้ checklist ของแผน 1 ข้อ 2–4 และเพิ่ม)
  - ส่งข้อความไทยยาว 300 ตัวที่ไม่มีช่องว่าง และ URL ยาว แล้วฟองต้องไม่ล้นจอ
  - บน iPhone เปิดคีย์บอร์ดแล้วช่องพิมพ์ต้องอยู่เหนือคีย์บอร์ด และข้อความล่าสุดต้องไม่ถูกบัง
  - เลื่อนสุดบนสุดล่างแล้วทั้งหน้าต้องไม่เด้ง
- [ ] **Step 8:** `npm run typecheck && npm run build && npm test` ต้องผ่าน แล้ว commit `feat: chat room layout, bubbles, composer and room states`

### Task 10: ห้องแชท ส่วนที่ 2 — เมนูกดค้าง, ปัดตอบ, แก้ไข, ยกเลิกส่ง, toast (spec ข้อ 4.4, 7.2) — Figma D8–D11

**Files:**
- Create: `src/client/components/MessageMenu.tsx`
- Modify: `src/client/components/MessageItem.tsx`, `src/client/screens/Room.tsx`, `src/client/components/Composer.tsx`, `src/client/AppShell.tsx`

**Interfaces:**
- Consumes: `onOpenMenu` (Task 9), `swipeReplyState` / `EDGE_GUARD_PX` / `SWIPE_REPLY_PX`, `useConfirm`, `toast`, `copyText`, `Rooms.edit/unsend/retry`
- Produces: `MessageMenu(p: { anchor: HTMLElement; mine: boolean; canChange: boolean; onReply(): void; onCopy(): void; onEdit(): void; onUnsend(): void; onClose(): void })`

- [ ] **Step 1: กดค้าง 500 ms**
  - **สัมผัส:** `pointerType !== 'mouse'` ยกเลิกเมื่อขยับเกิน 8 px
  - **เมาส์:** `contextmenu` และมีปุ่ม "…" โผล่ตอน hover (`pointer: fine`)
  - **คีย์บอร์ด:** แต่ละข้อความโฟกัสได้ด้วย roving tabindex บนรายการ (`role="list"`) กด Enter หรือปุ่ม ContextMenu เพื่อเปิดเมนู
  - **ฟอง:** ใส่ `select-none` และ `[-webkit-touch-callout:none]`
- [ ] **Step 2: `MessageMenu`**
  - **component:** ใช้ `GlassDropdownMenu` แบบ controlled `open` ยึดกับฟอง ถ้าทำแบบนั้นไม่ได้โดยไม่แก้ kit ให้ใช้ `GlassPopupAnchor` / `GlassPopupSurface` ตามข้อ 11.2 ของ spec
  - **พื้นหลังตอนเปิด:** ทับด้วย overlay `bg-black/20 backdrop-blur-sm` ส่วนฟองยกขึ้นด้วย `shadow` และ `scale-[1.02]` (ฟองไม่ใช่กระจก จึงใช้ scale ได้) ตอนลด motion ไม่ยก
  - **รายการ:** ตอบกลับ (`Reply`), คัดลอก (`Copy`), แก้ไข (`Pencil`), เส้นคั่น, ยกเลิกส่ง (`Undo2`, destructive) แก้ไขกับยกเลิกส่งมีเฉพาะเมื่อ `mine && canChange`
- [ ] **Step 3: ปัดเพื่อตอบกลับ**
  - ใช้ `swipeReplyState` ระหว่าง tracking ให้ `translateX(min(dx, 72))` และแสดงไอคอน `Reply`
  - ปล่อยนิ้วตอนได้ `'trigger'` แล้วตั้ง reply
  - ตอนลด motion ไม่ทำการปัด
- [ ] **Step 4: แถบเหนือช่องพิมพ์ (`bg-surface rounded-2xl`)**
  - **ตอบกลับ:** "ตอบกลับ {ชื่อ}" พร้อมข้อความต้นทาง 1 บรรทัด และปุ่ม ✕
  - **แก้ไข:**
    - แถบขึ้นว่า "กำลังแก้ไขข้อความ" พร้อมไอคอน `Pencil` และปุ่ม ✕
    - ฟองที่กำลังแก้มีกรอบ `ring-2 ring-sub`
    - ปุ่มส่งเปลี่ยนเป็น `Check` (label "บันทึก")
- [ ] **Step 5: ยกเลิกส่ง**
  - เรียก `confirm({ title:'ยกเลิกส่งข้อความนี้?', body:'ข้อความจะหายจากทุกเครื่อง {ชื่อ} จะเห็นว่า "ยกเลิกข้อความแล้ว" แต่แจ้งเตือนที่ไปถึงแล้วอาจยังค้างอยู่', confirmLabel:'ยกเลิกส่ง', cancelLabel:'เก็บไว้', destructive:'confirm', focus:'cancel' })`
  - ถ้าผลเป็น `true` ให้เรียก `unsend` ถ้าเป็น `false` หรือ `null` ไม่ต้องทำอะไร
- [ ] **Step 6: toast**
  - **คัดลอก:** "คัดลอกแล้ว"
  - **แก้ไขหรือยกเลิกส่งไม่สำเร็จ:** "ทำไม่สำเร็จ ลองอีกครั้ง"
  - **ข้อความจากห้องอื่น:** ใส่ใน `AppShell`
    - ฟัง `events` ที่ `message.created` จากคนอื่น ในห้องที่ไม่ใช่ห้องที่เปิดอยู่ และห้องนั้นต้องมี `notify === 'all'`
    - แสดง toast ชื่อพร้อมข้อความ 1 บรรทัด และ `action {label:'เปิด'}` ที่เรียก `push({name:'room', roomId})`
    - ไม่แสดงตอนอยู่ในแท็บแชทหน้าแรก
- [ ] **Step 7: ตรวจด้วยมือ**
  - กดค้างข้อความสุดท้ายแล้วเมนูต้องอยู่ในจอทั้งหมด
  - ปัดตอบได้
  - ปัดจากขอบซ้าย 0–24 px ต้องไม่ตอบกลับ
  - Escape ปิดเมนูได้
  - แก้ไขและยกเลิกส่งแล้วอีกเครื่องเห็นทันที
- [ ] **Step 8:** `npm run typecheck && npm run build` ต้องผ่าน แล้ว commit `feat: message menu, swipe to reply, edit and unsend confirm`

### Task 11: เพื่อน, หน้าของเพื่อน, เพิ่มเพื่อน (spec ข้อ 6.3, 6.4) — Figma 04, 05, 06, D15

**Files:**
- Rewrite: `src/client/screens/Friends.tsx`
- Create: `src/client/screens/FriendPage.tsx`, `src/client/screens/AddFriend.tsx`
- Delete: `src/client/components/FriendActions.tsx` (ย้ายไป FriendPage)

**Interfaces:**
- Consumes: `api.friends()`, `api.removeFriend/blockUser/unblockUser/requestFriend`, `usernameFromInput`, `isUsernameFormat`, `useConfirm`, `Switch`, `Rooms.setNotify`, `Rooms.isOnline`, `shareMyLink` (Task 3)

- [ ] **Step 1: แท็บเพื่อน**
  - **หัวจอ:** `LargeTitleBar` "เพื่อน" พร้อมปุ่ม + (aria-label "เพิ่มเพื่อน") ที่ไป `push({name:'addFriend'})`
  - **ค้นหา:** ช่องค้นหา กรองชื่อและ username
  - **รายการ:** หัวข้อ "เพื่อน N คน" ตามด้วย `ListRow` (Avatar 48 + จุดออนไลน์จาก `isOnline`) แตะแล้ว `push({name:'friend'})`
  - **ไม่มีเพื่อน:** `EmptyState` ตาม D15
  - **คำขอ:** ไม่แสดงในแท็บนี้
- [ ] **Step 2: `FriendPage`**
  - **ส่วนบน:** Avatar 96, ชื่อ 28 Bold, username แตะแล้วคัดลอก (toast) และสถานะ
  - **ปุ่ม "แชท":** primary lg `MessageCircle` ไป `push({name:'room'})` ปุ่มนี้แสดงแม้ห้องจะปิด เพราะยังอ่านได้
  - **กลุ่ม `bg-surface rounded-2xl`:**
    - `Switch` "ปิดแจ้งเตือนห้องนี้" (`notify==='none'`) เรียก `setNotify`
    - ลบเพื่อน: confirm ตามข้อความใน `FriendActions` เดิม
    - บล็อก: `text-danger` + confirm destructive
  - **ห้องที่ปิด:** เปลี่ยนเป็น "ยกเลิกการบล็อก" หรือ "ส่งคำขออีกครั้ง"
- [ ] **Step 3: `AddFriend`**
  - **ลิงก์ของฉัน:** username 28 Bold พร้อมปุ่ม "แชร์ลิงก์" (primary lg `Share`) และ "คัดลอก" (secondary lg `Copy`)
  - **เพิ่มด้วย username:** `TextField` "username หรือลิงก์ของเพื่อน" + ปุ่ม "ส่งคำขอ" lg ในแถวเดียวกัน
    - ตรวจรูปแบบแล้วขึ้น error เดิม "ใส่ username เต็ม ๆ หรือวางลิงก์ของเพื่อน เช่น jean-k3x9pq"
    - เมื่อสำเร็จ แสดง `Check` + "ส่งคำขอถึง {username} แล้ว"
    - การตอบกลับเหมือนเดิมทุกกรณี เพื่อไม่ให้ไล่เดา username ได้
  - **คำขอที่ส่งไปแล้ว:** `ListRow` ที่ subtitle เป็น `{username} · รอตอบ`
- [ ] **Step 4: ตรวจด้วยมือ**
  - วางลิงก์ `/add/...` ลงในช่องแล้วส่งได้
  - บล็อกจากหน้าของเพื่อนแล้วห้องแสดง `ClosedRoomBar` แบบ `blockedByMe`
  - ปิดแจ้งเตือนแล้วไม่มี toast จากห้องนั้น
- [ ] **Step 5:** `npm run typecheck && npm run build` ต้องผ่าน แล้ว commit `feat: friends tab, friend page and add friend`

### Task 12: แท็บการแจ้งเตือน (spec ข้อ 9) — Figma 03, D7, D14

**Files:**
- Create: `src/client/activity.tsx`, `src/client/screens/Activity.tsx`
- Rewrite: `src/client/components/LoginApprovalDialog.tsx`
- Modify: `src/client/api.ts`, `src/client/AppShell.tsx`

**Interfaces:**
- Consumes: `ActivityPage` / `ActivityItem` (Task 6), `activity.changed` / `activity.seen`, `useConfirm`, `countdown`
- Produces:
  - `api.activity(before?: number): Promise<ActivityPage>` และ `api.activitySeen(at: number): Promise<null>`
  - `useActivity(): { items: ActivityItem[] | null; unseen: number; seenAt: number; loadMore(): Promise<void>; markSeen(): void; refresh(): Promise<void> }`

- [ ] **Step 1: `ActivityProvider`**
  - โหลดตอน mount และเมื่อได้ `activity.changed` หรือ reconnect
  - ได้ `activity.seen` แล้วตั้ง `unseen=0` และ `seenAt` ใหม่
  - ตัวเลขบนแท็บการแจ้งเตือนใช้ `unseen`
- [ ] **Step 2: หน้า `Activity`**
  - **การเปิดดู:** เปิดแท็บแล้วเรียก `markSeen()` ทันที แต่จำ `seenAt` ตอนที่เปิดไว้แบ่งหัวข้อ "ใหม่" (รายการที่ `createdAt > seenAtAtOpen` หรือยัง resolve ไม่ได้และรอให้ทำ) กับ "ก่อนหน้า" จนกว่าจะออกจากแท็บ
  - **แต่ละชนิด:** ข้อความ ปุ่ม และ resolution ตามตารางในข้อ 9.1 ของ spec
    - ปุ่มเป็น `Button size="sm"` ที่เรียก endpoint เดิม
    - บล็อกอยู่ใน "…" แล้ว confirm
    - `actor.isFriend === false` หรือ `username === ''` ไม่มีปุ่มและแตะไม่ได้ ส่วนบัญชีที่ถูกลบ (`username === ''`) แสดงชื่อเป็น "บัญชีที่ถูกลบ"
    - ข้อยกเว้น: `friend.request` ที่ยังไม่ resolve ยังกดได้ เพราะคนขอยังไม่ได้เป็นเพื่อน
  - **ไม่มีรายการ:** `EmptyState` ตาม D14
- [ ] **Step 3: `LoginApprovalDialog`**
  - ใช้ GlassDialog alert ตาม D7 ผ่าน `useConfirm`
    - title: `${deviceLabel} ขอเข้าบัญชีของคุณ`
    - body: `ถ้าไม่ใช่คุณ ให้กดปฏิเสธ คำขอนี้หมดอายุใน ${countdown}`
    - confirmLabel: 'อนุญาต', cancelLabel: 'ปฏิเสธ', focus: 'cancel'
  - `true` คืออนุญาต ส่วน `false` หรือ `null` (Escape) คือปฏิเสธ
  - คงคิวและการปิดเองเมื่อหมดเวลาไว้ตามเดิม
- [ ] **Step 4: ตรวจด้วยมือ** สองเครื่อง
  - ส่งคำขอเพื่อนแล้วตัวเลขขึ้นบนอีกเครื่อง
  - เปิดแท็บแล้วตัวเลขหายทั้งสองเครื่องของผู้รับ
  - รับจากรายการแล้วห้องโผล่
  - ขออนุญาตเข้าจากเบราว์เซอร์ที่สามแล้วได้ dialog และมีรายการในแท็บ
- [ ] **Step 5:** `npm run typecheck && npm run build && npm test` ต้องผ่าน แล้ว commit `feat: activity tab with unseen badge and login approval dialog`

### Task 13: แท็บเพิ่มเติมและหน้าย่อย (spec ข้อ 6.5) — Figma 07

**Files:**
- Create: `src/client/screens/More.tsx`, `src/client/screens/more/{Profile,Password,Devices,Blocked,Admin}.tsx`
- Delete: `src/client/screens/Settings.tsx` (ย้ายเนื้อหาไปหน้าย่อย ส่วน `AdminPanel` ใช้ต่อใน `Admin.tsx`)

**Interfaces:**
- Consumes: `useSession` (`me`, `refreshMe`, `logout`), `api.sessions/revokeSession/setPassword/updateProfile/friends/unblockUser`, `useConfirm`, `isStandalone` (Task 3), `shareMyLink` (Task 3)

- [ ] **Step 1: `More`**
  - **โปรไฟล์:** แถว Avatar 56 พร้อมชื่อและ username ที่แตะคัดลอกได้ แตะแถวแล้วไป `/more/profile`
  - **แถบเตือน:** ถ้า `!me.hasPassword` แสดง Banner "ยังไม่ได้ตั้งรหัสผ่าน" / "ตั้งไว้ เผื่อเครื่องหายจะได้กลับเข้ามาได้" พร้อมปุ่ม "ตั้งเลย"
  - **กลุ่ม:**
    - "บัญชีและความปลอดภัย": รหัสผ่าน (ยังไม่ได้ตั้ง / ตั้งแล้ว), อุปกรณ์ (N เครื่อง), บัญชีที่บล็อก (N)
    - "แอป": ติดตั้งบนหน้าจอโฮม ซ่อนเมื่อเปิดแบบ standalone
    - "admin": แสดงเมื่อ `me.isAdmin`
    - ออกจากระบบ `danger`
- [ ] **Step 2: ยืนยันออกจากระบบ**
  - **ถ้า `!me.hasPassword` และ `sessions.length === 1`:**
    - เรียก `confirm({ title:'ออกแล้วอาจกลับเข้ามาไม่ได้', body:'ยังไม่ได้ตั้งรหัสผ่าน และไม่มีเครื่องอื่นที่เข้าบัญชีนี้อยู่ ถ้าออกตอนนี้ จะเข้าบัญชีนี้ได้อีกทางเดียวคือขอโค้ดจาก admin', confirmLabel:'ตั้งรหัสผ่านก่อน', cancelLabel:'ออกจากระบบ', destructive:'cancel', focus:'confirm' })`
    - true ไป `/more/password` ส่วน false ให้ logout
    - Escape ต้องปิด dialog โดยไม่ logout ดังนั้น `useConfirm` ต้องแยก "ปิด" ออกจาก "กด cancel": ให้ resolve เป็น `null` เมื่อปิดด้วย Escape (Task 5 ใช้ `Promise<boolean | null>` และผู้เรียกอื่นถือว่า `null` = ไม่ทำ)
  - **กรณีอื่น:** "ออกจากระบบเครื่องนี้?" / "ออกจากระบบ" (`destructive:'confirm'`) / "ยกเลิก"
  - **ถ้า logout ไม่สำเร็จ:** toast พร้อม action "ลองใหม่"
- [ ] **Step 3: หน้าย่อย** ย้าย logic เดิมจาก `Settings.tsx` มาใช้ `TextField`, `Button` และ `ListRow`
  - **Password:** checkbox "ออกจากระบบเครื่องอื่นทั้งหมด" เป็น `<input type="checkbox">` ที่ใช้ token
  - **Profile:** แยกข้อความ "บันทึกแล้ว" ออกจาก error ของ `refreshMe` ซึ่งแก้ minor ใน ledger
- [ ] **Step 4:** `npm run typecheck && npm run build` ต้องผ่าน แล้ว commit `feat: more tab with account, devices, blocked and logout confirm`

### Task 14: หน้าตอนยังไม่ login + คู่มือติดตั้ง + `/add` ใน Safari (spec ข้อ 6.1–6.3, 14) — Figma D1–D6

**Files:**
- Create: `src/client/screens/{Install,Created,Waiting,AddLanding}.tsx`
- Rewrite: `src/client/screens/Start.tsx`, `src/client/screens/HaveAccount.tsx`
- Modify: `src/client/App.tsx`

**Interfaces:**
- Consumes: `shouldShowInstallGate`, `isIos`, `inAppBrowser`, `INSTALL_SKIP_KEY`, `usernamePreview`, `countdown`, `TextField`, `Button`, `useNav`, `parsePath`

- [ ] **Step 1: ลำดับใน `App.tsx` ตอน `auth.state === 'out'`**
  - **มาจาก `/add/:username`:**
    - iOS ที่ไม่ใช่ standalone และยังไม่ข้าม → `AddLanding` มีปุ่มคัดลอก username ข้อความ "มีแอปบนหน้าจอโฮมแล้ว? คัดลอก username นี้ไปวางในแท็บเพื่อน" ปุ่ม "ติดตั้งแอปก่อน" (ไป Install) และปุ่ม "ใช้ใน Safari ต่อ"
    - กรณีอื่น → ไปตามลำดับปกติด้านล่าง
  - **`shouldShowInstallGate` เป็น true:** → `Install`
  - **กรณีอื่น:** → `Start`
  - **route `signin` / `signinWait`:** ให้ `NavProvider` เปิดได้เหมือนตอน login แล้ว
- [ ] **Step 2: `Install`** ตาม D1
  - สามขั้นพร้อมไอคอน `Share`, `SquarePlus` และ `Smartphone`
  - กล่องเตือน "อย่าลบไอคอนแอปถ้ายังไม่ได้ตั้งรหัสผ่าน"
  - ปุ่ม "ใช้ใน Safari ต่อ" ตั้ง `localStorage[INSTALL_SKIP_KEY]='1'`
  - **ถ้าเป็นเบราว์เซอร์ในแอปอื่น:** ขั้นที่ 1 เปลี่ยนเป็น "แตะ ••• แล้วเลือกเปิดใน Safari"
  - **ตอน login แล้ว (เปิดจากเพิ่มเติม):** แสดงเป็นหน้าซ้อนพร้อม `NavBar` และไม่มีปุ่มข้าม
- [ ] **Step 3: `Start`** ตาม D2/D3
  - wordmark "Null[Chat]" ชั่วคราว
  - `TextField` "ชื่อโปรไฟล์" ที่มี hint "ใช้ตัวอักษรภาษาอังกฤษ เพื่อนจะเห็นชื่อนี้" และ "username ของคุณ: **{usernamePreview}** (ระบบเติม 6 ตัวท้ายให้)"
  - error เป็นข้อความเดิม และเพิ่ม "ข้อความแชทยังพิมพ์ภาษาไทยได้ตามปกติ" เมื่อเป็น `not_english`
  - ปุ่ม "สมัคร" (disabled เมื่อชื่อไม่ผ่าน) และ "มีบัญชีอยู่แล้ว" (ghost)
- [ ] **Step 4: `Created`** ตาม D4
  - ปุ่ม "ตั้งรหัสผ่านเลย" ไป `/more/password` แล้วกลับมาที่หน้านี้ เก็บ flag ใน state ของ App
  - ถ้าไม่ใช่ standalone บน iOS ให้เพิ่มบรรทัดเรื่องการย้ายเข้าแอปตามข้อ 6.1 ของ spec
- [ ] **Step 5: `HaveAccount` และ `Waiting`** ตาม D5/D6
  - **`HaveAccount`:** สลับระหว่างสองทางได้ และช่อง username ใช้ `usernameFromInput`
  - **`Waiting`:**
    - นับถอยหลังด้วย `countdown(expiresAt - now)` ทุกวินาที
    - ถูกปฏิเสธหรือหมดเวลาแล้วแสดงข้อความพร้อมปุ่ม "ขอใหม่"
    - ช่องโค้ดจาก admin กางได้ด้วย `aria-expanded`
    - poll เหมือนเดิม
- [ ] **Step 6: ตรวจด้วยมือ**
  - Safari บน iPhone (ไม่ใช่ standalone) ต้องเห็น Install และ "ใช้ใน Safari ต่อ" ต้องจำไว้
  - Chrome บนคอมไม่เห็น Install
  - `/add/<u>` ใน Safari บน iPhone ต้องเห็น AddLanding
  - สมัครด้วย "จีน" ต้องเห็น error
  - เข้าจากหน้าต่างที่สองด้วยการขออนุญาตได้
- [ ] **Step 7:** `npm run typecheck && npm run build` ต้องผ่าน แล้ว commit `feat: signed-out screens, install guide and add-link landing`

### Task 15: เก็บงาน a11y + ลบโค้ดเก่า + deploy dev + ตรวจรับ (spec ข้อ 13, 17)

**Files:**
- Delete: `src/client/screens/{Rooms,SpikeGlass}.tsx`, หน้าตัวอย่าง `/__spike/*` และ route ชั่วคราวใน `App.tsx`
- Modify: ไฟล์ที่ตรวจเจอปัญหา, `README.md` (ส่วน UI กับ dev), ท้ายไฟล์แผนนี้ (ผลตรวจรับ)

- [ ] **Step 1: ตรวจ a11y ทุกหน้า**
  - **คีย์บอร์ดล้วน:** แท็บใช้ลูกศรได้, ข้อความใช้ Enter เปิดเมนูได้, dialog ล็อก focus แล้วคืนให้ปุ่มที่เปิด และ Escape ปิดได้
  - **VoiceOver บน iPhone:** ปุ่มที่มีแต่ไอคอนต้องมีชื่อ และ "กำลังพิมพ์" กับ toast ต้องถูกอ่าน
  - **ลด motion:** ต้องไม่มีการยกฟอง การปัด shimmer และ view transition
  - **ขนาดตัวอักษรใหญ่สุดของ iOS:** layout ต้องไม่ทับกัน
  - **dark mode:** ทุกหน้าต้องไม่มีสีที่ไม่ใช่ token (`rg '#[0-9a-fA-F]{3,6}' src/client --glob '*.tsx'` ต้องว่าง)
- [ ] **Step 2: ลบไฟล์และ route ชั่วคราว** แล้ว `npm run typecheck && npm run build && npm test` ต้องผ่าน (test เดิมของ worker และ client ต้องไม่ถอย)
- [ ] **Step 3: deploy ขึ้น dev** ด้วย `npm run build && npx wrangler deploy` แล้ว `curl -s https://null-chat-dev.purin-tae1997.workers.dev/api/health` ต้องได้ `{"ok":true}` และ `/manifest.webmanifest` ต้องได้ 200
- [ ] **Step 4: Jean ตรวจรับบน iPhone (standalone) + Mac** ตาม checklist และบันทึกผลท้ายไฟล์นี้
  - [ ] ติดตั้งจาก Safari ตามคู่มือแล้วเปิดเป็นแอปได้ ชื่อและไอคอนถูก
  - [ ] สมัคร ได้ username ที่ตรงกับที่เห็นตอนพิมพ์ และคัดลอกได้
  - [ ] แชร์ลิงก์จาก iPhone ไป Mac แล้ววาง username หรือลิงก์ในแท็บเพื่อนบน Mac ได้ ส่วนเปิด `/add/` ใน Safari บน iPhone เห็นหน้าคัดลอก
  - [ ] รับคำขอจากแท็บการแจ้งเตือน ตัวเลขบนแท็บหายทุกเครื่องเมื่อเปิดดู
  - [ ] คุยกัน: กดค้างข้อความสุดท้ายแล้วเมนูไม่ถูกตัดขอบ, ปัดตอบได้, แก้ไขได้, ยกเลิกส่งต้องยืนยัน และอีกฝั่งเห็นทันที
  - [ ] บน iPhone หน้าแชทไม่เลื่อนไปทั้งหน้า คีย์บอร์ดไม่บังช่องพิมพ์ และปัดจากขอบเพื่อย้อนกลับได้ (หรือบันทึกว่าไม่มี)
  - [ ] บล็อกจากหัวห้อง → หน้าของเพื่อน → บล็อก แล้วห้องแสดงแผ่นที่ถูกต้องทั้งสองฝั่ง ยกเลิกการบล็อกได้
  - [ ] ปิดแจ้งเตือนห้อง แล้วไม่มี toast จากห้องนั้น
  - [ ] เปิดโหมดเครื่องบินแล้วเห็นแถบออฟไลน์ และปุ่มส่งกดไม่ได้ ปิดโหมดเครื่องบินแล้วกลับมาปกติ ไม่มีข้อความเบิ้ล
  - [ ] สลับเป็น dark mode ทั้งเครื่องแล้วทุกหน้าอ่านได้
  - [ ] ออกจากระบบโดยไม่มีรหัสผ่านต้องเห็นคำเตือนแรง
- [ ] **Step 5: Commit** `chore: ui plan cleanup, a11y pass and dev acceptance`

---

## ผลทดลองกระจก (Task 1)

**ผลของ Jean บน iPhone ในโหมด standalone (2026-12-11):**

| ข้อ | ผล |
|---|---|
| 1. กระจกวาดภาพใหม่ตามข้อความที่เลื่อนผ่าน | ผ่าน |
| 2. ลื่น | ผ่าน |
| 3. ตัวหนังสือไทยบนกระจก | คม |
| 4. ปัดจากขอบซ้ายแล้ว `history.back()` ทำงาน | ยังไม่ได้ลอง Jean จะลองตอน Task 15 |

**ข้อสรุป:** ผ่าน Task 9 จึงใช้แบบ "ผ่าน" ในข้อ 11.3 ของ spec

**สิ่งที่เปลี่ยนจากแบบ "ผ่าน" เดิม (Jean เห็นเองจากหน้าทดลอง):**
- **อาการ:** หัวห้องโปร่งใสกับแถบ 24 px ใต้หัวห้องทำให้เห็นรอยต่อเป็นเส้น และชื่อทับข้อความที่เลื่อนผ่าน Jean บอกว่า "scroll edge ไม่เนียนเลยเห็นเป็นเส้นเลย"
- **วิธีแก้:**
  - เปลี่ยนเป็นแบบ scroll edge ของ iOS 26 คือชั้นเดียวต่อเนื่องจากขอบบนสุดของจอ
  - ชั้นนี้เบลอพื้นหลังและทับด้วยสี `bg` โปร่งแสง ทึบหลังแถบ แล้วจางหายด้วย mask แบบ ease หลายจุด ไม่มีเส้นคั่น
  - ด้านล่างทำแบบเดียวกันกลับด้าน
  - สลับเป็นแบบ "ไม่ผ่าน" ได้ด้วยค่า `CHROME` ใน `src/client/ui/TopBar.tsx`

**ผลใน iOS Simulator (iPhone 17, iOS 27.0) ที่ Jean ขอเพิ่ม:**
- **Safari:** ปัดจากขอบแล้วย้อนได้ แต่หน้าเหมือนโหลดใหม่ (`popstate` ไม่ขึ้น) กระทบเฉพาะคนที่ใช้ใน Safari ต่อ
- **แอปบนหน้าจอโฮม:** ปัดจากขอบแล้ว `popstate` ขึ้น 1 ท่าปัดของระบบจึงใช้แทนการเขียน gesture เองได้ตามข้อ 5.3
- **เปิดแอปครั้งแรก:** จอขาวราว 15 วินาที ใส่สีพื้นใน `index.html` ใน Task 15

## ผลตรวจรับ (Task 15)

**ผลของ Jean (2026-12-12):** "ผ่านหมด" ครบ 15 ข้อ บน iPhone (แอปบนหน้าจอโฮม) และ Mac ผลส่งต่อมาผ่าน session "แอพแชทของตัวเอง"

**สิ่งที่ตรวจ:** dev version `e0c92ecf` จาก commit `80a5275` บน `feat/ui`
- **test:** worker 160 ข้อ client 483 ข้อ
- **typecheck และ build:** ผ่าน
- **ขนาด JS:** 236 KB หลัง gzip ยังมีคำเตือน chunk เกิน 500 kB

| ข้อ | ผล |
|---|---|
| 1. ติดตั้งจาก Safari ตามคู่มือแล้วเปิดเป็นแอปได้ ชื่อและไอคอนถูก | ผ่าน |
| 2. สมัครแล้วได้ username ตรงกับที่เห็นตอนพิมพ์ และคัดลอกได้ | ผ่าน |
| 3. แชร์ลิงก์จาก iPhone ไป Mac แล้ววางในแท็บเพื่อนได้ ส่วน `/add/` ใน Safari บน iPhone เห็นหน้าคัดลอก | ผ่าน |
| 4. รับคำขอจากแท็บแจ้งเตือน ตัวเลขบนแท็บหายทุกเครื่อง | ผ่าน |
| 5. เมนูของข้อความสุดท้ายไม่ถูกตัดขอบ ปัดตอบได้ แก้ไขได้ ยกเลิกส่งต้องยืนยันและอีกฝั่งเห็นทันที | ผ่าน |
| 6. หน้าแชทไม่เลื่อนไปทั้งหน้า คีย์บอร์ดไม่บังช่องพิมพ์ ปัดจากขอบเพื่อย้อนกลับได้ (ข้อ 4 ที่ค้างจากผลทดลองกระจก) | ผ่าน |
| 7. บล็อกจากหัวห้อง → หน้าของเพื่อน แล้วห้องแสดงแถบถูกทั้งสองฝั่ง ยกเลิกการบล็อกได้ | ผ่าน |
| 8. ปิดแจ้งเตือนห้องแล้วไม่มี toast จากห้องนั้น | ผ่าน |
| 9. โหมดเครื่องบิน: เห็นแถบออฟไลน์ กดส่งไม่ได้ กลับมาปกติ ไม่มีข้อความเบิ้ล | ผ่าน |
| 10. dark mode ทั้งเครื่องแล้วทุกหน้าอ่านได้ และแถบของ Safari เปลี่ยนสีตาม | ผ่าน |
| 11. ออกจากระบบตอนยังไม่มีรหัสผ่านต้องเห็นคำเตือนแรง | ผ่าน |
| 12. B ส่งคำขอแล้วบล็อก A ทีหลัง: A ไม่เห็นคำขอนั้นในแท็บแจ้งเตือน | ผ่าน |
| 13. สมัครผ่าน `/add/` ตอนไม่มีเน็ต: ขึ้นว่าส่งไม่สำเร็จพร้อมลองใหม่ | ผ่าน |
| 14. ออกจากระบบตอนมี toast ค้าง: toast หายไปด้วย | ผ่าน |
| 15. ไอคอนแท็บที่เลือกอยู่เข้มและหนาขึ้น | ผ่าน ใช้ต่อตามนี้ |

**เรื่องที่ตัดสินแทน Jean ระหว่างทำ:** Jean ยืนยันว่า "ผ่านหมดแล้ว" รวมถึงเรื่องเหล่านี้ (ส่งต่อผ่าน session "Null[Chat] UX/UI design")
- ซ่อนคำขอจากบัญชีที่ถูกลบ
- ขั้นที่ 3 ของคู่มือติดตั้งเปลี่ยนตามคนอ่าน
- ปุ่มย้อนกลับและ + ใช้สีของ kit
- kit อ่าน "Close" และ "Loading" เป็นภาษาอังกฤษ

รายการทั้งหมด:
- **R1–R9:** ตัดสินก่อนเริ่ม
  - history model ที่แท็บแชทเป็นฐานเสมอ (R1)
  - seed ของ deep link ให้ย้อนกลับไม่ออกจากแอป (R2)
  - `useConfirm` รับ ReactNode และ AbortSignal (R3)
  - ฉากหลังมัวใช้ token (R5)
  - ค่า refId ของ activity (R7)
  - คนทำไม่ deploy หรือ push (R8)
  - ข้อที่ต้องใช้เครื่องจริงรวมไว้ในการตรวจรับนี้ (R9)
- **R10–R13:** kit และ type scale
  - **R10:** ไฟล์ kit คัดลอกตรงตัวจาก registry เพราะ shadcn@4.24.1 เขียนไฟล์เสีย ห้ามรัน `shadcn add --overwrite`
  - **R11:** แยก typecheck เป็น worker กับ client
  - **R12:** ล็อก `@ui-sdk/*` ที่ `0.1.0-beta.13`
  - **R13:** line-height ตามตารางข้อ 10.2
- **R14:** เพิ่มการตรวจใน iOS Simulator
- **R15:** แถบลอยแบบ scroll edge ของ iOS 26
- **R17:** cursor ของแท็บแจ้งเตือนเป็นแบบ compound
- **R18:** หน้าเลือกเพื่อนเป็นหน้าซ้อน `/new`
- **R19:** ปุ่มกระจกสูง 51 px
- **R20–R21:** เมนูของข้อความและเมนูในแท็บแจ้งเตือนใช้ GlassCard
- **ไฟล์ asset ที่หายไป:** ตอบ 404 และรีโหลดเองหนึ่งครั้งเมื่อไฟล์ JS เก่าหายหลัง deploy
- **R22:** ซ่อนคำขอที่ไม่ได้รออยู่จริงแล้ว และคำขอจากบัญชีที่ถูกลบ
- **R23:** ขอบเขตรอบแก้จาก review ทั้ง branch
- **R24:** ไอคอนแท็บที่เลือกเข้มและหนาขึ้น
- **R25–R26:** ของที่เลื่อนไปแผน 2

**ยกไปแผน 2:**
- **คำขอเพื่อน:**
  - ไม่ลบคำขอที่ยังไม่ได้ตอบตอนตัดแจ้งเตือนเก่า
  - คำขอใหม่หลังปลดบล็อกไม่แจ้งเตือน
  - เก็บการบล็อกคนที่บล็อกเราอยู่แล้ว
  - บัญชีที่ถูกระงับยังโชว์เป็นคำขอค้าง
- **เวลาและประสิทธิภาพ:**
  - ใช้เวลาของ server แทนนาฬิกาเครื่อง
  - ลด re-render เมื่อเปลี่ยนหน้าหรือห้อง
  - แยก vendor chunk และโหลดหน้าตอนยังไม่ login ทีหลัง เพื่อลดจาก 236 KB
- **โค้ด:**
  - รวมบล็อก "โหลดไม่สำเร็จ" และเมนูที่ซ้ำกันเป็นที่เดียว
  - guard ของ chunk เช็ก origin ด้วย
- **อื่น ๆ:**
  - แยก purpose ของไอคอน manifest เมื่อมีไอคอนจริง
  - session ค้างบน server นับเป็น "อุปกรณ์อื่น"
  - ข้อความภาษาอังกฤษของ kit ("Close", "Loading") แก้ไม่ได้
