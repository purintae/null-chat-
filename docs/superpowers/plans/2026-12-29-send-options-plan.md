# Null[Chat] ส่งเงียบและตั้งเวลาส่ง Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**สถานะ:** Jean เลือกทำแบบ Subagent ทีละ task 29 ธ.ค. 2569 ทำครบทั้ง 10 task และผ่านการตรวจทั้ง branch แล้ว ดู[บันทึก](2026-12-29-send-options-plan-execution-ledger.md)

**Goal:** กดค้างที่ปุ่มส่งแล้วเลือกส่งแบบเงียบหรือตั้งเวลาส่งได้ และจัดการข้อความที่รอส่งจากแถบเหนือช่องพิมพ์

**Architecture:**
- ส่งเงียบคือ Bit ใหม่ใน `flags` ของข้อความ ห้องทำงานเหมือนเดิม มีแค่ Hub ของผู้รับที่ไม่ส่ง Push และแอปที่ไม่ขึ้นแบนเนอร์
- ข้อความที่ตั้งเวลาอยู่ในตาราง `scheduled` ของ UserHub คนส่ง คลาส `Schedule` ถือกติกาทั้งหมด Hub มีแค่ RPC บาง ๆ กับ `alarm()` ถึงเวลาแล้วเรียก `ChatRoom.send` ตัวเดิมด้วย id เดิม
- Client เก็บรายการรอส่งแยกจาก `RoomState` จึงไม่ลง IndexedDB Sheet ทั้งสองเป็น chunk แยก

**Tech Stack:** React 19, TypeScript, Hono, Cloudflare Durable Objects (SQLite, Alarms), D1, Tailwind CSS v4, `@ui-sdk/react`, lucide-react, Vitest

**Spec:** [2026-12-29-send-options-design.md](../specs/2026-12-29-send-options-design.md) (Jean อนุมัติ 29 ธ.ค. 2569) คนทำต้องอ่านทั้งฉบับ “ข้อ” และ A1–A17 ในแผนนี้หมายถึงหัวข้อและลำดับใน Acceptance ของ Spec “กติกา 1–7” อยู่ในข้อ 9

## Global Constraints

- ค่าคงที่อยู่ใน `src/shared/limits.ts` ที่เดียว: `SCHEDULED_MAX = 20` ต่อห้อง, `SCHEDULE_MIN_MS = 60_000`, `SCHEDULE_MAX_MS = 365 * 86_400_000`, `SCHEDULE_LATE_MS = 3_600_000`
- `SILENT = 8` อยู่ใน `src/shared/protocol.ts` Bit 1, 2, 4 เป็นของ Forward ห้ามใช้ซ้ำ
- ไม่มี D1 migration ใช้ตาราง `app_state` ที่มีอยู่ ไม่เปลี่ยน `VERSION` ของ IndexedDB
- เนื้อความที่รอส่งห้ามอยู่ใน `console`, Push, รายการแจ้งเตือน, IndexedDB หรือ State ของห้อง และห้ามส่งไปเครื่องของอีกฝ่ายก่อนถึงเวลา
- คำที่ผู้ใช้เห็นต้องไม่ต่างกันระหว่างถูกบล็อกกับเลิกเป็นเพื่อน
- คำใน UI ใช้ตาม Spec ตรงตัว
- “ตอนนี้” ฝั่ง Client ใช้ `serverNow()` วันที่แสดงตามเขตเวลาของเครื่อง
- สีใช้ Token เดิม ห้าม hex ในคอมโพเนนต์ ระยะใช้ px แบบ arbitrary ห้ามแก้ไฟล์ใน `src/components/liquid-glass/`
- JS ตอนเปิดแอปไม่เกิน 236.00 kB gzip (`npm run build` ตรวจให้)
- Repo เป็น Public ห้ามใส่ข้อมูลส่วนตัว เทสต์ใช้ชื่อสมมติ
- ทุก task จบด้วย `npm run typecheck` ผ่าน และเทสต์เดิมผ่านโดยไม่แก้ assertion เดิม
- ห้าม Deploy, push หรือเปิด PR จนกว่า Jean สั่ง

## Review Focus

1. **ระบบล่มแล้วกลับมา มีข้อความถึงเวลาพร้อมกัน 20 ข้อความ:** ออกครบตามลำดับที่ตั้งไว้ ข้อความละครั้ง (เทสต์ใน Task 3)
2. **นาฬิกาเครื่องเพี้ยน 10 นาที:** “อีก 1 ชั่วโมง” ต้องเป็นหนึ่งชั่วโมงจริง และไม่ถูก Server ปฏิเสธ (เทสต์ใน Task 6)
3. **เปิด Sheet ตั้งเวลาค้างไว้นาน:** เวลาที่เห็นในแถวต้องเป็นเวลาที่ใช้จริงตอนแตะ และแถวที่เลยไปแล้วหายไป (เทสต์ใน Task 7)
4. **กดค้างแล้วเลื่อนนิ้วออกจากปุ่ม หรือกดค้างแล้วยกนิ้ว:** ข้อความต้องไม่ถูกส่งโดยไม่ตั้งใจ (เทสต์ใน Task 7)
5. **สลับห้องบน Desktop ระหว่างรอคำตอบ หรือระหว่างแก้ข้อความที่รอส่ง:** ข้อความร่างของห้องใหม่ไม่หาย และไม่มี Sheet หรือ Toast ของห้องเดิมตามมา (เทสต์ใน Task 8)

## โครงไฟล์

| ไฟล์ | หน้าที่ | Task |
|---|---|---|
| `src/shared/protocol.ts`, `src/shared/limits.ts` | `SILENT`, `ScheduledMessage`, ค่าคงที่ | 1, 3 |
| `src/worker/do/chatroom.ts` | รับ `silent`, ตอบ `sendState` | 1, 3 |
| `src/worker/do/schedule.ts` (ใหม่) | ตาราง กติกา การลองใหม่ และเวลาของ Alarm | 3, 5 |
| `src/worker/do/userhub.ts` | ข้าม Push, RPC ของรายการรอส่ง, `alarm()`, `kickAll`, `afterRestore` | 1, 3–5 |
| `src/worker/http/scheduled.ts` (ใหม่), `src/worker/index.ts` | HTTP | 4 |
| `src/shared/activity.ts`, `src/worker/push/payload.ts` | `schedule.failed` | 4 |
| `src/worker/http/restore.ts`, `docs/runbooks/restore.md` | เครื่องหมายระหว่างกู้คืน | 5 |
| `src/client/rooms.tsx`, `store.ts`, `local/db.ts`, `files/outbox.ts`, `lib/otherRoomToast.ts`, `components/MessageItem.tsx` | ส่งเงียบฝั่งเครื่อง | 2 |
| `src/client/lib/schedule.ts`, `src/client/useScheduled.ts` (ใหม่), `src/client/api.ts` | เวลา คำสั่ง และรายการ | 6 |
| `src/client/ui/AnchorMenu.tsx`, `components/room/SendOptions.tsx`, `components/room/ScheduleSheet.tsx` (ใหม่), `components/Composer.tsx` | เมนูและ Sheet ตั้งเวลา | 7 |
| `components/room/ScheduledBar.tsx`, `ScheduledSheet.tsx`, `useScheduledBar.tsx` (ใหม่), `useComposerTarget.ts`, `ComposerBar.tsx`, `screens/Room.tsx` | แถบ รายการ และการแก้ | 8 |
| `src/client/lib/activity.ts`, `screens/Activity.tsx`, `nav/routes.ts` | แจ้งส่งไม่ได้ และเปิดจาก Push | 9 |

---

### Task 1: ส่งเงียบ (Server)

**Files:**
- Modify: `src/shared/protocol.ts`, `src/worker/do/chatroom.ts`, `src/worker/do/userhub.ts`
- Test: `test/worker/silent.test.ts` (ใหม่)

**Interfaces:**
- Produces:

```ts
// shared/protocol.ts
export const SILENT = 8; // Message.flags
// ClientMsg 'send' เพิ่ม silent?: boolean
// ChatRoom
send(userId: string, input: { id: string; text: string; replyToId?: string; attachments?: Attachment[]; silent?: boolean }): Promise<SendResult>;
```

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน** ใช้ `signup`, `befriend`, `openSocket` และวิธีดัก Push ของ `push-api.test.ts` (ย้ายตัวช่วยที่ใช้ร่วมไป `test/worker/push-helpers.ts` โดยไม่แก้ assertion เดิม)

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `a silent message carries the flag to both people` (A3) | event ของทั้งสอง socket มี `message.flags === SILENT` |
| `a silent message pushes nothing, and counts in the next push's badge` (A1) | ส่งเงียบ → 0 push, `room_badge.unread === 1`; ส่งปกติต่อ → 1 push, `app_badge === 2` |
| `a silent message with files and a reply is silent too` | `attachments.length === 1`, `replyToId` ตรง, 0 push |
| `a retry with the same id keeps the first answer` | ส่ง id เดิมโดยไม่มี `silent` → ack `seq` เดิม, `flags` ยังเป็น 8 |
| `forwarding a silent message is an ordinary send` | ข้อความปลายทาง `flags & SILENT === 0`, มี push |
| `silent must be a boolean` | `silent: 'yes'` → socket ปิดด้วย `CLOSE_POLICY` |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.worker.ts test/worker/silent.test.ts` ต้อง FAIL ที่ `flags`
- [ ] **Step 3: ทำ** `ChatRoom.send` ใส่ `input.silent ? SILENT : 0` ทั้งใน INSERT และ `message.flags`; `parseClientMsg` ตรวจชนิด; `routeSend` ส่ง `silent` ต่อ; `onRoomEvent` คืนหลังเขียน `room_badge` เมื่อ `event.message.flags & SILENT`
- [ ] **Step 4: รันให้ผ่าน** คำสั่งเดิม แล้ว `npm run test:worker` และ `npm run typecheck`
- [ ] **Step 5: Commit** `feat: silent messages send no push`

---

### Task 2: ส่งเงียบ (Client)

**Files:**
- Modify: `src/client/store.ts`, `src/client/rooms.tsx`, `src/client/local/db.ts`, `src/client/files/outbox.ts`, `src/client/lib/otherRoomToast.ts`, `src/client/components/MessageItem.tsx`
- Test: `test/client/silentSend.test.tsx` (ใหม่), `test/client/outbox.test.ts`, `test/client/store.test.ts`

**Interfaces:**
- Consumes: `SILENT`, `ClientMsg.send.silent`
- Produces:

```ts
// rooms.tsx (useRoomActions)
send(roomId: string, text: string, replyToId?: string, opts?: { silent?: boolean }): boolean;
sendFiles(roomId: string, files: PreparedFile[], text: string, replyToId?: string, opts?: { silent?: boolean }): { refused: Refusal[] };
// store.ts: addPending(msg) เพิ่ม silent?: boolean → flags
// db.ts: PendingText เพิ่ม silent?: true
// outbox.ts: enqueue(…, opts: { replyToId?: string; silent?: boolean }), OutboxEntry.silent?: boolean
```

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน** ใช้ `roomHarness`

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `a silent send says so on the wire and shows the mark at once` (A3) | เฟรม `send` มี `silent: true`; Bubble มี `svg.lucide-bell-off` และข้อความ sr-only `ส่งแบบเงียบ` ก่อนได้ ack |
| `an ordinary send has neither` | เฟรมไม่มีคีย์ `silent` |
| `the friend sees nothing special` (A3) | ข้อความจาก `u2` ที่ `flags: 8` ไม่มีเครื่องหมาย |
| `retry after a nack is silent again` (A4) | หลัง `nack` กดลองใหม่ เฟรมที่สองมี `silent: true` |
| `a text recovered after a reload is silent again` (A4) | `PendingText { silent: true }` → `markMissing` → ลองใหม่ มี `silent: true` |
| `files: every message of one pick is silent, and so is a retry` | 11 ไฟล์ → สอง `send` มี `silent: true` ทั้งคู่ |
| `no banner for a silent message from another room` (A2) | `otherRoomToast` คืน `null` เมื่อ `flags: 8`; ตัวเลขยังไม่อ่านของห้องเพิ่ม |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.client.ts test/client/silentSend.test.tsx`
- [ ] **Step 3: ทำ** `retry` อ่านจาก `m.flags & SILENT` เครื่องหมายอยู่ใน `timeContent` ก่อนเวลา ขนาด 12 px เฉพาะ `mine` จึงขึ้นทั้งใต้ข้อความ บนรูป และในการ์ดลิงก์
- [ ] **Step 4: รันให้ผ่าน** `npm run test:client` และ `npm run typecheck`
- [ ] **Step 5: Commit** `feat: silent sends stay silent through retries, with a mark for the sender`

---

### Task 3: ตารางรอส่งและ Alarm (Server)

**Files:**
- Create: `src/worker/do/schedule.ts`, `test/worker/schedule.test.ts`
- Modify: `src/shared/limits.ts`, `src/shared/protocol.ts`, `src/worker/do/chatroom.ts`, `src/worker/do/userhub.ts`

**Interfaces:**
- Produces:

```ts
// shared/protocol.ts
export interface ScheduledMessage {
  id: string; roomId: string; text: string; replyToId: string | null;
  sendAt: number; createdAt: number; state: 'waiting' | 'sending' | 'unsure' | 'failed';
}
// ServerMsg เพิ่ม { t: 'scheduled.changed'; roomId: string }

// ChatRoom RPC: ไม่ throw กับคนนอกหรือห้องที่ไม่มีสมาชิก (canSend: false)
sendState(userId: string, id: string): Promise<{ canSend: boolean; sent: boolean }>;

// worker/do/schedule.ts
export type ScheduleReason = 'invalid' | 'not_allowed' | 'not_found' | 'full' | 'sent' | 'unavailable';
export type ScheduleResult = { ok: true; items: ScheduledMessage[] } | { ok: false; reason: ScheduleReason };
export interface ScheduleInput { id: string; roomId: string; peerId: string | null; text: string; replyToId: string | null; sendAt: number }
export class Schedule {
  constructor(ctx: DurableObjectState, env: Env, on: {
    userId(): string | undefined;
    revoked(): boolean;
    changed(roomId: string): Promise<void>;
    failed(row: { id: string; roomId: string; peerId: string | null }): Promise<void>;
  });
  /** เทสต์แทนที่ได้ เหมือน pushTransport */
  roomOf: (roomId: string) => { send: ChatRoom['send']; sendState: ChatRoom['sendState'] };
  list(roomId: string): ScheduledMessage[];                       // failed ก่อน แล้ว sendAt, createdAt, id
  put(i: ScheduleInput): Promise<ScheduleResult>;
  patch(roomId: string, id: string, change: { text?: string; sendAt?: number }): Promise<ScheduleResult>;
  cancel(roomId: string, id: string): Promise<ScheduleResult>;
  sendNow(roomId: string, id: string): Promise<ScheduleResult>;
  run(): Promise<void>;                                           // ไม่ throw
  rearm(notBefore?: number): Promise<void>;
}

// UserHub RPC: ทุกตัวรับ userId เพราะ Hub ที่ไม่เคยมี socket ยังไม่รู้ว่าเป็นของใคร (แบบ pushSubscribe)
scheduleList(roomId: string): Promise<ScheduledMessage[]>;
schedulePut(userId: string, i: ScheduleInput): Promise<ScheduleResult>;
schedulePatch(userId: string, roomId: string, id: string, change: { text?: string; sendAt?: number }): Promise<ScheduleResult>;
scheduleCancel(userId: string, roomId: string, id: string): Promise<ScheduleResult>;
scheduleSendNow(userId: string, roomId: string, id: string): Promise<ScheduleResult>;
```

ตาราง

```sql
CREATE TABLE IF NOT EXISTS scheduled (
  id TEXT PRIMARY KEY, room_id TEXT NOT NULL, peer_id TEXT, text TEXT NOT NULL, reply_to_id TEXT,
  send_at INTEGER NOT NULL, next_at INTEGER NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL)
```

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน** ใช้ `runInDurableObject` และ `runDurableObjectAlarm` จาก `cloudflare:test` เลื่อนเวลาโดยแก้ `send_at`, `next_at` ใน SQL ห้องที่ขัดข้องจำลองด้วย `roomOf`

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `the alarm is the earliest waiting time, and none when nothing waits` | ตั้ง 14:00 แล้ว 13:00 → `getAlarm()` = 13:00; ยกเลิก 13:00 → 14:00; ยกเลิกหมด → `null` |
| `at its time the message is in the room once, with its reply, and the row is gone` (A5) | `messages` มี id เดิม, `reply_to_id` ตรง, `created_at` คือเวลาที่ส่ง; อีกฝ่ายได้ push ปกติ; คนส่งได้ `scheduled.changed` |
| `put refuses bad input` (A11) | เวลาที่ผ่านแล้ว, เกิน `SCHEDULE_MAX_MS` + 60 วินาที, ข้อความว่าง, 4,001 ตัวอักษร, id ไม่ใช่ UUID → `invalid`; ข้อความที่ 21 → `full`; ห้องปิด → `not_allowed` |
| `put again with the same id replaces text and time` | เหลือแถวเดียว ค่าใหม่ `created_at` เดิม |
| `put with an id the room already has says sent` | `reason: 'sent'` ไม่มีแถว |
| `twenty overdue messages go out in order, each once` | ลำดับ `seq` ตรง `send_at` แล้ว `created_at`; รัน alarm ซ้ำแล้วจำนวนไม่เพิ่ม |
| `one that fails does not hold the others` (A9) | `roomOf` throw เฉพาะแถวแรก → แถวสองส่งแล้ว แถวแรก `unsure`, `next_at > now` |
| `stored but the answer was lost: cancel says not_found, and nothing is sent twice` (A8) | `roomOf.send` เรียกของจริงแล้ว throw → `cancel` ได้ `not_found`; ห้องมีข้อความเดียว |
| `not stored and the answer was lost: cancel works, and it is never sent` (A8) | throw ก่อนเรียก → `cancel` ok → alarm ถัดไปไม่ส่ง |
| `while the room can not say, cancel and patch change nothing` | `sendState` throw → `unavailable` แถวเหมือนเดิม |
| `cancel during a send waits for it` (A8) | ค้าง `send` ไว้ เรียก `cancel` แล้วปล่อย → `not_found` ห้องมีข้อความเดียว |
| `a row left at sending by a dead hub is taken as unsure` | แถว `sending` ที่ไม่มีงานค้าง → `cancel` ถาม `sendState` ก่อน |
| `a closed room fails at once, a room that lost its members is healed first` (A13) | ห้องปิด → `failed` หลังลองสองครั้ง; ลบ `members` ใน DO → ส่งสำเร็จ |
| `a reply whose original is gone goes out without it` | `not_found` → ข้อความใหม่ `reply_to_id === null` |
| `ten minutes of trouble: sent once. over an hour: asked about, never sent` (A14) | เลย 61 นาที: `sent: false` → `failed`, `send` ไม่ถูกเรียก; `sent: true` → แถวหาย ไม่มีแจ้งเตือน; `sendState` throw → ยัง `unsure` |
| `patch of a failed row puts it back in line` | `failed` + `sendAt` ใหม่ → `waiting` และมี Alarm; แก้แค่ `text` ยัง `failed` |
| `sendNow sends at once; when the room is out of reach the row keeps trying` | สำเร็จ → แถวหาย; throw → `unavailable`, `send_at` ใกล้ตอนนี้, `state: 'unsure'` |
| `a hub that wakes with rows and no alarm sets it` | `deleteAlarm` แล้วสร้าง instance ใหม่ → `getAlarm()` ไม่เป็น `null` |
| `the reaction outbox's alarm is its own` (A17) | ห้องที่มี `reaction_outbox` ค้างและมีข้อความตั้งเวลา ทั้งสองทำงานครบ |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.worker.ts test/worker/schedule.test.ts`
- [ ] **Step 3: เขียน `ChatRoom.sendState`** สอง `SELECT` ไม่เขียนอะไร `sent` นับเฉพาะข้อความที่ `sender_id` เป็นคนถาม รวมข้อความที่ยกเลิกส่งแล้ว
- [ ] **Step 4: เขียน `Schedule`** ทุกคำสั่งที่เปลี่ยนแถวเดิมผ่านตัวช่วยเดียว แล้วเปลี่ยนตารางทันทีโดยไม่มี `await` คั่น

```ts
/** แถวที่รู้แน่แล้วว่ายังไม่ถูกส่ง; undefined = ไม่มีแล้ว (ส่งไปแล้วหรือถูกยกเลิก) */
private async known(id: string): Promise<Row | undefined | 'unavailable'> {
  for (;;) {
    const row = this.row(id);
    if (!row || row.state === 'waiting' || row.state === 'failed') return row;
    const running = this.running.get(id);            // Map<id, Promise<void>> ของ attempt ที่ยังไม่จบ
    if (running) { await running; continue; }
    let sent: boolean;
    try { sent = (await this.roomOf(row.room_id).sendState(this.on.userId()!, id)).sent; }
    catch { return 'unavailable'; }
    if (this.running.has(id)) continue;              // alarm เริ่มลองใหม่ระหว่างที่ถาม
    if (sent) { await this.drop(row); return undefined; }
    return this.row(id);
  }
}
```

  - `attempt(row)`: ตั้ง `sending` → `send` → ok ลบแถว · `not_allowed` เรียก `healRoom` แล้วลองอีกครั้ง ยังไม่ได้เป็น `failed` · `not_found` ส่งใหม่โดยไม่มี `replyToId` · `invalid` หรือ throw เป็น `unsure`
  - ช่วงลองใหม่: `next_at = now + clamp((now - send_at) / 2, 5 วินาที, 5 นาที)` ไม่ต้องเก็บจำนวนครั้ง
  - `sendNow(row)`: ตั้ง `send_at` และ `next_at` เป็นตอนนี้แล้ว `attempt` ทันที ห้องปิดตอบ `not_allowed` โดยไม่เรียก `on.failed` เพราะคนกดเห็นผลอยู่แล้ว
  - `run()`: แถวที่ `next_at <= now` เรียง `send_at, created_at, id` ทำทีละแถว ครั้งละไม่เกิน 20 แถวแล้ว `rearm()` เลย `SCHEDULE_LATE_MS` ถาม `sendState` อย่างเดียว ห้ามเรียก `send`
  - `put` เมื่อไม่มีแถวเดิม: ถาม `sendState` ครั้งเดียวได้ทั้ง `sent` และ `canSend` ถ้า `canSend` เป็น false เรียก `healRoom` แล้วถามอีกครั้งก่อนตอบ `not_allowed`
  - Error ที่ลง `console` มีแค่ชื่อเหตุการณ์ ห้ามมีข้อความหรือ id ห้อง
- [ ] **Step 5: ต่อเข้า `UserHub`** สร้าง `Schedule` ใน constructor, `alarm()` เรียก `run()`, `changed` ส่ง `scheduled.changed`, `failed` ยังไม่ทำอะไรใน task นี้ และตั้ง Alarm คืนเมื่อมีแถวแต่ `getAlarm()` เป็น `null`
- [ ] **Step 6: รันให้ผ่าน** คำสั่งเดิม แล้ว `npm run test:worker` และ `npm run typecheck`
- [ ] **Step 7: Commit** `feat: scheduled messages wait in the sender's hub`

---

### Task 4: HTTP และการแจ้งว่าส่งไม่ได้ (Server)

**Files:**
- Create: `src/worker/http/scheduled.ts`, `test/worker/scheduled-api.test.ts`
- Modify: `src/worker/index.ts`, `src/shared/activity.ts`, `src/worker/push/payload.ts`, `src/worker/do/userhub.ts`

**Interfaces:**
- Consumes: RPC ของ Hub จาก Task 3
- Produces: เส้นทางตามตารางในข้อ 10 ทุกคำตอบ 200 คือ `{ items: ScheduledMessage[] }` · `ActivityKind` เพิ่ม `'schedule.failed'` แถวมี `actorUserId = peerId`, `refId = id ของข้อความ`, `data = { roomId }`

| เหตุผล | Status และ body |
|---|---|
| `invalid` | 400 `{ error: 'invalid' }` |
| `not_allowed` | 403 |
| `not_found` และไม่ใช่สมาชิกห้อง | 404 `{ error: 'not_found' }` |
| `full`, `sent` | 409 |
| `unavailable` และ Hub ที่ throw | 503 `{ error: 'unavailable' }` |

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน**

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `schedule, list, edit, move, send now and cancel` (A7) | ทุกคำตอบเป็นรายการล่าสุด มี `cache-control: no-store`; socket ทั้งสองของคนส่งได้ `scheduled.changed` ทุกครั้งที่เปลี่ยน |
| `the friend and a stranger see none of it` (A12) | เพื่อน `GET` ได้ `[]`, แก้/ยกเลิก id นั้นได้ 404; คนนอกได้ 404; socket ของเพื่อนไม่ได้เฟรมใดเลยก่อนถึงเวลา |
| `every refusal has its status` | ตามตารางข้างบน รวม body ไม่ใช่ JSON, `sendAt: '9'`, `text: 5` → 400 |
| `a hub that never had a socket can hold a scheduled message` | `signup` แล้ว `PUT` ทันที → 200 และ alarm ส่งได้ |
| `a failure is told once per schedule, by push and in the log` (A13) | ห้องปิด → activity 1 แถว + push 1 ครั้ง; alarm ซ้ำไม่เพิ่ม; `PATCH sendAt` แล้วพลาดอีก → แถวที่ 2 |
| `blocked and unfriended read the same` (A13) | payload ของสองกรณีเท่ากันทุกช่องยกเว้น id |
| `the push names no words of the message; a deleted friend has no name` | `title === 'ส่งข้อความที่ตั้งเวลาไว้ถึง Mint ไม่ได้'`, `body === 'แตะเพื่อดูในรายการรอส่ง'`, `navigate === '/r/<roomId>/scheduled'`, `tag === 'scheduled:<id>'`; บัญชีที่ลบ `title === 'ส่งข้อความที่ตั้งเวลาไว้ไม่ได้'` |
| `sending now into a closed room answers 403 and logs nothing` | activity 0 แถว |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.worker.ts test/worker/scheduled-api.test.ts`
- [ ] **Step 3: ทำ** `scheduledRoutes` ผูกใน `index.ts` ต่อจาก `roomRoutes` สมาชิกและ `peerId` มาจาก `SELECT user_id FROM room_members WHERE room_id = ?` ครั้งเดียว `failed` เรียก `activityAdd` เพิ่มชนิดใน `PUSH_KINDS` และกรณีใน `activityPush`
- [ ] **Step 4: รันให้ผ่าน** `npm run test:worker` และ `npm run typecheck`
- [ ] **Step 5: Commit** `feat: scheduled messages API, and a notice when one can not be sent`

---

### Task 5: บัญชีที่ปิดและการกู้คืน

**Files:**
- Modify: `src/worker/do/schedule.ts`, `src/worker/do/userhub.ts`, `src/worker/http/restore.ts`, `docs/runbooks/restore.md`
- Test: `test/worker/schedule.test.ts`, `test/worker/restore.test.ts`, `test/worker/admin.test.ts`

**Interfaces:**
- Produces:

```ts
// schedule.ts
export const restoringKey = (userId: string) => `restoring:hub:${userId}`; // app_state
clear(): Promise<void>;          // ลบทุกแถวและ Alarm
settleRestore(): Promise<void>;  // กติกาหลังกู้คืน ข้อ 2 ไม่ throw
```

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน**

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `a disabled or deleted account sends nothing, even when kickAll never reached the hub` (A15) | ปิด/ลบใน D1 โดยไม่เรียก `kickAll` → alarm → ห้องไม่มีข้อความ ตารางว่าง ไม่มี Alarm |
| `kickAll clears the rows, and a revoked hub takes no more` | ตารางว่าง; `schedulePut` → `not_allowed` |
| `D1 out of reach: nothing is sent, and it is tried again` | แถวเท่าเดิม `getAlarm()` อยู่ภายใน 1 นาที |
| `while a hub is being restored nothing goes out, however late afterRestore is` (A16) | มีเครื่องหมาย → alarm ไม่เรียก `send` และตั้งใหม่อีก 1 นาที |
| `afterRestore drops what was sent and holds the rest for the sender` (A16) | แถวที่ห้องมีแล้วหาย; ที่เหลือ `failed`; ห้องไม่ตอบ → `failed`; ไม่มี activity; ไม่มี Alarm |
| `the restore route marks a hub before arming and unmarks it when done` | มีแถวใน `app_state` ตอนที่ `armRestore` ถูกเรียก; หายหลัง `apply` 200, หลัง `finish` 200, และเมื่อ `arm_failed` หรือ `restarted`; ยังอยู่หลัง 502 |
| `the mark can not be written: nothing is armed` | 500 `before_failed`, `armRestore` ไม่ถูกเรียก |
| `a room's restore writes no mark` | `app_state` ไม่เปลี่ยน |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.worker.ts test/worker/schedule.test.ts test/worker/restore.test.ts test/worker/admin.test.ts`
- [ ] **Step 3: ทำ** ต้น `run()` ถาม D1 หนึ่ง Query ได้ `known`, `disabled`, `restoring` พลาดให้ `rearm(now + 30_000)` กำลังกู้คืนให้ `rearm(now + 60_000)` · `afterRestore` เรียก `settleRestore()` ก่อนตรวจ push subscription · `finishRestore` ลบเครื่องหมายเมื่อสำเร็จและ `cls` เป็น hub
- [ ] **Step 4: เพิ่มใน runbook** หัวข้อ “กู้ hub”: ข้อความที่รอส่งจะหยุดรอให้เจ้าของยืนยันใหม่ และถ้า `apply` ไม่ได้ 200 ต้องสั่ง `finish` ให้สำเร็จ ไม่อย่างนั้นข้อความที่ตั้งเวลาของคนนั้นจะไม่ถูกส่งอีกเลย พร้อมคำสั่งตรวจ `SELECT key FROM app_state WHERE key LIKE 'restoring:hub:%'`
- [ ] **Step 5: รันให้ผ่าน** `npm run test:worker` และ `npm run typecheck`
- [ ] **Step 6: Commit** `feat: closed accounts and restored hubs send no scheduled messages`

---

### Task 6: เวลา คำสั่ง และรายการ (Client)

**Files:**
- Create: `src/client/lib/schedule.ts`, `src/client/useScheduled.ts`, `test/client/schedule.test.ts`, `test/client/useScheduled.test.tsx`
- Modify: `src/client/api.ts`, `src/client/rooms.tsx`, `test/client/roomHarness.tsx` (เพิ่ม mock ของ API ใหม่ คืน `{ items: [] }`)

**Interfaces:**
- Produces:

```ts
// lib/schedule.ts (ฟังก์ชันล้วน now = serverNow() จากผู้เรียก)
export interface QuickTime { key: 'hour' | 'tonight' | 'morning'; label: string; at: number }
export function quickTimes(now: number): QuickTime[];
export function timeLabel(at: number, now: number): string;        // 'วันนี้ 20:00' | 'พ. 30 ธ.ค. 08:00' | ต่างปีเติมปี พ.ศ.
export function timeAllowed(at: number, now: number): boolean;     // SCHEDULE_MIN_MS … SCHEDULE_MAX_MS
export function toInput(at: number): string;                       // ค่าของ datetime-local ตามเขตเวลาเครื่อง
export function fromInput(value: string): number | null;
export function barText(items: readonly ScheduledMessage[], now: number): { text: string; failed: boolean };
export function rowState(m: ScheduledMessage, now: number): 'waiting' | 'trying' | 'checking' | 'failed';

// api.ts
scheduled(roomId): Promise<{ items: ScheduledMessage[] }>;  schedule(roomId, id, { text, sendAt, replyToId? });
reschedule(roomId, id, { text?, sendAt? });  cancelScheduled(roomId, id);  sendScheduled(roomId, id);  // หมดเวลา 10 วินาที

// rooms.tsx
export type ScheduleOutcome = 'done' | 'failed' | 'full' | 'sent' | 'gone' | 'unavailable' | 'unknown';
useRoomsData().scheduled(roomId: string): readonly ScheduledMessage[];  // ไม่มี id ที่อยู่ในห้องแล้ว
useRoomActions(): {
  loadScheduled(roomId): Promise<void>;
  schedule(roomId, text, sendAt, replyToId?): Promise<ScheduleOutcome>;
  reschedule(roomId, id, change): Promise<ScheduleOutcome>;
  cancelScheduled(roomId, id): Promise<ScheduleOutcome>;
  sendScheduled(roomId, id): Promise<ScheduleOutcome>;
  dropHeldId(roomId): void;   // ช่องพิมพ์ถูกลบจนว่าง
}
```

- [ ] **Step 1: เขียนเทสต์ของฟังก์ชันล้วน** ตรึงเขตเวลาด้วย `new Date(y, m, d, h)` เหมือน `format.test.ts`

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `three quick times in the afternoon` | 29 ธ.ค. 11:40 → `อีก 1 ชั่วโมง` 12:40, `คืนนี้` 20:00, `พรุ่งนี้เช้า` 30 ธ.ค. 08:00 |
| `tonight goes five minutes before eight` | 19:55:00 ยังมี, 19:55:01 ไม่มี |
| `after midnight the morning is today's` | 00:00 และ 05:59 → `เช้านี้` วันเดียวกัน 08:00; 06:00 → `พรุ่งนี้เช้า` |
| `labels` | วันนี้, วันอื่นปีเดียวกัน, ปีหน้า |
| `allowed: one minute to one year` | ขอบสองด้าน ±1 ms |
| `input round trip, and junk` | `fromInput(toInput(at)) === at` (ตัดวินาที); `''`, `'x'` → `null` |
| `bar text` | 2 ข้อความ → `รอส่ง 2 ข้อความ · ถัดไปวันนี้ 20:00`; มี failed 1 → `ส่งไม่ได้ 1 ข้อความ`, `failed: true` |
| `row state` | `unsure` เลย 10 นาที → `trying`; เลย 61 นาที → `checking` |

- [ ] **Step 2: เขียนเทสต์ของ Hook** ผ่าน `roomHarness`

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `loads on opening the room, on reconnecting and on scheduled.changed` | จำนวนครั้งที่เรียก `api.scheduled` เท่ากับ 1, 2, 3; `scheduled.changed` ของห้องที่ยังไม่เคยเปิดไม่เรียก |
| `a message that is in the room is not listed as waiting` | event ที่มี id เดียวกัน → รายการว่างทันที |
| `no answer: the list decides` (A6) | `schedule` throw แล้ว `scheduled` มี id, text และ `sendAt` นั้น → `done`; ไม่มี → `failed`; throw ด้วย → `unknown` |
| `trying again uses the same id, a sure answer lets go of it` (A6) | สองครั้งหลัง `unknown` id เท่ากัน; หลัง `done` หรือ 4xx id ใหม่ |
| `a normal send after an unknown answer uses that id, and takes the schedule back` (A6) | เฟรม `send.id` คือ id เดิม; `cancelScheduled` ถูกเรียกหนึ่งครั้ง; `sendFiles` ก็ใช้ id นั้นกับข้อความแรก |
| `emptying the field lets go of the id` | หลัง `dropHeldId` id ใหม่ |
| `404 is told apart by asking for the text` | `sentTexts` คืนข้อความ → `sent`; คืน `[]` → `gone`; 503 → `unavailable` |
| `a device clock ten minutes off` | `noteServerTime` เลื่อน 10 นาที → `quickTimes(serverNow())[0].at` คือเวลา Server + 1 ชั่วโมง |
| `signed out while waiting: nothing is written or told` | ไม่มี toast |

- [ ] **Step 3: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.client.ts test/client/schedule.test.ts test/client/useScheduled.test.tsx`
- [ ] **Step 4: ทำ** `useScheduled` ตามแบบ `usePins` (คำขอโหลดซ้อนรวมเป็นครั้งเดียว, `alive`) Hook ไม่ขึ้น Toast เอง คืนผลให้หน้าจอ `send` และ `sendFiles` ใช้ id ที่ถือไว้ก่อน `uuidv7()`
- [ ] **Step 5: รันให้ผ่าน** `npm run test:client` และ `npm run typecheck`
- [ ] **Step 6: Commit** `feat: scheduled messages on the client`

---

### Task 7: ตัวเลือกที่ปุ่มส่ง และ Sheet ตั้งเวลา

**Files:**
- Create: `src/client/ui/AnchorMenu.tsx`, `src/client/components/room/SendOptions.tsx`, `src/client/components/room/ScheduleSheet.tsx`, `test/client/sendOptions.test.tsx`, `test/client/scheduleSheet.test.tsx`
- Modify: `src/client/components/Composer.tsx`, `src/client/screens/Room.tsx`

**Interfaces:**
- Consumes: `send(…, { silent })`, `schedule`, `quickTimes`, `timeLabel`, `timeAllowed`
- Produces:

```tsx
// ui/AnchorMenu.tsx: เมนูกระจกแบบเดียวกับ MessageMenu (ไม่แก้ MessageMenu) เปิดจากโค้ดที่ anchor
export interface AnchorItem { key: string; label: string; icon: LucideIcon; sub?: string; danger?: boolean; disabled?: boolean; onSelect(): void }
export function AnchorMenu(p: { anchor: HTMLElement; open: boolean; label: string; side: 'top' | 'bottom'; items: AnchorItem[]; container?: HTMLElement; finalFocus?(): HTMLElement | null; onClose(): void; onClosed(): void }): ReactNode;

// room/SendOptions.tsx: ครอบปุ่มส่งเดิมของ Composer
export function SendOptions(p: { enabled: boolean; hasFiles: boolean; onSilent(): void; onSchedule(): void; children: ReactNode }): ReactNode;

// room/ScheduleSheet.tsx (default export, lazy)
export default function ScheduleSheet(p: { initial?: number; busy: boolean; onPick(at: number): void; onClose(): void; onClosed(): void }): ReactNode;

// Composer เปลี่ยน/เพิ่ม prop
onSend(text: string, opts?: { silent: true }): boolean;
onSendFiles(files: PreparedFile[], text: string, opts?: { silent: true }): { refused: Refused[] };
onSchedule(text: string, clear: () => void): void;   // clear ล้างร่างของห้องที่กดเท่านั้น
onEmptied(): void;
```

- [ ] **Step 1: เขียนเทสต์ของเมนู** ใช้ตัวช่วย `finger` และ `rightClick` แบบ `pinnedBarMenu.test.tsx`

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `a tap and Enter send as before` | เฟรมเดียว ไม่มี `silent` ไม่มีเมนู |
| `a held finger opens the menu; lifting it sends nothing and keeps the menu` | ครบ `LONG_PRESS_MS` → รายการ `['ส่งแบบเงียบ', 'ตั้งเวลาส่ง…']`; `pointerup` + `click` → 0 เฟรม เมนูยังเปิด |
| `a finger that slides off is neither a hold nor a send` | 0 เฟรม ไม่มีเมนู |
| `a right click opens it; the hidden button does for a keyboard and a screen reader` | ปุ่ม `ตัวเลือกการส่ง` มี `aria-haspopup="menu"`, `aria-expanded` เปลี่ยนตาม |
| `no menu when nothing can be sent, nor while editing` | ช่องว่าง, Offline, เกิน 4,000 ตัว, แก้ไข → ไม่มีเมนูและไม่มีปุ่มซ่อน |
| `silent: text, files and reply` | `silent: true` ช่องพิมพ์ว่าง แถบตอบกลับหาย |
| `with files the schedule row is off and says why` | `aria-disabled` และข้อความ `ตั้งเวลาได้เฉพาะข้อความ` |
| `the field keeps the focus` | `document.activeElement` คือช่องพิมพ์หลังปิดเมนู |

- [ ] **Step 2: เขียนเทสต์ของ Sheet**

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `a quick time schedules at once with its reply, then empties the field` | `api.schedule` ได้ `sendAt` ตรงแถว และ `replyToId`; ช่องว่าง, Sheet ปิด, แถบตอบกลับหาย |
| `the rows follow the clock while the sheet is open` | เลื่อนเวลา 10 นาที แถวแรกเปลี่ยน และค่าที่ส่งตรงกับที่เห็น; เลย 19:55 แถว `คืนนี้` หาย |
| `own time: too early or too far says so and sends nothing` | ข้อความ `เลือกเวลาที่ยังไม่ถึง และไม่เกิน 1 ปี` ผูกด้วย `aria-describedby` |
| `refused: everything stays` (A6) | 400/403 → toast `ตั้งเวลาไม่ได้ ลองอีกครั้ง`; 409 `full` → `ห้องนี้มีข้อความรอส่งครบ 20 แล้ว`; ข้อความและ Sheet ยังอยู่ |
| `unknown: says so` | toast `ยังไม่รู้ว่าตั้งเวลาสำเร็จไหม ลองอีกครั้งได้` |
| `sent already: says so and keeps the words` | 409 `sent` → toast `ข้อความนี้ส่งไปแล้ว` ช่องพิมพ์ไม่ว่าง |
| `busy: a second press does nothing` | `api.schedule` ถูกเรียกครั้งเดียว |

- [ ] **Step 3: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.client.ts test/client/sendOptions.test.tsx test/client/scheduleSheet.test.tsx`
- [ ] **Step 4: ทำ `AnchorMenu` และ `SendOptions`** ใช้ `createLongPress` กับ `swallowReleaseClick` เมนูเปิดขึ้นบน (`side="top"`) Android ยิงทั้ง `contextmenu` และกดค้าง ต้องเปิดครั้งเดียว
- [ ] **Step 5: ทำ `ScheduleSheet`** ใน `BottomSheet` แถวใช้ `ListGroup` และ `ListRow` เดิม นาฬิกาเดินทุก 1 วินาทีด้วยเวลา Server ช่อง `datetime-local` ใช้หน้าตาเดียวกับ `TextField` ตัวอักษรไม่ต่ำกว่า 16 px
- [ ] **Step 6: รันให้ผ่าน** `npm run test:client`, `npm run typecheck`, `npm run build`
- [ ] **Step 7: Commit** `feat: send silently or later from the send button`

---

### Task 8: แถบรอส่ง รายการ และการแก้

**Files:**
- Create: `src/client/components/room/ScheduledBar.tsx`, `ScheduledSheet.tsx`, `useScheduledBar.tsx`, `test/client/scheduledBar.test.tsx`
- Modify: `src/client/screens/Room.tsx`, `src/client/components/Composer.tsx`, `src/client/components/room/useComposerTarget.ts`, `src/client/components/room/ComposerBar.tsx`

**Interfaces:**
- Consumes: `useRoomsData().scheduled`, คำสั่งของ Task 6, `AnchorMenu`, `ScheduleSheet`
- Produces:

```tsx
export function useScheduledBar(o: { roomId: string; roomOpen: boolean; online: boolean; onEdit(m: ScheduledMessage): void; focusTitle(): void }):
  { bar: ReactNode; sheet: ReactNode; openList(): void; pickTime(text: string, replyToId: string | undefined, done: () => void): void };
// useComposerTarget
editing: { id: string; text: string; sendAt?: number } | null;
editScheduled(m: ScheduledMessage): void;
becameSent(): void;   // ตัด sendAt ออก id และ text เดิม คำที่พิมพ์ไว้จึงไม่ถูกรีเซ็ต
```

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน**

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `no bar without waiting messages; one line with them` | ข้อความตาม `barText`; ทั้งแถบเป็นปุ่มเดียว |
| `the bar turns to danger when one can not be sent` | `ส่งไม่ได้ 1 ข้อความ`, คลาส `text-danger` |
| `the list: failed first, then by time; three lines at most; a reply has its icon` | ลำดับแถว และคลาส `line-clamp-3` |
| `send now, change the time, cancel` (A7) | ยกเลิกถามก่อนด้วย `useConfirm`, กดยืนยันแล้วเรียก API หนึ่งครั้ง; เปลี่ยนเวลาเปิด `ScheduleSheet` ที่ `initial` เท่าเวลาเดิม |
| `cancel that can not be known: says so and keeps the row` | `unavailable`/`unknown` → toast `ยังยกเลิกไม่ได้ ลองอีกครั้ง`; `sent` → `ข้อความนี้ส่งไปแล้ว` |
| `trying and checking say so` | `กำลังลองส่ง · ตั้งไว้วันนี้ 09:00`, `กำลังตรวจสอบ · ตั้งไว้วันนี้ 09:00` |
| `the last row gone closes the list` | Sheet ปิด Focus ไปช่องพิมพ์หรือชื่อห้อง ไม่ค้างที่ `body` |
| `offline: only copy. closed room: only copy and cancel, the bar over the closed notice` | รายการเมนูตรงตามนี้ |
| `a short screen hides the bar while the field has the focus` | `useShortScreen` จริง + focus → ไม่มีแถบ; blur → กลับมา |
| `editing: the draft comes back after saving or cancelling` | แถบบน `แก้ข้อความที่รอส่ง · วันนี้ 20:00`, `reschedule` ได้ `{ text }`, ร่างเดิมกลับมา |
| `it is sent while being edited` (A10) | event ของ id นั้นมา → toast `ข้อความนี้ส่งไปแล้ว`, คำที่พิมพ์ยังอยู่, แถบบนเป็น `กำลังแก้ไขข้อความ`, บันทึกแล้วเป็นเฟรม `edit` |
| `it is cancelled elsewhere while being edited` | โหมดแก้จบ toast `ข้อความนี้ถูกยกเลิกไปแล้ว` ร่างเดิมกลับมา |
| `switching rooms while waiting for an answer` | คำตอบของห้อง r1 มาตอนอยู่ r2 → ร่างของ r2 ไม่หาย ไม่มี Sheet หรือ toast; กลับ r1 ร่างที่ตั้งเวลาแล้วว่าง |
| `the list of messages does not move when the bar comes or goes` | ใช้ `resizeHeader`/`list` ของ harness วัด `scrollTop` ของแถวที่อ่านอยู่ |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.client.ts test/client/scheduledBar.test.tsx`
- [ ] **Step 3: ทำแถบและรายการ** แถบอยู่ในกลุ่ม `bottomBar` ที่ `Room` วัดความสูงอยู่แล้ว เมนูใน Sheet ส่ง `container` เป็นกล่องใน Sheet เพื่อไม่ให้ติด `inert` ปุ่มย้อนกลับปิด Sheet ก่อนออกจากห้อง (`nav.interceptBack` แบบ `PinnedSheet`)
- [ ] **Step 4: ทำโหมดแก้** บันทึกแล้วรอผลก่อนจบโหมด ข้อความเหมือนเดิมไม่ต้องเรียก API
- [ ] **Step 5: รันให้ผ่าน** `npm run test:client`, `npm run typecheck`, `npm run build`
- [ ] **Step 6: Commit** `feat: the waiting messages over the composer`

---

### Task 9: แจ้งว่าส่งไม่ได้ (Client)

**Files:**
- Modify: `src/client/lib/activity.ts`, `src/client/screens/Activity.tsx`, `src/client/nav/routes.ts`, `src/client/screens/Room.tsx`
- Test: `test/client/activity.test.ts`, `test/client/nav.test.ts`, `test/client/scheduledBar.test.tsx`

**Interfaces:**
- Produces: `RowOpen` เพิ่ม `{ to: 'scheduled'; roomId: string }` · `Route` ของห้องเพิ่ม `scheduled?: true` · `parsePath('/r/<id>/scheduled')` ได้ route นั้น · `toPath` ของห้องยังเป็น `/r/<id>` จึงโหลดหน้าใหม่แล้วไม่เปิดซ้ำ

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน**

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `the row names the friend and opens the list` | `lead: 'ส่งข้อความที่ตั้งเวลาไว้ถึง '`, `bold: 'Mint'`, `tail: ' ไม่ได้'`, `open: { to: 'scheduled', roomId }`, `detail` ลงท้าย `แตะเพื่อดูในรายการรอส่ง` |
| `a deleted friend: no name` | ประโยครวมเท่ากับ `ส่งข้อความที่ตั้งเวลาไว้ไม่ได้` |
| `the path opens the room with its list` | `parsePath` และ `toPath` ตามข้างบน; id ที่ encode แล้วกลับมาเหมือนเดิม |
| `opening from the row or a push shows the list once` | Sheet เปิดหลังรายการโหลด; ปิดแล้วเปลี่ยนรายการไม่เปิดซ้ำ; รายการว่างแล้วไม่เปิด |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.client.ts test/client/activity.test.ts test/client/nav.test.ts test/client/scheduledBar.test.tsx`
- [ ] **Step 3: ทำ** เพิ่มชนิดใน `SHOWN` และ `rowModel`
- [ ] **Step 4: รันให้ผ่าน** `npm test` และ `npm run typecheck`
- [ ] **Step 5: Commit** `feat: a scheduled message that could not be sent opens the waiting list`

---

### Task 10: ตรวจในเครื่องตาม Acceptance

**Files:**
- Modify: `docs/superpowers/specs/2026-12-29-send-options-design.md` (หัวข้อ “ผลทดสอบ Local”), `README.md` (หัวข้อ Push และ Files เท่าที่พฤติกรรมเปลี่ยน)

- [ ] **Step 1: รันทั้งชุด** `npm test`, `npm run typecheck`, `npm run build` ต้องผ่าน จดจำนวนเคสและขนาด JS ตอนเปิดแอป
- [ ] **Step 2: ลองจริงในเบราว์เซอร์** `npm run dev` สองบัญชีจำลอง ไล่ A1–A14 และ A17 จดผลทีละข้อ A15 และ A16 อ้างเทสต์ของ Task 5 เพราะ Local ไม่มี PITR ตั้งเวลาล่วงหน้า 1–2 นาทีและปิดทุกแท็บของคนส่งหนึ่งรอบ
- [ ] **Step 3: ตรวจจอ** 390, 800 และ 1440 px สว่างและมืด, จอเตี้ย, ตัวอักษรใหญ่สองเท่า, คีย์บอร์ดล้วน และเมนูในรายการรอส่งกดได้ขณะ Sheet เปิด
- [ ] **Step 4: ตรวจบน iOS Simulator** กดค้างปุ่มส่งตอนคีย์บอร์ดเปิด และตัวเลือกวันเวลาของ iOS
- [ ] **Step 5: จดผลลง Spec** แยกสิ่งที่ยังต้องให้ Jean ลองบน iPhone จริง: Push ตอนปิดแอป, VoiceOver, ความรู้สึกตอนกดค้าง
- [ ] **Step 6: Commit** `docs: local results for silent and scheduled sending`

หลัง Task 10 ตรวจทั้ง branch หนึ่งรอบ แล้วรอ Jean สั่งเรื่อง PR, Dev และ Prod
