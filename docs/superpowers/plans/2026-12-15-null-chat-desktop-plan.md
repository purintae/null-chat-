# Null[Chat] v1.x — UX/UI บนคอม Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**สถานะ:** ร่าง รอ Jean ตรวจและเลือกวิธีลงมือ

**Goal:** หน้าต่างกว้างตั้งแต่ 800 px ได้โครงแถบนำทาง + คอลัมน์กลาง + พื้นที่หลัก + แผงขวาของห้อง พร้อมคีย์ลัด, Cmd/Ctrl+K และลากไฟล์มาวาง ส่วนหน้ามือถือ (ต่ำกว่า 800 px) ต้องเหมือนเดิมทุกอย่าง

**Architecture:**
- `useLayout()` บอกช่วงความกว้าง (`narrow` ต่ำกว่า 800, `wide` 800–1279, `dock` ตั้งแต่ 1280) แล้ว `AppShell` เลือกระหว่าง shell เดิม (ไม่แก้พฤติกรรม) กับ `WideShell` ตัวใหม่ ทั้งสองใช้ tab root และหน้าแบบเดียวกัน
- Navigator ใช้ model เดิม (`stack.ts`) และเพิ่ม `openWide` / `switchTabWide` สำหรับโหมดกว้าง ห้องเปิดในแท็บแชทเสมอ และ stack บนคอมลึกแค่ 1 หน้า (ไม่นับ viewer) URL กับลิงก์ลึกใช้ของเดิม
- แผงขวาเป็นมุมมองของห้อง ไม่ใช่ route: `RoomPanel` เลือกเนื้อหาตามชนิดห้อง (ตอนนี้มีแค่ `direct` ซึ่งใช้ `FriendProfile` ที่แยกออกมาจาก `FriendPage`)

**Tech Stack:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Liquid Glass UI (`src/components/liquid-glass`), UI SDK (`@ui-sdk/core`), lucide-react, Vitest (`npm run test:client`)

**Spec:** `docs/superpowers/specs/2026-12-15-null-chat-desktop-design.md` (Jean อนุมัติ 2026-12-15) คู่กับ spec UI `docs/superpowers/specs/2026-12-11-null-chat-ui-design.md` ที่ spec นี้แก้บางข้อ คนทำต้องอ่านทั้งสองฉบับ

## Global Constraints

- ช่วงความกว้าง: `narrow` < 800 px, `wide` 800–1279 px, `dock` ≥ 1280 px (spec ข้อ 5.1)
- ขนาดคอลัมน์: แถบนำทาง 72 px, คอลัมน์กลาง 340 px, แผงขวา 320 px (spec ข้อ 5.1)
- หน้ามือถือ (`narrow`) ต้องไม่เปลี่ยน ทั้งหน้าตาและพฤติกรรม เทสต์ client เดิมทุกตัวต้องผ่านโดยไม่แก้ assertion (anti-goal ข้อแรก)
- ไม่มี migration และไม่แตะฝั่ง worker
- JS ตอนเปิดแอปแบบ login อยู่ต้องไม่เกิน 236,000 byte gzip (`scripts/check-dist.mjs`) `QuickSwitcher` ต้องอยู่ใน chunk ที่โหลดทีหลัง
- Liquid Glass: ติดตั้ง component ด้วย `npx shadcn@4.24.1 add …` เท่านั้น ห้ามเขียน engine หรือ shader เอง (spec UI ข้อ 3)
- root font 17 px: ระยะและขนาดใช้ px แบบ arbitrary (`w-[72px]`) ไม่ใช้ utility แบบ rem (gotcha ใน README)
- สีใช้ token เดิมเท่านั้น (`bg`, `surface`, `chip`, `line`, `ink`, `sub`, `primary` …) ต้องผ่าน AA ทั้งโหมดสว่างและโหมดมืด
- ไอคอน Lucide: แท็บใช้ `TAB_ICON` เดิม, ปุ่มแผงขวาใช้ `PanelRight`, ตอบกลับใช้ `Reply`, ลากไฟล์ใช้ `Upload`
- ข้อความบนจอใช้ตามนี้ตรงตัว (แก้ได้เฉพาะเมื่อ Jean อนุมัติต่างไปใน Task 1):
  - พื้นที่หลักว่าง: แชท "เลือกแชทเพื่อเริ่มคุย", เพื่อน "เลือกเพื่อนเพื่อดูโปรไฟล์", การแจ้งเตือน "การแจ้งเตือนทั้งหมดอยู่ทางซ้าย", เพิ่มเติม "เลือกเมนูทางซ้าย"
  - ปุ่มแผงขวา `aria-label`: "ข้อมูลแชท" และหัวของแผง: "ข้อมูลแชท"
  - กรอบวางไฟล์: "วางไฟล์เพื่อส่งให้ <ชื่อ>" และบรรทัดรอง "ไฟล์ละไม่เกิน 100 MB"
  - Cmd/Ctrl+K: placeholder "ไปที่แชท…", หัวกลุ่ม "แชท", ไม่เจอ "ไม่พบแชทที่ชื่อตรงกับ “<คำค้น>”", บรรทัดล่าง "↑ ↓ เลือก", "Enter เปิด", "Esc ปิด"
- คำสั่งตรวจของทุก task: `npm run typecheck` และ `npm run test:client` ผ่าน ส่วน task ที่แตะ bundle ให้ `npm run build` ผ่านด้วย
- บันทึกการลงมือ (rulings, ผล review) ไว้ที่ `docs/superpowers/plans/2026-12-15-null-chat-desktop-plan-execution-ledger.md` แบบเดียวกับแผน 2

## Review Focus

1. **ย่อหรือขยายหน้าต่างข้าม 800 px ตอนพิมพ์ค้าง:** shell สลับตัว ห้องจึงถูก mount ใหม่ ข้อความที่เพิ่งพิมพ์ต้องอยู่ในช่องพิมพ์ครบ (เทสต์ใน Task 4)
2. **สลับแท็บบนแถบซ้ายตอนเปิดห้องอยู่:** ห้องต้องหลุดจาก "ห้องที่อยู่บนจอ" (`setViewing(null)`) ไม่อย่างนั้น push จะไม่มาและตัวเลขยังไม่อ่านจะผิด (เทสต์ใน Task 4)
3. **Cmd/Ctrl+K ตอนโฟกัสอยู่ในช่องพิมพ์:** แบบร่างต้องไม่หายและห้องเดิมต้องไม่ปิด ถ้ากด Esc ออกจากกล่อง (เทสต์ใน Task 9)
4. **ลากไฟล์มาวางนอกห้อง หรือในห้องที่ปิดแล้ว:** เบราว์เซอร์ต้องไม่เปิดไฟล์แทนแอป และไม่มีไฟล์เข้าแถบแนบ (เทสต์ใน Task 10)
5. **แตะ push หรือเปิดลิงก์ `/r/:id` ตอนแอปเปิดค้างอยู่ที่แท็บอื่นบนคอม:** ต้องได้แท็บแชทพร้อมห้องนั้น และ back หนึ่งครั้งได้รายการแชทกับพื้นที่ว่าง (เทสต์ใน Task 3)

---

## โครงไฟล์

| ไฟล์ | หน้าที่ |
|---|---|
| `src/client/ui/layout.ts` (ใหม่) | ช่วงความกว้างและ `useLayout()` |
| `src/client/nav/stack.ts`, `src/client/nav/NavProvider.tsx` | `openWide`, `switchTabWide` และการเขียน history ของโหมดกว้าง |
| `src/client/shell/parts.tsx` (ใหม่) | `TabRoot`, `Page`, `PageFrame`, `PageState`, `TabRootFailed` และ hook ของ shell ที่ย้ายมาจาก `AppShell.tsx` ใช้ร่วมกันสอง shell |
| `src/client/WideShell.tsx` (ใหม่) | โครงบนคอม |
| `src/client/ui/Rail.tsx`, `src/client/ui/EmptyPane.tsx` (ใหม่) | แถบนำทางซ้าย และพื้นที่หลักตอนว่าง |
| `src/client/ui/TopBar.tsx` | `NavBar` แบบโหมดกว้าง |
| `src/client/components/FriendProfile.tsx` (ใหม่), `src/client/screens/FriendPage.tsx` | เนื้อหาหน้าของเพื่อนที่ใช้ทั้งในหน้าและในแผง |
| `src/client/components/room/RoomPanel.tsx`, `src/client/components/room/usePanel.ts` (ใหม่) | แผงขวาและสถานะเปิดปิด |
| `src/client/components/MessageItem.tsx`, `src/client/screens/Room.tsx` | ปุ่มตอบกลับตอนชี้, ความกว้างฟอง, หัวห้องและแผงบนคอม |
| `src/client/lib/shortcuts.ts` (ใหม่) | คีย์ลัดและห้องถัดไป |
| `src/client/lib/roomPreview.ts` | `sortRooms` ที่ย้ายมาจาก `Chats.tsx` |
| `src/client/lib/quickSwitch.ts`, `src/client/components/QuickSwitcher.tsx` (ใหม่) | Cmd/Ctrl+K |
| `src/client/lib/fileDrop.ts`, `src/client/components/room/DropOverlay.tsx` (ใหม่) | ลากไฟล์มาวาง |

---

### Task 1: วาดหน้าที่เหลือใน Figma (Jean อนุมัติก่อน Task 4–10)

ทำโดย controller ด้วย Figma MCP ในไฟล์ `x3dNZZSb9ytPylLnvnNRV9` หน้า "Chat App" ใน Section ใหม่ "v1.x · Desktop ร่าง 3" ใช้ component และตัวแปรสีเดิม วาดทั้งโหมดสว่างและโหมดมืด

- [ ] **Step 1:** วาด 9 รายการใน spec ข้อ 10 โดยใช้ข้อความบนจอจาก Global Constraints
- [ ] **Step 2:** ส่งลิงก์ให้ Jean แล้วจดผล (อนุมัติ หรือข้อความที่ Jean เปลี่ยน) ลง ledger หัวข้อ "Task 1" ถ้าข้อความเปลี่ยน ให้แก้ Global Constraints ในแผนนี้ก่อนเริ่ม Task 4
- [ ] **Step 3:** commit ledger

---

### Task 2: ช่วงความกว้าง

**Files:**
- Create: `src/client/ui/layout.ts`
- Test: `test/client/layout.test.ts`

**Interfaces:**
- Produces: `type Layout = 'narrow' | 'wide' | 'dock'`, `WIDE_MIN = 800`, `DOCK_MIN = 1280`, `layoutFor(width: number): Layout`, `useLayout(): Layout`

- [ ] **Step 1: เขียนเทสต์ที่ fail**

```ts
it('maps widths to layouts at the spec edges', () => {
  expect(layoutFor(393)).toBe('narrow');
  expect(layoutFor(799)).toBe('narrow');
  expect(layoutFor(800)).toBe('wide');
  expect(layoutFor(1279)).toBe('wide');
  expect(layoutFor(1280)).toBe('dock');
});
it('useLayout follows the window as it is resized', () => {
  // matchMedia stub keyed on `(min-width: 800px)` and `(min-width: 1280px)`; render a probe,
  // flip the stubbed matches and fire `change`; the probe reads 'narrow' → 'dock' → 'wide'.
});
```

- [ ] **Step 2:** รัน `npx vitest run -c vitest.config.client.ts test/client/layout.test.ts` ต้อง FAIL (ไม่มี module)
- [ ] **Step 3:** เขียน `layout.ts` ให้ `useLayout` ใช้ `matchMedia` สองตัวกับ `useSyncExternalStore`
- [ ] **Step 4:** รันเทสต์เดิมต้อง PASS
- [ ] **Step 5:** commit `feat: tell narrow, wide and dock widths apart`

---

### Task 3: Navigator โหมดกว้าง

**Files:**
- Modify: `src/client/nav/stack.ts`, `src/client/nav/NavProvider.tsx`, `src/client/App.tsx` (ส่ง `wide`)
- Test: `test/client/nav.test.ts`

**Interfaces:**
- Consumes: `useLayout()` (Task 2)
- Produces:
  - `openWide(s: NavState, r: Route): NavState`
  - `switchTabWide(s: NavState, t: Tab): NavState`
  - `NavProvider({ initial, wide, children }: { initial: Route; wide: boolean; children: ReactNode })` เมื่อ `wide` เป็นจริง `push` ใช้ `openWide` และ `switchTab` ใช้ `switchTabWide` ส่วน `back`, `replace`, `reset` และ popstate ใช้ของเดิม

**กติกาของ `openWide`** (spec ข้อ 6):
- `room` ได้ `{ tab: 'chats', stack: [r] }` เสมอ
- `viewer` ซ้อนบนสุดแบบ `push` เดิม
- route อื่นได้ `{ tab: s.tab, stack: [r] }` (แทนหน้าเดิม ไม่ซ้อน)
- ไม่มี route ไหนในตอนนี้ที่เปิดหน้าจากหน้าแล้วไม่ใช่ห้อง stack บนคอมจึงลึกไม่เกิน 1 (ไม่นับ viewer) ซึ่งตรงกับ spec ข้อ 6

**กติกาของ history:** ถ้า state ใหม่อยู่แท็บเดิมและ `historyIndex` เท่าเดิม ให้ `replaceState` ถ้ามากกว่าเดิมหนึ่ง (เช่นเปิด viewer) ให้ `pushState` กรณีอื่นให้เขียน history ใหม่ตาม `seedOf(next)` ด้วยวิธีเดียวกับ `reset`

- [ ] **Step 1: เขียนเทสต์ model ที่ fail**

```ts
describe('wide', () => {
  it('opens a room on the chats tab, replacing whatever page was open', () => {
    expect(openWide(CHATS, room('a'))).toEqual({ tab: 'chats', stack: [room('a')] });
    expect(openWide({ tab: 'chats', stack: [room('a')] }, room('b'))).toEqual({ tab: 'chats', stack: [room('b')] });
    expect(openWide({ tab: 'friends', stack: [friend('u')] }, room('a'))).toEqual({ tab: 'chats', stack: [room('a')] });
  });
  it('opens other pages on the current tab as its only page', () => {
    expect(openWide(FRIENDS, friend('u'))).toEqual({ tab: 'friends', stack: [friend('u')] });
    expect(openWide({ tab: 'activity', stack: [] }, { name: 'more', page: 'devices' })).toEqual({ tab: 'activity', stack: [{ name: 'more', page: 'devices' }] });
  });
  it('stacks the viewer over its room', () => {
    expect(openWide({ tab: 'chats', stack: [room('a')] }, viewer('a', 'x'))).toEqual({ tab: 'chats', stack: [room('a'), viewer('a', 'x')] });
  });
  it('switches tab even over an open page, closing it', () => {
    expect(switchTabWide({ tab: 'chats', stack: [room('a')] }, 'friends')).toEqual(FRIENDS);
  });
});
```

- [ ] **Step 2: เขียนเทสต์ provider ที่ fail** (ใช้ตัวช่วย render ของ `nav.test.ts` เดิม โดยเพิ่ม `wide: true`)
  - เปิดห้อง a แล้วห้อง b: `location.pathname` เป็น `/r/b`, `history.length` ไม่เพิ่มหลังเปิดห้อง b และ back หนึ่งครั้งได้ `/` กับ `{ tab: 'chats', stack: [] }`
  - อยู่แท็บเพื่อนที่เปิดหน้าของ u แล้วเปิดห้อง a: ได้ `/r/a` และแท็บแชท จากนั้น back ได้ `/`
  - เริ่มจาก `/r/a` (ลิงก์ลึก) แล้ว back ได้ `/` (Review Focus 5)
  - อยู่แท็บการแจ้งเตือน แล้ว `reset(room a)` แบบเดียวกับการแตะ push: ได้แท็บแชทกับ `/r/a` (Review Focus 5)
  - `wide: false` ทุกกรณีให้ผลแบบเดิม (เทสต์เดิม 73 ข้อผ่านโดยไม่แก้)
- [ ] **Step 3:** รันเทสต์ต้อง FAIL
- [ ] **Step 4:** เขียน `openWide`, `switchTabWide` และส่วน history ใน `NavProvider` จากนั้นให้ `App.tsx` ส่ง `wide={useLayout() !== 'narrow'}` เข้าไป ถ้า `wide` เปลี่ยนระหว่างใช้ state ต้องไม่เปลี่ยน (spec ข้อ 5.1)
- [ ] **Step 5:** รัน `npm run test:client` และ `npm run typecheck` ต้องผ่าน
- [ ] **Step 6:** commit `feat: wide navigation opens rooms on the chats tab and one page at a time`

---

### Task 4: โครงบนคอม (แถบนำทาง, คอลัมน์กลาง, พื้นที่หลัก)

**Files:**
- Create: `src/client/shell/parts.tsx`, `src/client/WideShell.tsx`, `src/client/ui/Rail.tsx`, `src/client/ui/EmptyPane.tsx`
- Modify: `src/client/AppShell.tsx` (เลือก shell และย้ายชิ้นที่ใช้ร่วมไป `parts.tsx` โดยไม่เปลี่ยนพฤติกรรม), `src/client/ui/Screen.tsx` (ไม่เว้นที่ให้แท็บบาร์เมื่อไม่ใช่ `narrow`), `src/client/screens/Chats.tsx` และ `src/client/screens/Friends.tsx` (แถวที่เปิดอยู่)
- Test: `test/client/wideShell.test.tsx`

**Interfaces:**
- Consumes: `useLayout()`, `NavProvider` แบบ `wide` (Task 2–3)
- Produces:
  - `Rail({ tab, onChange, badges, me }: { tab: Tab; onChange(t: Tab): void; badges: Partial<Record<Tab, number>>; me: { name: string; avatarId: string | null } })`
    - ใช้ `TAB_ICON`, `TAB_LABEL` และ `tabKeyTarget` เดิม
    - พื้นทึบ `surface` ไม่ใช่กระจก (spec ข้อ 5.2)
    - ชี้หรือโฟกัสที่ไอคอนแล้วขึ้นชื่อแท็บเป็น tooltip
    - ล่างสุดเป็น `Avatar` ขนาด 40 ของเรา คลิกแล้ว `nav.push({ name: 'more', page: 'profile' })`
  - `EmptyPane({ tab }: { tab: Tab })` ใช้ข้อความจาก Global Constraints
  - แถวที่ตรงกับหน้าที่เปิดอยู่มี `aria-current="page"` และพื้น `chip` (เฉพาะเมื่อไม่ใช่ `narrow`)

- [ ] **Step 1: เขียนเทสต์ที่ fail** (stub `matchMedia` ให้ได้ 1024 px)
  - แสดง `nav` ที่มีปุ่ม "เพื่อน", "แชท", "การแจ้งเตือน", "เพิ่มเติม" รายการแชท และ "เลือกแชทเพื่อเริ่มคุย"
  - คลิกแถว Mint: ห้องขึ้นในพื้นที่หลัก แถว Mint มี `aria-current="page"` และรายการยังอยู่
  - กด "เพื่อน" บนแถบตอนห้องเปิดอยู่: ได้ "เลือกเพื่อนเพื่อดูโปรไฟล์" และ `setViewing` ถูกเรียกครั้งสุดท้ายด้วย `null` (Review Focus 2)
  - ตัวเลขยังไม่อ่านรวมอยู่บนปุ่ม "แชท" ของแถบ
  - พิมพ์ "สวัสดี" ในช่องพิมพ์ แล้วเปลี่ยน stub เป็น 393 px: ห้องยังเปิดอยู่และช่องพิมพ์มี "สวัสดี" จากนั้นเปลี่ยนกลับเป็น 1024 px ก็ยังมีอยู่ (Review Focus 1)
  - ที่ 393 px โครงเป็นแบบเดิม (มีแท็บบาร์ และ `test/client/shellPage.test.tsx` เดิมผ่าน)
- [ ] **Step 2:** รันเทสต์ต้อง FAIL
- [ ] **Step 3:** ย้ายชิ้นที่ใช้ร่วมไป `parts.tsx` แล้วรันเทสต์เดิมทั้งหมดให้ผ่านก่อน จากนั้นเขียน `WideShell`
  - **โครง:** แถบ 72 px, คอลัมน์กลาง 340 px ที่แสดง tab root (mount ค้างแบบเดิม) และพื้นที่หลักที่แสดง `Page` ของ `nav.route` หรือ `EmptyPane`
  - **viewer:** ทับทั้งหน้าต่าง
  - **toast และ dialog:** ใช้ของเดิม
  - **แอนิเมชัน:** เปิดหน้าจากคอลัมน์กลางไม่ใช้แอนิเมชันเลื่อน (spec ข้อ 6)
- [ ] **Step 4:** รัน `npm run test:client` และ `npm run typecheck` ต้องผ่าน
- [ ] **Step 5:** commit `feat: desktop frame with a rail, the tab's list and the open page side by side`

---

### Task 5: หัวหน้าบนคอม

**Files:**
- Modify: `src/client/ui/TopBar.tsx`, `src/client/screens/Room.tsx` (ส่ง `leading` และ `trailing`)
- Test: `test/client/navBarWide.test.tsx`

**Interfaces:**
- Produces: `NavBar` รับ prop เพิ่ม `leading?: ReactNode` (รูปของห้อง) และ `trailing?: ReactNode` (ปุ่มขวา)
  - **โหมด `narrow`:** หน้าตาเดิม และไม่แสดง `leading` กับ `trailing`
  - **โหมดอื่น:** สูง 64 px, ชื่อชิดซ้ายถัดจาก `leading`, `trailing` อยู่ชิดขวา และมีเส้น `line` ด้านล่าง
  - **ปุ่ม "กลับ":** แสดงเฉพาะเมื่อ `nav.depth > 1`

- [ ] **Step 1: เขียนเทสต์ที่ fail**
  - ที่ 1024 px และ depth 1 ไม่มีปุ่ม "กลับ" แต่มี `trailing`
  - ที่ 1024 px และ depth 2 มีปุ่ม "กลับ"
  - ที่ 393 px มีปุ่ม "กลับ" ชื่ออยู่กลาง และไม่มี `trailing`
- [ ] **Step 2:** รันเทสต์ต้อง FAIL
- [ ] **Step 3:** แก้ `NavBar` ส่วน `Room` ส่ง `leading={<Avatar name={…} size={40} avatarId={…} />}` ของอีกฝั่ง (บนคอมเท่านั้น)
- [ ] **Step 4:** รัน `npm run test:client` ต้องผ่าน
- [ ] **Step 5:** commit `feat: desktop page header without back, title on the left`

---

### Task 6: แผงขวาของห้อง

**Files:**
- Create: `src/client/components/FriendProfile.tsx`, `src/client/components/room/RoomPanel.tsx`, `src/client/components/room/usePanel.ts`
- Modify: `src/client/screens/FriendPage.tsx` (ใช้ `FriendProfile`), `src/client/screens/Room.tsx`
- Test: `test/client/roomPanel.test.tsx`

**Interfaces:**
- Consumes: `useLayout()`, `NavBar` `trailing` (Task 5)
- Produces:
  - `FriendProfile({ userId, inPanel }: { userId: string; inPanel: boolean })` คือเนื้อหาทั้งหมดของ `FriendPage` ใต้หัวหน้า เมื่อ `inPanel` ไม่มีปุ่ม "แชท"
  - `usePanel(layout: Layout, roomId: string): { open: boolean; toggle(): void; close(): void }`
    - เก็บค่าใน `localStorage` key `nullchat:roomPanel` (`'1'` หรือ `'0'`) โดยอ่านและเขียนเฉพาะตอนเป็น `dock`
    - ค่าเริ่มต้นตอนไม่มีค่า: ปิด
    - ตอนเป็น `wide`: `roomId` เปลี่ยนแล้วปิด
    - ข้ามช่วง `wide` กับ `dock`: ค่า `open` เดิมคงอยู่
  - `RoomPanel({ room, mode, onClose }: { room: RoomSummary; mode: 'dock' | 'float'; onClose(): void })` (`RoomSummary` จาก `src/shared/protocol.ts`) เลือกเนื้อหาตาม `room.kind` ตอนนี้ `direct` ใช้ `FriendProfile inPanel` ส่วนชนิดอื่นไม่แสดงอะไร (ช่องสำหรับ v2 ตาม spec ข้อ 9)

**ใน `Room` (โหมดไม่ใช่ `narrow`):**
- **เปิดและปิดแผง:** ปุ่ม `PanelRight` `aria-label` "ข้อมูลแชท" ใน `trailing` (พื้น `chip` และ `aria-pressed` ตอนเปิด) และการคลิกชื่อบนหัวห้อง ทั้งสองเรียก `toggle`
- **`dock`:** แผงเป็นคอลัมน์ 320 px ข้างห้อง
- **`wide`:** แผงลอยทับจากขอบขวา มีเงา ไม่มีพื้นมัว ดักโฟกัสไว้ในแผง ปิดด้วย ×, Esc หรือคลิกที่ห้อง
- **`narrow`:** คลิกชื่อยัง `nav.push({ name: 'friend' … })` เหมือนเดิม

- [ ] **Step 1: เขียนเทสต์ที่ fail**
  - `usePanel`: `dock` ที่มีค่าเก็บไว้ `'1'` เริ่มต้นเปิด, `toggle` เขียน `'0'`, `wide` เปลี่ยน `roomId` แล้วปิด, เปิดอยู่ใน `wide` แล้วเปลี่ยนเป็น `dock` ยังเปิดอยู่
  - `Room` ที่ 1024 px: กด "ข้อมูลแชท" แล้วได้แผงที่มี heading "ข้อมูลแชท" กับชื่อ Mint โฟกัสอยู่ที่ heading และไม่มีปุ่ม "แชท" กด Esc แล้วแผงปิด และโฟกัสกลับไปที่ปุ่ม "ข้อมูลแชท"
  - `Room` ที่ 1440 px: แผงเปิดอยู่ แล้วกด Esc ไม่ปิดแผง (Esc ไม่ปิดแผงข้างห้อง)
  - `Room` ที่ 1024 px: ไม่มีเมนู แผง หรือแถบตอบกลับเปิดอยู่ แล้วกด Esc ห้องยังเปิดอยู่ (spec ข้อ 7.3)
  - `Room` ที่ 393 px: ไม่มีปุ่ม "ข้อมูลแชท" และคลิกชื่อแล้วได้ route `friend`
  - `FriendPage` ยังมีปุ่ม "แชท" และเทสต์เดิมผ่าน
- [ ] **Step 2:** รันเทสต์ต้อง FAIL
- [ ] **Step 3:** แยก `FriendProfile` ออกจาก `FriendPage` ก่อน (เทสต์เดิมต้องผ่าน) แล้วจึงเขียน `usePanel`, `RoomPanel` และส่วนใน `Room`
- [ ] **Step 4:** รัน `npm run test:client` และ `npm run typecheck` ต้องผ่าน
- [ ] **Step 5:** commit `feat: room panel beside the room from 1280 px, floating over it below`

---

### Task 7: ปุ่มตอบกลับตอนชี้ และความกว้างฟองบนคอม

**Files:**
- Modify: `src/client/components/MessageItem.tsx`, `src/client/screens/Room.tsx`
- Test: `test/client/messageHover.test.tsx`

**Interfaces:**
- Produces: `MessageItem` รับ prop เพิ่ม `onReply(): void` ที่ Room ส่งค่าเดียวกับ `onSwipeReply`

**ที่ต้องได้:**
- **ปุ่มตอนชี้:** ข้างปุ่ม "…" เดิมมีปุ่ม `Reply` (`aria-label` "ตอบกลับ") แสดงเมื่อ `actions.reply` เป็นจริง ใช้ class แบบ `pointer-fine:group-hover/msg:` เดียวกับปุ่ม "…" และไม่อยู่ใน tab order แบบเดียวกัน
- **แถวที่ชี้:** มีพื้น `surface`
- **ความกว้างฟอง:** โหมดไม่ใช่ `narrow` ใช้ `max-w-[min(65%,480px)]` ส่วน `narrow` คง `max-w-[75%]`

- [ ] **Step 1: เขียนเทสต์ที่ fail**
  - มีปุ่ม "ตอบกลับ" ที่มี class `pointer-fine:group-hover/msg:opacity-100` และคลิกแล้วเรียก `onReply` หนึ่งครั้ง
  - ไม่มีปุ่ม "ตอบกลับ" เมื่อ `actions.reply` เป็นเท็จ
  - wrapper ของฟองมี `max-w-[min(65%,480px)]` ที่ 1024 px และมี `max-w-[75%]` ที่ 393 px
- [ ] **Step 2:** รันเทสต์ต้อง FAIL
- [ ] **Step 3:** แก้ `MessageItem` และ `Room`
- [ ] **Step 4:** รัน `npm run test:client` ต้องผ่าน
- [ ] **Step 5:** commit `feat: reply on hover and wider bubbles on desktop`

---

### Task 8: คีย์ลัด Alt+↑/↓

**Files:**
- Create: `src/client/lib/shortcuts.ts`
- Modify: `src/client/lib/roomPreview.ts` (เพิ่ม `sortRooms`), `src/client/screens/Chats.tsx` (ใช้ `sortRooms` แทนการเรียงใน `Chats.tsx` บรรทัด 39), `src/client/shell/parts.tsx` (hook `useShortcuts` ที่ทั้งสอง shell เรียก)
- Test: `test/client/shortcuts.test.ts`

**Interfaces:**
- Produces:
  - `sortRooms<T extends { lastMessage?: { createdAt: number } | null }>(rooms: T[]): T[]` (ข้อความล่าสุดก่อน ห้องที่ไม่มีข้อความอยู่ท้าย)
  - `shortcutOf(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing'>): 'switcher' | 'prevRoom' | 'nextRoom' | null`
  - `adjacentRoom(ids: string[], current: string | null, dir: 1 | -1): string | null`
  - `useShortcuts(onSwitcher: () => void): void`

**กติกาของ Alt+↑/↓:**
- ทำงานเฉพาะโหมดที่ไม่ใช่ `narrow` แล้วเปิดห้องด้วย `nav.push({ name: 'room', roomId })` ซึ่งพาไปแท็บแชทเองตาม Task 3
- ห้องปัจจุบันคือ `nav.route.roomId` เมื่อ `nav.route.name === 'room'` นอกนั้นถือว่าไม่มี

- [ ] **Step 1: เขียนเทสต์ที่ fail**

```ts
const k = (key: string, mods: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing', boolean>> = {}) =>
  ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, ...mods });
it('reads the shortcuts', () => {
  expect(shortcutOf(k('k', { metaKey: true }))).toBe('switcher');
  expect(shortcutOf(k('k', { ctrlKey: true }))).toBe('switcher');
  expect(shortcutOf(k('K', { metaKey: true, shiftKey: true }))).toBeNull();
  expect(shortcutOf(k('ArrowUp', { altKey: true }))).toBe('prevRoom');
  expect(shortcutOf(k('ArrowDown', { altKey: true }))).toBe('nextRoom');
  expect(shortcutOf(k('ArrowDown', { altKey: true, shiftKey: true }))).toBeNull();
  expect(shortcutOf(k('k', { metaKey: true, isComposing: true }))).toBeNull();
  expect(shortcutOf(k('Tab', { ctrlKey: true }))).toBeNull();
  expect(shortcutOf(k('1', { metaKey: true }))).toBeNull();
});
it('walks the chat list without wrapping', () => {
  expect(adjacentRoom(['a', 'b', 'c'], 'b', 1)).toBe('c');
  expect(adjacentRoom(['a', 'b', 'c'], 'b', -1)).toBe('a');
  expect(adjacentRoom(['a', 'b', 'c'], 'c', 1)).toBeNull();
  expect(adjacentRoom(['a', 'b', 'c'], null, 1)).toBe('a');
  expect(adjacentRoom(['a', 'b', 'c'], null, -1)).toBe('c');
  expect(adjacentRoom([], null, 1)).toBeNull();
});
it('sorts rooms by latest message, empty rooms last', () => { /* three rooms, one without lastMessage */ });
```

- [ ] **Step 2:** รันเทสต์ต้อง FAIL
- [ ] **Step 3:** เขียนโค้ด แล้วให้ `useShortcuts` ฟัง `keydown` บน `window` และเรียก `preventDefault` เฉพาะคีย์ที่รับ
- [ ] **Step 4:** รัน `npm run test:client` ต้องผ่าน (เทสต์เดิมของ `Chats` ต้องผ่านด้วย)
- [ ] **Step 5:** commit `feat: Alt+Up and Alt+Down move between chats on desktop`

---

### Task 9: Cmd/Ctrl+K

**Files:**
- Create: `src/client/lib/quickSwitch.ts`, `src/client/components/QuickSwitcher.tsx`
- Modify: `src/client/shell/parts.tsx` (โหลด `QuickSwitcher` ด้วย `lazy` และเปิดจาก `useShortcuts`)
- Test: `test/client/quickSwitch.test.ts`, `test/client/quickSwitcher.test.tsx`

**Interfaces:**
- Consumes: `sortRooms`, `useShortcuts` (Task 8)
- Produces:
  - `type SwitchEntry = { roomId: string; name: string; username: string; hasMessages: boolean }`
  - `matchRooms(entries: SwitchEntry[], query: string): SwitchEntry[]`
    - ค้นแบบ substring จากชื่อหรือ username หลัง `trim`, `normalize('NFC')` และ `toLocaleLowerCase('th')`
    - เก็บลำดับเดิมไว้ (ลำดับของ `sortRooms`)
    - ห้องที่ปิดแล้วรวมอยู่ด้วย
  - `QuickSwitcher({ entries, onOpen, onClose }: { entries: SwitchEntry[]; onOpen(roomId: string): void; onClose(): void })`
    - ใช้ `GlassDialog` ของ kit (ดักโฟกัส, Esc และพื้นมัว) ส่วนช่องค้นเป็น `role="combobox"` คุมรายการ `role="listbox"` ด้วย `aria-activedescendant`
    - ↑ ↓ เลื่อน, Enter เปิดตัวที่เลือก, Esc ปิด
    - ใช้ข้อความบนจอจาก Global Constraints

**การเปิดห้อง:** โหมดไม่ใช่ `narrow` ใช้ `nav.push` ส่วนโหมด `narrow` ใช้ `nav.replace` เมื่อหน้าบนสุดเป็นห้อง นอกนั้นใช้ `nav.push`

- [ ] **Step 1: เขียนเทสต์ที่ fail**
  - `matchRooms`:
    - คำว่า "มิ้น" เจอ "มิ้นท์"
    - "MINT" เจอ "Mint Chanida"
    - "k3x9" เจอ username `mint-k3x9pq`
    - คำว่างได้ทุกห้องตามลำดับเดิม
    - ห้องที่ปิดแล้วถูกค้นเจอ
  - `QuickSwitcher`:
    - พิมพ์ "p" แล้ว ArrowDown และ Enter ได้ `onOpen` กับห้องที่สอง
    - Esc ได้ `onClose`
    - พิมพ์ "zz" ได้ "ไม่พบแชทที่ชื่อตรงกับ “zz”"
  - ใน shell ที่ 1024 px:
    - พิมพ์ "ร่าง" ในช่องพิมพ์ของห้อง แล้วกด Cmd+K แล้วกด Esc: ห้องยังเปิดอยู่ ช่องพิมพ์ยังมี "ร่าง" และโฟกัสกลับไปที่ช่องพิมพ์ (Review Focus 3)
- [ ] **Step 2:** รันเทสต์ต้อง FAIL
- [ ] **Step 3:** เขียนโค้ด
- [ ] **Step 4:** รัน `npm run test:client` และ `npm run build` ต้องผ่าน และ `check-dist` ต้องอยู่ในงบ 236,000 byte (จด start size ลง ledger)
- [ ] **Step 5:** commit `feat: Cmd/Ctrl+K finds and opens a chat`

---

### Task 10: ลากไฟล์มาวาง

**Files:**
- Create: `src/client/lib/fileDrop.ts`, `src/client/components/room/DropOverlay.tsx`
- Modify: `src/client/screens/Room.tsx`
- Test: `test/client/fileDrop.test.tsx`

**Interfaces:**
- Consumes: `useTray().add(files: File[], asFile: boolean)` เดิมใน `AttachPicker.tsx` (เพดาน 100 MB และการแบ่งส่งทีละ 10 ไฟล์อยู่ในทางนี้แล้ว)
- Produces:
  - `useFileDrop(target: RefObject<HTMLElement | null>, enabled: boolean, onFiles: (files: File[]) => void): { over: boolean }`
    - นับ `dragenter` และ `dragleave` เฉพาะการลากที่ `dataTransfer.types` มี `'Files'`
    - ฟัง `dragover` และ `drop` บน `window` แล้ว `preventDefault` ทุกการลากไฟล์ เบราว์เซอร์จะได้ไม่เปิดไฟล์
  - `DropOverlay({ name }: { name: string })` เป็นกรอบเส้นประ 2 px สี `ink` บนพื้น `bg` ที่ทึบ 94% และใช้ข้อความจาก Global Constraints

**ใน `Room`:**
- `enabled` เป็นจริงเมื่อห้องมีช่องพิมพ์ ห้องที่ปิดแล้วจึงไม่รับไฟล์
- `onFiles` เรียก `add(files, false)` รูปจึงย่อตามค่าเริ่มต้น
- ทำงานทุกความกว้าง

- [ ] **Step 1: เขียนเทสต์ที่ fail**
  - ลากไฟล์ (`types: ['Files']`) เข้าห้อง: ได้ "วางไฟล์เพื่อส่งให้ Mint" กับ "ไฟล์ละไม่เกิน 100 MB"
  - วางไฟล์ในห้อง: `add` ถูกเรียกด้วย `([file], false)` และกรอบหายไป
  - ลากข้อความ (`types: ['text/plain']`): ไม่มีกรอบ
  - ห้องที่ปิดแล้ว: ลากแล้วไม่มีกรอบ วางแล้ว `add` ไม่ถูกเรียก และ event `drop` บน `window` ถูก `defaultPrevented` (Review Focus 4)
  - วางนอกห้อง (บน `document.body`): `defaultPrevented` และ `add` ไม่ถูกเรียก (Review Focus 4)
  - `dragenter` 2 ครั้ง (ลูก) แล้ว `dragleave` 1 ครั้ง: กรอบยังอยู่
- [ ] **Step 2:** รันเทสต์ต้อง FAIL
- [ ] **Step 3:** เขียนโค้ด
- [ ] **Step 4:** รัน `npm run test:client` ต้องผ่าน
- [ ] **Step 5:** commit `feat: drop files on a room to attach them`

---

### Task 11: ตรวจรับ ขึ้น dev และ prod

- [ ] **Step 1:** รัน `npm run typecheck`, `npm test` และ `npm run build` ต้องผ่านทั้งหมด จดจำนวนเทสต์และ start size ลง ledger
- [ ] **Step 2:** controller ตรวจในเบราว์เซอร์ตาม spec ข้อ 11 หัว "ในเบราว์เซอร์" ครบทุกข้อ ทั้งโหมดสว่างและโหมดมืด แล้วจด screenshot ที่ 1440, 1024 และ 393 px ลง ledger
- [ ] **Step 3:** ขึ้น dev ตาม README หัว "Dev deploy" แล้วจด version ลง ledger
- [ ] **Step 4:** ส่งรายการตรวจบนเครื่องจริงของ spec ข้อ 11 ให้ Jean แล้วจดผล ถ้ามีข้อไม่ผ่านให้แก้เป็นรอบ ๆ และจดใน ledger
- [ ] **Step 5:** ขึ้น prod เมื่อ Jean อนุมัติในแชทเท่านั้น ตาม README หัว "Production deploy" งานนี้ไม่มี migration จากนั้นเพิ่มแถวในตารางประวัติ deploy ของ README
- [ ] **Step 6:** แก้ spec UI ข้อ 2 และ 5.3 ให้ชี้มาที่ spec บนคอม แล้ว commit README, spec และ ledger
