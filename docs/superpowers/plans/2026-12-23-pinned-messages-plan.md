# Null[Chat] ปักหมุดข้อความ Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**สถานะ:** รอ Jean ตรวจแผนและเลือกวิธีลงมือ ยังไม่เขียนโค้ด

**Goal:** สองคนในห้อง 1:1 ปักข้อความร่วมกันได้สูงสุด 3 ข้อความ เห็นในแถบแบบวนใต้หัวห้อง และเปิดหมุดเก่าที่เลื่อนไปไม่ถึงได้ใน Sheet

**Architecture:**
- ห้อง (`ChatRoom` DO) เก็บหมุดในตาราง `pins` และส่ง event `room.pins` ที่บอกหมุดทั้งชุดโดยไม่มีเนื้อหา สั่งผ่าน HTTP สามเส้นทาง
- Client เก็บหมุดใน `RoomState.pins` พร้อมสำเนาข้อความของหมุดแยกจาก `messages` เพราะ `loadOlder` อาศัยว่า `messages` ต่อเนื่องกัน
- แถบ, เมนู และกล่องแทนอยู่ใน chunk ของห้อง ส่วน Sheet โหลดเมื่อใช้

**Tech Stack:** React 19, TypeScript, Hono, Cloudflare Durable Objects (SQLite), IndexedDB (`idb`), Tailwind CSS v4, lucide-react, Vitest

**Spec:** [2026-12-23-pinned-messages-design.md](../specs/2026-12-23-pinned-messages-design.md) (Jean อนุมัติ 23 ธ.ค. 2026) คนทำต้องอ่านทั้งฉบับ เลขข้อในแผนนี้หมายถึงเลขข้อใน spec

## Global Constraints

- `PINS_MAX = 3` ต่อห้อง ค่าเดียวใน `src/shared/limits.ts` ใช้ทั้งสองฝั่ง
- ไม่มี D1 migration, ไม่มี DO class ใหม่ และไม่เปลี่ยน `VERSION` ของ IndexedDB
- หมุดไม่ทำให้เกิด Push, Activity, Badge, จำนวนยังไม่อ่าน หรือลำดับรายการแชทเปลี่ยน
- ไม่ใช้ Optimistic UI ไม่ส่งคำสั่งซ้ำเอง และไม่มี Toast เมื่อสำเร็จ
- คำใน UI ใช้ตาม spec ตรงตัว ข้อ 1 (เมนู), 2 (กล่อง), 3 (แถบ), 5 (Sheet), 8 (Toast) และ Accessibility
- สีใช้ Token เดิม ห้าม hex ในคอมโพเนนต์ ระยะใช้ px แบบ arbitrary เพราะ root font คือ 17 px
- แถบไม่ใช้ Liquid Glass ปุ่มใน Sheet ใช้ `ui/Button` เดิม ห้ามแก้ไฟล์ใน `src/components/liquid-glass/`
- JS ตอนเปิดแอปต้องไม่เกิน 236.00 kB gzip วัดก่อนเริ่มได้ 229.56 kB (`npm run build`)
- Repo เป็น Public ห้ามใส่ข้อมูลส่วนตัว เทสต์ใช้ชื่อสมมติ
- ทุก task จบด้วย `npm run typecheck` ผ่าน และเทสต์เดิมผ่านโดยไม่แก้ assertion เดิม ยกเว้นที่ task ระบุ
- ห้าม Deploy, push หรือเปิด PR จนกว่า Jean สั่ง

## Review Focus

1. **แตะแถบรัวหลายครั้ง:** ไปหมุดเดียวและแถบขยับครั้งเดียว (เทสต์ใน Task 5)
2. **ออกจากห้องหรือสลับห้องระหว่างกำลังเลื่อนไปหา:** Sheet ต้องไม่โผล่ในห้องใหม่ และการโหลดย้อนหยุด (เทสต์ใน Task 6)
3. **เน็ตหลุดขณะกล่องแทนเปิดอยู่ แล้วกด “แทนหมุดนี้”:** ไม่มีหมุดหาย ขึ้น Toast ไม่ใช่กดแล้วเงียบ (เทสต์ใน Task 4)
4. **ปักข้อความยาว 4,000 ตัวอักษรหรือลิงก์ยาวไม่มีช่องว่าง:** แถบยังเป็นบรรทัดเดียวไม่ล้นจอ (เทสต์ใน Task 5)
5. **เราปักจากอีกเครื่องของเราเอง:** แถบเปลี่ยนทุกเครื่อง แต่ Screen Reader ไม่ประกาศว่าอีกฝ่ายทำ (เทสต์ใน Task 5)

## โครงไฟล์

| ไฟล์ | หน้าที่ | Task |
|---|---|---|
| `src/shared/limits.ts`, `src/shared/protocol.ts` | `PINS_MAX`, `PinRef`, `RoomPins`, event `room.pins` | 1 |
| `src/worker/do/pins.ts` (ใหม่) | `PinStore` อ่านเขียนตาราง `pins` | 1 |
| `src/worker/do/chatroom.ts` | สิทธิ์, Transaction, event และการยกเลิกส่ง | 1 |
| `src/worker/http/rooms.ts` | `GET` / `PUT` / `DELETE` | 2 |
| `src/client/store.ts`, `local/persist.ts`, `local/db.ts`, `lib/deletedFiles.ts` | สถานะหมุด, Cache, ไฟล์ของบัญชีที่ลบ | 3 |
| `src/client/api.ts`, `src/client/usePins.ts` (ใหม่), `src/client/rooms.tsx` | คำสั่งและผล | 4 |
| `components/room/usePinActions.ts` (ใหม่), `components/MessageMenu.tsx`, `room/useMessageMenu.tsx`, `lib/messageActions.ts` | เมนูและกล่องแทน | 4 |
| `src/client/lib/pins.ts` (ใหม่), `components/room/PinnedBar.tsx` (ใหม่), `screens/Room.tsx` | แถบ, การวน, การกระโดด | 5 |
| `components/room/PinnedSheet.tsx` (ใหม่), `rooms.tsx`, `screens/Room.tsx` | Sheet และตำแหน่งแชท | 6 |

---

### Task 1: หมุดในห้อง (Durable Object)

**Files:**
- Create: `src/worker/do/pins.ts`, `test/worker/pins.test.ts`
- Modify: `src/shared/limits.ts`, `src/shared/protocol.ts`, `src/worker/do/chatroom.ts`

**Interfaces:**
- Produces:

```ts
// shared/limits.ts
export const PINS_MAX = 3;
// shared/protocol.ts
export interface PinRef { messageId: string; seq: number; by: string; at: number }
export interface RoomPins { version: number; pins: PinRef[]; messages: Message[] }  // ปักก่อนอยู่หน้า; version 0 = ไม่เคยมีหมุด
// RoomEvent |= { cursor: number; kind: 'room.pins'; pins: PinRef[]; actor: string }

// worker/do/pins.ts
export type PinResult =
  | { ok: true; state: RoomPins }
  | { ok: false; reason: 'full'; state: RoomPins }
  | { ok: false; reason: 'not_allowed' | 'not_found' };
export class PinStore {
  constructor(sql: SqlStorage);                 // CREATE TABLE IF NOT EXISTS pins ตาม spec ข้อ 11
  refs(): PinRef[];                             // JOIN messages, deleted_at IS NULL, ORDER BY pins.cursor
  version(): number;                            // meta 'pins_version', ไม่มี = 0
  add(id: string, by: string, at: number, cursor: number): void;   // ล้างแถวที่ข้อความถูกยกเลิกส่งแล้วก่อน แล้วตั้ง version
  remove(id: string, cursor: number): boolean;  // true เมื่อลบจริง และตั้ง version
}
// ChatRoom RPC
pins(userId: string): Promise<PinResult>;
pin(userId: string, id: string, replace?: string): Promise<PinResult>;
unpin(userId: string, id: string): Promise<PinResult>;
```

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน** ใน `test/worker/pins.test.ts` ใช้ fixture แบบ `reactions.test.ts` (`room.init` สองสมาชิก `a`, `b` แล้ว `room.send`) เพิ่ม helper `say(who, text)` คืน id และ `ids = (r) => r.state.pins.map(p => p.messageId)`

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `either member pins and unpins any message, newest last` | `a` ปักข้อความของ `b` แล้ว `b` ปักอีกข้อความ `ids` = `[m1, m2]`, `by` ถูกคน, `b` เอา `m1` ออกได้, `messages` เรียงตรงกับ `pins` |
| `pinning twice or unpinning a message that is not pinned changes nothing` | `version` และ `summary(a).lastCursor` เท่าเดิม รวมกรณีปักซ้ำพร้อม `replace` ซึ่งต้องไม่เอาหมุดใดออก |
| `a fourth pin is refused with the current pins, and replaces only the one named` | ไม่มี `replace` ได้ `{ ok:false, reason:'full' }` พร้อม 3 หมุด ระบุ `m1` ได้ `[m2, m3, m4]` และมี event เพิ่มหนึ่งตัว |
| `a stale replace asks again, and removes nothing when there is room` | `replace` ที่ไม่ใช่หมุดและครบ 3 ได้ `full`; เมื่อเหลือ 2 ปักเพิ่มโดยไม่มีตัวใดหาย |
| `two pins at once never pass three` | มี 2 หมุด เรียก `Promise.all([pin(a,m3), pin(b,m4)])` ได้ `ok` หนึ่ง `full` หนึ่ง |
| `the event carries every pin, the actor and no text` | `eventsSince` ตัวสุดท้าย `toEqual({ cursor, kind:'room.pins', actor:a, pins:[…] })` และ JSON ไม่มีข้อความ |
| `an edit keeps the pin; an unsend removes it with its content and moves the version` | หลัง `unsend` `ids` ว่าง, `version` = cursor ของ `message.deleted`, ไม่มี `room.pins` เพิ่ม, อ่านทุกแถวของ `pins`, `events`, `messages` ผ่าน `runInDurableObject` แล้วไม่พบข้อความเดิม |
| `a pin row left by an older version is not shown and does not count` | แทรกแถวของข้อความที่ถูกยกเลิกส่งด้วย SQL ตรง `refs` ไม่มีแถวนั้น และยังปักได้ครบ 3 |
| `outsiders, closed rooms, frozen rooms, unsent and unknown messages are refused` | คนนอก `not_allowed` ทั้งสามคำสั่ง; `setCanSend(b,false)` แล้ว `pin`/`unpin` `not_allowed` แต่ `pins` อ่านได้; ข้อความที่ยกเลิกส่งหรือไม่มี `not_found` |
| `pins change no unread count and send no push` | `summary(b).unread` เท่าเดิม, `activityPage(b)` ว่าง, ตั้ง `pushTransport` ของ hub เป็น spy แล้วไม่ถูกเรียก |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.worker.ts test/worker/pins.test.ts` ต้อง FAIL เพราะ `room.pin is not a function`
- [ ] **Step 3: สร้าง `PinStore`** ใน `src/worker/do/pins.ts` ตาม Interfaces และสร้างใน constructor ของ `ChatRoom` หลังตาราง `messages`
- [ ] **Step 4: เพิ่ม `pins`, `pin`, `unpin` ใน `ChatRoom`** ตรวจสมาชิก → `frozen` และ `can_send` → ข้อความ (`deleted_at IS NULL`, `type != 'system'`) → เขียนทั้งหมดใน `transactionSync` เดียว ปักข้อความที่ปักแล้วตอบสำเร็จก่อนตรวจเพดาน `cursor` ของแถว, `version` และ event เป็นเลขเดียวกัน ส่งด้วย `publish` เดิมซึ่งไม่นับยังไม่อ่าน
- [ ] **Step 5: ผูกกับ `unsend`** เรียก `PinStore.remove(id, event.cursor)` ใน Transaction เดิมหลังได้ cursor ของ `message.deleted`
- [ ] **Step 6: รันให้ผ่าน** คำสั่งเดิมต้อง PASS แล้วรัน `npm run test:worker` และ `npm run typecheck` (เพิ่ม `case 'room.pins': return;` ใน `applyOne` ของ `store.ts` ไว้ก่อนถ้า TypeScript ต้องการ Task 3 จะเติมเนื้อหา)
- [ ] **Step 7: Commit** `feat: rooms keep up to three shared pins`

---

### Task 2: API ของหมุด

**Files:**
- Modify: `src/worker/http/rooms.ts`, `test/worker/helpers.ts` (เพิ่ม `put(path, body, cookie)` แบบเดียวกับ `post`)
- Test: `test/worker/pins.test.ts`

**Interfaces:**
- Consumes: `ChatRoom.pins/pin/unpin`, `PinResult`
- Produces: `GET /api/rooms/:id/pins`, `PUT` และ `DELETE /api/rooms/:id/pins/:messageId` สำเร็จได้ 200 `RoomPins` พร้อม `Cache-Control: no-store`

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน** ใช้ `signup` สองคนที่เป็นเพื่อนกัน (ดูการจับคู่ใน `rooms.test.ts`) และคนที่สามเป็นคนนอก

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `pins over HTTP: put, get, replace, delete` | 200 ทุกครั้ง, `PUT` ตัวที่ 4 ได้ 409 `{ error:'full', pins:{ version, pins:[3 ตัว], messages } }`, ส่ง `{ replace }` แล้ว 200 |
| `a stranger gets 404 for all three, whether or not the room exists` | Body ของห้องจริงกับห้องที่ไม่มีเหมือนกันทุกตัวอักษร |
| `bad input is 400` | Body ไม่ใช่ JSON, `replace: 5`, `replace` หรือ id ยาวเกิน 64 |
| `a closed room can be read and not changed` | หลัง `unfriend` และหลัง `block` `GET` 200, `PUT`/`DELETE` 403 ทั้งสองฝั่ง |
| `both devices get one room.pins frame` | `openSocket` สองฝั่ง ได้เฟรม `events` ที่มี `room.pins` ตัวเดียว ไม่มี `activity.changed` |
| `deleting the account leaves its text pins readable` | ลบบัญชีผ่าน admin route แล้วเพื่อน `GET` ได้หมุดเดิม `by` เป็น id เดิม และ `PUT` ได้ 403 |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** ต้อง FAIL ด้วย 404 จากเส้นทางที่ยังไม่มี
- [ ] **Step 3: เพิ่มเส้นทาง** ต่อจากเส้นทาง reactions ตรวจ `room_members` ใน D1 ก่อนเรียก DO เหมือนกัน แปลงเหตุผล `not_allowed` → 403, `not_found` → 404, `full` → 409 `{ error: 'full', pins: state }`
- [ ] **Step 4: รันให้ผ่าน** `npx vitest run -c vitest.config.worker.ts test/worker/pins.test.ts` และ `npm run test:worker`
- [ ] **Step 5: Commit** `feat: pin, unpin and list a room's pins over HTTP`

---

### Task 3: สถานะหมุดบนเครื่อง

**Files:**
- Modify: `src/client/store.ts`, `src/client/local/db.ts` (`StoredRoom.pins?`), `src/client/local/persist.ts`, `src/client/lib/deletedFiles.ts`
- Test: `test/client/pinsStore.test.ts` (ใหม่), `test/client/local-db.test.ts`, `test/client/deletedFiles.test.tsx`

**Interfaces:**
- Consumes: `PinRef`, `RoomPins`, event `room.pins`
- Produces:

```ts
// store.ts
export interface PinnedState {
  version: number;
  items: PinRef[];
  copies: Record<string, LocalMessage>;
  /** การเปลี่ยนสดครั้งล่าสุด ใช้ประกาศ Screen Reader เท่านั้น ไม่เก็บลง Cache */
  change?: { cursor: number; actor: string; kind: 'pin' | 'swap' | 'unpin' };
}
// RoomState.pins?: PinnedState   ← undefined = ยังไม่รู้
export function reconcilePins(state: RoomState, incoming: RoomPins): RoomState;
export function pinsNeedLoad(state: RoomState): boolean;                       // ยังไม่รู้ หรือมีหมุดที่ไม่มีเนื้อหา
export function pinnedMessage(state: RoomState, id: string): LocalMessage | undefined;  // ใน messages ก่อน แล้วจึง copies
```

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน** ใน `pinsStore.test.ts` (helper `msg`, `room` แบบ `deletedFiles.test.tsx`)

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `room.pins replaces the whole set and copies what is loaded` | `items` ตรง, `copies` มีข้อความที่อยู่ใน `messages`, หมุดที่ไม่มีเนื้อหาทำให้ `pinsNeedLoad` เป็น true, `messages.size` และ `order` เท่าเดิม |
| `an older API answer never brings back a pin` | สถานะ version 20 รับ `RoomPins` version 12 แล้ว `items` คงเดิม แต่เติม `copies` ที่ขาดของหมุดที่ยังอยู่ |
| `an answer from before an unsend drops the unsent pin` | ทั้งกรณีหมุดรู้แล้ว และกรณี `pins` ยัง undefined โดยมี `pendingOps[id].deletedAt` ผลไม่มีหมุดและไม่มีข้อความนั้นใน `copies` |
| `edits, previews and unsends reach a pinned message that is not loaded` | `message.edited` เปลี่ยน `copies[id].text`; `message.deleted` เอาหมุดและสำเนาออก และ `version` = cursor |
| `an edit that came before the API answer is kept, and stays buffered for history` | `copies[id].text` เป็นข้อความใหม่ และ `pendingOps[id].edit` ยังอยู่ |
| `reset forgets pins and their version` | `resetRoom(state).pins` เป็น undefined แล้ว `reconcilePins` version ต่ำกว่าเดิมใช้ได้ (P18) |
| `only a live frame records who changed what` | เฟรมที่มี event เดียวได้ `change` ชนิด `pin`, `swap`, `unpin` ถูกต้อง เฟรมหลาย event ได้ `change` undefined |

- [ ] **Step 2: เพิ่มเทสต์ Cache และไฟล์ที่ลบ** `local-db.test.ts`: `a snapshot keeps pins and their copies, without change` และ `a room saved before pins existed loads with pins unknown` · `deletedFiles.test.tsx`: `a pinned copy loses its files too` ให้ `copies[id].filesGone` เป็น true, `placeholder` เป็น null และ URL ของไฟล์อยู่ใน `urls` แม้ข้อความไม่อยู่ใน `messages` (P13)
- [ ] **Step 3: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.client.ts test/client/pinsStore.test.ts test/client/local-db.test.ts test/client/deletedFiles.test.tsx`
- [ ] **Step 4: เขียน `store.ts`** กติกาแทนชุด: event แทนเมื่อ `cursor > version`; API แทนเมื่อยังไม่รู้หรือ `incoming.version >= version` และตัดหมุดที่ข้อความมี `deletedAt` ใน `messages` หรือ `pendingOps` เสมอ รวมสำเนาด้วยกติกา `mergeServerCopy` แต่ห้ามลบ `pendingOps` ฟังก์ชันนี้ไม่แตะ `cursor`, `seen`, `stale`
- [ ] **Step 5: เขียน `persist.ts` และ `deletedFiles.ts`** สำเนาเก็บแบบเดียวกับ `stored()` และโหลดกลับด้วย `status: 'sent'`
- [ ] **Step 6: รันให้ผ่าน** คำสั่งใน Step 3 และ `npm run test:client`
- [ ] **Step 7: Commit** `feat: rooms on the device know their pins`

---

### Task 4: ปัก เอาออก และกล่องแทน

**Files:**
- Create: `src/client/usePins.ts`, `src/client/components/room/usePinActions.ts`, `test/client/pinActions.test.tsx`
- Modify: `src/client/api.ts`, `src/client/rooms.tsx`, `src/client/lib/messageActions.ts`, `src/client/components/MessageMenu.tsx`, `src/client/components/room/useMessageMenu.tsx`, `src/client/screens/Room.tsx`

**Interfaces:**
- Consumes: `reconcilePins`, `pinsNeedLoad`, `pinnedMessage`
- Produces:

```ts
// api.ts   ApiError เพิ่ม field ที่สาม: data?: unknown (Body ของคำตอบที่ไม่สำเร็จ)
api.pins(roomId): Promise<RoomPins>
api.pin(roomId, id, replace?): Promise<RoomPins>        // PUT, AbortSignal.timeout(10000)
api.unpin(roomId, id): Promise<RoomPins>                // DELETE, AbortSignal.timeout(10000)

// usePins.ts   ต่อเข้า RoomActions ใน rooms.tsx
export type PinOutcome = 'done' | 'full' | 'failed' | 'unknown';
loadPins(roomId: string): void;                         // ครั้งละหนึ่งคำขอต่อห้อง ไม่สำเร็จแล้วเงียบ
pin(roomId: string, id: string, replace?: string): Promise<PinOutcome>;
unpin(roomId: string, id: string): Promise<PinOutcome>;

// lib/messageActions.ts
export function canPin(m: LocalMessage): boolean;       // sent, ไม่ถูกยกเลิกส่ง, ไม่ใช่ system, ไม่มี localAttachments

// room/usePinActions.ts
export function usePinActions(o: { roomId: string; state: RoomState | undefined; meId: string; peerName: string }):
  { pin(id: string): void; unpin(id: string): void };
// MessageMenu props เพิ่ม: pinned: boolean; onPin?(): void   ← ไม่มี onPin = ไม่แสดงรายการ
```

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน** ใช้ห้องจริงบน fake API แบบ `roomCatchUp.test.tsx` เพิ่ม `pins`, `pin`, `unpin` ใน `apiMock`

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `the menu offers ปักหมุด after คัดลอก, and เอาหมุดออก on a pinned message` | ลำดับชื่อรายการตาม spec ข้อ 1 ทั้งข้อความของเราและของอีกฝ่าย |
| `no pin item while offline, in a closed room, before the pins are known, or on a message not sent` | ไม่พบทั้งสองคำในทั้งสี่กรณี ห้องที่ `api.pins` ตอบ 404 ไม่มี Toast |
| `a fourth pin asks, naming the pin held longest` | หัว “ปักครบ 3 ข้อความแล้ว” เนื้อความตรง spec ทั้งกรณี “ที่ Mint ปักไว้” และ “ที่คุณปักไว้”, Focus ที่ “ยกเลิก”, ยกเลิกแล้ว `api.pin` ไม่ถูกเรียก, ยืนยันแล้วเรียกด้วย `replace` ของ `items[0]` |
| `a 409 asks again with the pins it brought` | กล่องที่สองแสดงข้อความของหมุดเก่าสุดใหม่จาก `ApiError.data` |
| `the question closes when either message is unsent` | ส่ง `message.deleted` ของแต่ละข้อความ กล่องหายและไม่มีคำขอ |
| `replacing after the connection dropped says it failed` | ปิด socket ขณะกล่องเปิด กดแทน `api.pin` ไม่ถูกเรียก Toast “ปักหมุดไม่สำเร็จ” (Review Focus 3) |
| `refused, timed out and unknown each say so once` | 403 → Toast “ปักหมุดไม่สำเร็จ” และ `api.rooms` ถูกเรียกอีกครั้ง; Timeout แล้ว `api.pins` บอกว่าปักแล้ว → ไม่มี Toast; อ่านไม่ได้ → “ตรวจสอบหมุดไม่ได้ รอเชื่อมต่ออีกครั้ง”; `unpin` ใช้ “เอาหมุดออกไม่สำเร็จ”; `api.pin` ถูกเรียกครั้งเดียวทุกกรณี |
| `pins that failed to load are asked for again when the socket opens` | `api.pins` ครั้งแรก reject ครั้งที่สองเกิดหลัง reconnect เท่านั้น |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.client.ts test/client/pinActions.test.tsx`
- [ ] **Step 3: เขียน `api.ts` และ `usePins.ts`** จัดผลแบบเดียวกับ `useReactionWrites`: status ต่ำกว่า 500 ที่ไม่ใช่ 408 คือถูกปฏิเสธ นอกนั้นเรียก `api.pins` เพื่อดูว่าผลเกิดแล้วหรือยัง 409 ให้ `reconcilePins(ApiError.data.pins)` แล้วคืน `'full'` โดยไม่มี Toast เมื่อ socket ไม่ open ไม่ส่งคำขอ ขึ้น Toast ไม่สำเร็จ คืน `'failed'`
- [ ] **Step 4: เรียก `loadPins` จาก `Room.tsx`** เมื่อห้อง `ready` และ `pinsNeedLoad(state)` ตอนเปิดห้องและทุกครั้งที่ `status` กลับเป็น `open`
- [ ] **Step 5: เขียน `usePinActions`** วนถามจนได้ผลที่ไม่ใช่ `'full'` ใช้ `useConfirm` กับ `signal` ที่ abort เมื่อข้อความที่จะปักหรือหมุดในกล่องถูกยกเลิกส่ง ข้อความในคำพูดใช้ `short(text, 60)` และ `pinText` ใน Task 5 จะมาแทนเมื่อไม่มีข้อความ (ระหว่างนี้ใช้ `messageSnippet`)
- [ ] **Step 6: ต่อเมนู** `onPin` ส่งเข้ามาเฉพาะเมื่อ `canPin`, `roomOpen`, socket open และ `state.pins` ไม่เป็น undefined
- [ ] **Step 7: รันให้ผ่าน** แล้ว `npm run test:client`, `npm run build` ตรวจว่า start JS ไม่เกินงบ
- [ ] **Step 8: Commit** `feat: pin and unpin from the message menu`

---

### Task 5: แถบหมุดแบบวน

**Files:**
- Create: `src/client/lib/pins.ts`, `src/client/components/room/PinnedBar.tsx`, `test/client/pinnedBar.test.tsx`
- Modify: `src/client/screens/Room.tsx`, `src/client/components/room/usePinActions.ts` (ใช้ `pinText`), `test/client/contrast.test.ts`

**Interfaces:**
- Consumes: `RoomState.pins`, `pinnedMessage`
- Produces:

```ts
// lib/pins.ts
export interface Cycle { shown: string; known: string[] }            // message id ที่แสดงอยู่ และชุดที่เคยเห็น
export function cycleOn(prev: Cycle | null, items: readonly PinRef[]): Cycle | null;
export function cycleNext(c: Cycle, items: readonly PinRef[]): Cycle; // 3 → 2 → 1 → 3
export function pinText(m: LocalMessage | undefined): string;        // บรรทัดเดียว ไม่เกิน 120 ตัวอักษร
export function pinnedByText(by: string, meId: string, peerName: string, peerDeleted: boolean): string;
export function pinChangeText(c: NonNullable<PinnedState['change']>, peerName: string): string;

// room/PinnedBar.tsx
export function PinnedBar(p: { index: number; count: number; text: string; by: string; busy: boolean;
  onGo(viaKeyboard: boolean): void; onGoneFocused(): void }): ReactNode;
```

- [ ] **Step 1: เขียนเทสต์ฟังก์ชันที่ยังไม่ผ่าน**

```ts
const pins = (...ids: string[]) => ids.map((messageId, i) => ({ messageId, seq: i + 1, by: 'me', at: i + 1 }));
it('starts at the newest and goes round', () => {
  let c = cycleOn(null, pins('a', 'b', 'c'))!;
  const seen = [c.shown];
  for (let i = 0; i < 3; i++) seen.push((c = cycleNext(c, pins('a', 'b', 'c'))).shown);
  expect(seen).toEqual(['c', 'b', 'a', 'c']);
});
it('goes to a new pin, stays on the shown one when another goes, and falls back to the newest left', () => {
  const at = (shown: string) => ({ shown, known: ['a', 'b', 'c'] });
  expect(cycleOn(at('a'), pins('b', 'c', 'd'))!.shown).toBe('d');
  expect(cycleOn(at('a'), pins('a', 'b'))!.shown).toBe('a');
  expect(cycleOn(at('b'), pins('a', 'c'))!.shown).toBe('c');
  expect(cycleOn(at('a'), [])).toBeNull();
});
it('says what a pin is in one line', () => {
  expect(pinText(msg({ text: 'ก\n\nข' }))).toBe('ก ข');
  expect(pinText(msg({ text: 'x'.repeat(4000) })).length).toBeLessThanOrEqual(121);
  expect(pinText(msg({ text: null, attachments: [img, img, img] }))).toBe('รูป 3 รูป');
  expect(pinText(msg({ text: null, attachments: [img], filesGone: true }))).toBe('ไฟล์นี้ถูกลบแล้ว');
  expect(pinText(msg({ text: 'Caption', attachments: [img], filesGone: true }))).toBe('Caption');
  expect(pinText(undefined)).toBe('กำลังโหลดข้อความ');
});
it('says who pinned it', () => {
  expect(pinnedByText('me', 'me', 'Mint', false)).toBe('คุณปักไว้');
  expect(pinnedByText('u2', 'me', 'Mint', false)).toBe('Mint ปักไว้');
  expect(pinnedByText('u2', 'me', 'บัญชีที่ถูกลบ', true)).toBe('บัญชีที่ถูกลบปักไว้');
});
```

- [ ] **Step 2: เขียนเทสต์ในห้องที่ยังไม่ผ่าน** ใช้ harness ของ `roomCatchUp.test.tsx`

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `no pins: no bar. One pin: no count. Three: "3 จาก 3"` | ข้อความตาม spec ข้อ 3 และ accessible name ตามข้อ Accessibility ตรงตัว |
| `four taps visit 3, 2, 1, 3 and ring each message` | id ที่ได้ `ring-2` ตามลำดับ และ `scrollTop` เปลี่ยนไปที่ข้อความนั้น |
| `taps while it is on its way count once` | แตะ 3 ครั้งก่อน frame ถัดไป แถบขยับครั้งเดียว (Review Focus 1) |
| `a pin on a closed or deleted friend's room can be visited` | `canSend: false` แถบยังทำงาน ชื่อเป็น “บัญชีที่ถูกลบปักไว้” |
| `from the keyboard focus goes to the message; a tap leaves it alone` | `document.activeElement` เป็น `[data-msg-id]` เฉพาะกรณี `:focus-visible` |
| `the bar going away under focus hands it to the room's name` | `document.activeElement` คือ h1 ของหัวห้อง ไม่ใช่ `#composer` |
| `the friend's live change is announced, mine and old ones are not` | `[role="status"]` ได้ “Mint ปักหมุดข้อความ”, “Mint เปลี่ยนหมุด”, “Mint เอาหมุดออก”; actor เป็นเราจากอีกเครื่อง หรือเฟรมไล่ตามหลาย event ได้ว่าง (Review Focus 5) |
| `short screen: one line with 3/3` | ตั้ง `visualViewport.height` ต่ำกว่าเกณฑ์ ไม่มีบรรทัด “Mint ปักไว้” |

- [ ] **Step 3: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.client.ts test/client/pinnedBar.test.tsx`
- [ ] **Step 4: เขียน `lib/pins.ts` และ `PinnedBar`** ปุ่มเดียว `bg-surface rounded-[16px]` สูง 56 px (จอเตี้ย 44 px) บรรทัดบน `text-caption text-sub` บรรทัดล่าง `text-secondary text-ink` ทั้งคู่ `truncate` ใน `min-w-0` (Review Focus 4) ขีดซ้าย 3 px หมุดที่ 1 อยู่บนสุด ขีดเข้ม `bg-ink` ขีดอื่น `bg-field-stroke` ตรวจว่า `contrast.test.ts` มีคู่ `ink`, `sub` (4.5:1) และ `field-stroke` (3:1) บน `surface` เพิ่มเฉพาะคู่ที่ขาด · `onGoneFocused` เรียกจาก cleanup ของ `useLayoutEffect` เมื่อปุ่มยังเป็น `document.activeElement`
- [ ] **Step 5: ต่อเข้า `Room.tsx`** วางท้าย `below` ต่อจาก `notice` และ `nudge` เก็บ `Cycle` เป็น state ของห้อง ปุ่มไม่รับการกดจนกว่า `settled` แยกส่วนที่เลื่อนและ Highlight ออกจาก `jumpTo` ให้แถบใช้ร่วม และใช้ `focusAfterPasswordSet(false, …)` เดิมสำหรับ `onGoneFocused` ถ้ายังเลื่อนไปไม่ถึงให้ขึ้น Toast “ไม่พบข้อความต้นทาง” ไว้ก่อน Task 6 จะแทนด้วย Sheet
- [ ] **Step 6: รันให้ผ่าน** แล้ว `npm run test:client`
- [ ] **Step 7: ดูของจริงใน Browser** `npm run dev` ด้วยบัญชีจำลองสองบัญชี ที่ 390, 800, 1060 และ 1440 px ทั้ง Light และ Dark ปักและเอาออกตอนอยู่ล่างสุดและตอนเลื่อนขึ้น ข้อความต้องไม่ขยับ เก็บภาพไว้ให้ Jean
- [ ] **Step 8: Commit** `feat: the pinned bar goes round a room's pins`

---

### Task 6: Sheet สำหรับหมุดที่เลื่อนไปไม่ถึง

**Files:**
- Create: `src/client/components/room/PinnedSheet.tsx`, `test/client/pinnedSheet.test.tsx`
- Modify: `src/client/rooms.tsx` (`ensureMessage`), `src/client/screens/Room.tsx`, `src/client/lib/pins.ts`

**Interfaces:**
- Consumes: `Cycle`, `cycleNext`, `pinnedMessage`, `unpin`, `Viewer` prop `preview`
- Produces:

```ts
// rooms.tsx   เดิมคืน boolean ผู้เรียกมีที่เดียวคือ Room.tsx
export type Reach = 'found' | 'too_old' | 'failed' | 'stopped';
ensureMessage(roomId: string, id: string, signal?: AbortSignal): Promise<Reach>;
// lib/pins.ts
export const PIN_JUMP_MS = 3000;
export type Miss = 'old' | 'offline' | 'slow';
export const MISS_TEXT: Record<Miss, string>;           // สามประโยคใน spec ข้อ 5
// room/PinnedSheet.tsx   default export โหลดด้วย lazy()
export default function PinnedSheet(p: { message: LocalMessage; senderName: string; miss: Miss; canUnpin: boolean;
  onUnpin(): void; onClose(): void }): ReactNode;
```

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน** ห้องมี 60 ข้อความในเครื่อง (seq 4,941–5,000) หมุดชี้ข้อความ seq 1 ที่มีแค่ใน `copies` `api.history` คืนหน้าละ 50 ที่ต่อเนื่องกัน `happy-dom` มี `showModal` แต่ไม่ส่ง `cancel` เมื่อกด Escape ให้เทสต์ส่ง event เอง

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `20 pages back and not there: the sheet opens with the whole message` | `api.history` ถูกเรียก 20 ครั้ง คำอธิบาย “ข้อความนี้เก่าเกินกว่าจะเลื่อนไปหาในแชทได้” มีชื่อผู้ส่ง วันที่ เวลา ลิงก์กดได้ |
| `slower than 3 s, or a failed page: the sheet opens and paging stops` | `api.history` ค้าง เลื่อนเวลา 3,000 ms Sheet เปิดด้วย “ยังเลื่อนไปหาข้อความนี้ในแชทไม่ได้” ปล่อยหน้าที่ค้างแล้วไม่มีคำขอเพิ่ม |
| `offline and not on the device: the sheet opens at once` | ไม่มีคำขอ ใช้คำของ Offline ไม่มีปุ่ม “เอาหมุดออก” แต่มี “คัดลอก” |
| `a page that lands behind the sheet does not move the reader` | ผู้อ่านเห็นข้อความ X ที่ระยะ d จากบนก่อนแตะ หลังปิด Sheet X อยู่ที่ d ทั้งกรณีหน้าโหลดเสร็จก่อนและหลัง Sheet เปิด |
| `messages arriving behind the sheet are not read` | อยู่ล่างสุด เปิด Sheet ส่งข้อความใหม่ ไม่มีเฟรม `read` จนปิด Sheet |
| `closing goes to the next pin; the pin going away closes it at the newest left` | สามกรณี: ปิดเอง, กด “เอาหมุดออก”, ได้ event ว่าอีกฝ่ายเอาออก |
| `an unsend closes the sheet and the picture over it` | ไม่เหลือข้อความเดิมใน `document.body` |
| `a picture opens over the sheet; Escape and Back close only the picture` | หลัง Escape และหลัง `nav.back()` Sheet ยังอยู่ กดอีกครั้ง Sheet ปิด ห้องยังอยู่ |
| `leaving the room on the way opens no sheet` | เปลี่ยนไปห้อง `r2` ก่อนครบ 3 วินาที ไม่มี `dialog` และไม่มีคำขอเพิ่มของ `r1` (Review Focus 2) |
| `a deleted account's files stay gone in the sheet` | “ไฟล์นี้ถูกลบแล้ว” ไม่มี `img` ไม่มี `a` ไปที่ `/api/files/` |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.client.ts test/client/pinnedSheet.test.tsx`
- [ ] **Step 3: ปรับ `ensureMessage`** ตอบทันทีที่ `signal` abort แม้หน้ายังค้าง และไม่ขอหน้าถัดไป ย้อนครบ 20 หน้าหรือถึงข้อความแรกแล้วไม่เจอเป็น `'too_old'` โหลดพลาดเป็น `'failed'` การแตะ Quote เดิมใช้ Toast เดิมเมื่อไม่ใช่ `'found'`
- [ ] **Step 4: คงตำแหน่งแชทใน `Room.tsx`** จำ `{ scrollHeight, scrollTop }` หลังทุก layout, scroll และ `onGrow` เมื่อข้อความแรกเปลี่ยนโดยไม่มี `prependSnap` ให้ตั้ง `scrollTop` เป็นค่าสัมบูรณ์ `top + ความสูงที่เพิ่ม` แบบ `prependSnap` เดิม ห้ามบวกเพิ่มจากค่าปัจจุบัน เพราะ Chrome ปรับ scroll anchoring เอง ถ้าห้องถูกบังอยู่ให้เพิ่มความสูงเดียวกันเข้า `paused.current.top` ด้วย ไม่อย่างนั้นตอนเปิดกลับจะเด้งผิดที่
- [ ] **Step 5: เขียน `PinnedSheet`** ใช้ `<dialog>` กับ `showModal()` และ `nav.interceptBack` ตามแบบ `ForwardDialog` ตัว `dialog` เต็มจอโปร่งใส มีแผงล่าง `max-w-[560px] rounded-t-[28px] bg-bg` หน้าตาเดียวกับ `BottomSheet` และมี `Viewer` เป็นพี่น้องของแผงเพื่อให้เต็มจอ ไฟล์ใช้ `AttachmentBody` ด้วย `roomId={null}` จึงไม่เก็บ thumb ลงเครื่อง ลิงก์ใช้ `splitLinks` และ `LinkPreviewCard` เดิม แผงเป็น `inert` ขณะ Viewer เปิด
- [ ] **Step 6: ต่อเข้า `Room.tsx`** `status` ไม่ใช่ `open` และข้อความไม่อยู่ในเครื่องให้เปิด Sheet ทันที นอกนั้น abort ที่ `PIN_JUMP_MS` และเมื่อออกจากห้อง นับ Sheet เป็น `covered` เหมือน `forward.active` เอาหมุดออกแล้วให้ Sheet ปิดจากสถานะที่เปลี่ยน ไม่ปิดก่อน Server ยืนยัน
- [ ] **Step 7: รันให้ผ่าน** แล้ว `npm run test:client`, `npm run build` ตรวจว่า `PinnedSheet` เป็น chunk แยกและ start JS ไม่เกินงบ
- [ ] **Step 8: Commit** `feat: a pin too old to scroll to opens in a sheet`

---

### Task 7: ตรวจทั้งงานใน Local

**Files:**
- Modify: spec (สถานะและผลตรวจ), `README.md` เฉพาะถ้ามีวิธีรันเปลี่ยน
- Test: เพิ่มเคสในไฟล์เทสต์เดิมของแต่ละ task เมื่อเจอช่องว่าง

- [ ] **Step 1: รันทั้งชุด** `npm run typecheck && npm test && npm run build` ต้องผ่านทั้งหมด จดจำนวนเคสและขนาด start JS
- [ ] **Step 2: เดิน P01–P22 ใน Local** ด้วยบัญชีจำลองสองบัญชีบน `npm run dev` ลงผลทีละข้อเป็น ผ่าน, ผ่านด้วยเทสต์อัตโนมัติ หรือยังไม่ได้ลอง

| ข้อ | วิธี |
|---|---|
| P01–P08, P10–P12, P14, P21 | สองหน้าต่างใน Browser |
| P09 | สร้างข้อความเกิน 1,000 ด้วยสคริปต์ใน scratchpad ยิงไป Local เท่านั้น แล้วเปิดด้วยบัญชีที่ล้าง Cache |
| P13 | ลบบัญชีจำลองผ่าน admin route ใน Local |
| P05–P06, P15–P18 | เทสต์ใน Task 1–4 เป็นหลัก |
| P19 | build ของ `716fcf3` เปิดคู่กับ Worker ใหม่ใน Local แล้วอัปเดต |
| P20, P22 | ขนาดจอและ Keyboard ใน Browser VoiceOver และ iPhone จริงเป็นของรอบ Dev |

- [ ] **Step 3: วัดแถวที่เขียนต่อการปักหนึ่งครั้ง** จาก `rowsWritten` ของ cursor ใน `runInDurableObject` แล้วแก้ตัวเลขประมาณ “ไม่ถึง 10 แถว” ใน spec ข้อ 10 ให้ตรง
- [ ] **Step 4: บันทึกผลลง spec** หัวข้อ “ผลทดสอบ Local” และแก้สถานะ ระบุข้อที่ยังไม่ได้ลองตามจริง
- [ ] **Step 5: Commit** `docs: pinned messages local test results` แล้วหยุดรอ Jean สั่งขึ้น Dev

## หลังแผนนี้

ขึ้น Dev ให้ Jean ลองบน iPhone, เปิด PR และขึ้น Production เป็นขั้นที่ Jean สั่งแยกทีละขั้น การย้อนรุ่นปลอดภัยเพราะไม่มี migration รุ่นเก่าข้าม `room.pins` ได้ และข้อ 12 กติกา 5 กันหมุดของข้อความที่ถูกยกเลิกส่งระหว่างย้อนรุ่น
