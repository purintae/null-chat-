# Null[Chat] ค้นหาข้อความ Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**สถานะ:** Jean อนุมัติ 23 ธ.ค. 2569 ลงมือแบบ Subagent ทีละ task

**Goal:** ค้นข้อความในห้อง 1:1 จากหัวห้อง เห็นผลเป็นรายการ แล้วไปที่ข้อความนั้นได้ทุกระยะ

**Architecture:**
- ห้อง (`ChatRoom` DO) ไล่อ่านตาราง `messages` ด้วย `instr` ไม่มีดัชนีหรือตารางใหม่ คำสั่งใหม่สองเส้นทาง และพารามิเตอร์ใหม่สองตัวของ `GET messages`
- Client เก็บช่วงเก่าที่ไปถึง (`RoomState.range`) และต้นทางของ Quote (`RoomState.quotes`) แยกจาก `messages` ทั้งคู่เก็บสำเนาดิบ แล้วซ้อนการแก้ไข ยกเลิกส่ง และรีแอคชันจาก `pendingOps` ตอนอ่าน เพราะ `pendingOps` เก็บเหตุการณ์ของข้อความที่ไม่ได้อยู่ใน `messages` ไว้อยู่แล้ว จึงไม่ต้องแก้ `applyEvents`
- หน้าจอค้นหาอยู่ใน chunk ของหน้าห้อง ไม่อยู่ใน JS ตอนเปิดแอป

**Tech Stack:** React 19, TypeScript, Hono, Cloudflare Durable Objects (SQLite), Tailwind CSS v4, lucide-react, Vitest

**Spec:** [2026-12-23-message-search-design.md](../specs/2026-12-23-message-search-design.md) (Jean อนุมัติ 23 ธ.ค. 2569) คนทำต้องอ่านทั้งฉบับ เลขข้อและ S01–S31 ในแผนนี้หมายถึงใน spec

## Global Constraints

- `SEARCH_MIN = 2`, `SEARCH_MAX = 100`, `SEARCH_PAGE = 50`, `LOOKUP_MAX = 50` อยู่ใน `src/shared/limits.ts` ที่เดียว
- ไม่มี D1 migration, ไม่มีตารางหรือคอลัมน์ใหม่, ไม่มี Event ใหม่, ไม่เปลี่ยน `VERSION` ของ IndexedDB การค้นเขียน 0 แถว
- ช่วงเก่า ผลค้น และสำเนาของ Quote ห้ามลง IndexedDB และห้ามใส่ใน `RoomState.messages` ยกเว้นตอนช่วงเก่าต่อกับรายการล่าสุด
- คำค้นห้ามอยู่ใน URL, `console` หรือข้อความ Error ทุกชนิด
- `seq` เว้นช่วงเป็นปกติ ห้ามเช็กความต่อเนื่องด้วย `seq + 1`
- คำใน UI ใช้ตาม spec ตรงตัว ข้อ 3, 4, 6, 7, 8 และ Accessibility
- สีใช้ Token เดิม ห้าม hex ในคอมโพเนนต์ ระยะใช้ px แบบ arbitrary เพราะ root font คือ 17 px ห้ามแก้ไฟล์ใน `src/components/liquid-glass/`
- JS ตอนเปิดแอปไม่เกิน 236.00 kB gzip ล่าสุดวัดได้ 230.93 kB (`npm run build`)
- Repo เป็น Public ห้ามใส่ข้อมูลส่วนตัว เทสต์ใช้ชื่อสมมติ
- ทุก task จบด้วย `npm run typecheck` ผ่าน และเทสต์เดิมผ่านโดยไม่แก้ assertion เดิม ยกเว้นที่ task ระบุ
- ห้าม Deploy, push หรือเปิด PR จนกว่า Jean สั่ง

## Review Focus

1. **เปิดห้องแล้วกดค้นหาทันที ก่อนห้องไล่ตามข้อความใหม่เสร็จ:** ปุ่มแว่นขยายยังไม่ขึ้นจนห้องพร้อมจริง ไม่ใช่กดได้แล้วแชทกระโดดซ้อน (เทสต์ใน Task 8)
2. **ผลอยู่ก่อนข้อความเก่าสุดที่โหลดไว้นิดเดียว:** หน้าที่ได้ซ้อนกับรายการล่าสุด ต้องต่อกันทันที ไม่ขึ้นปุ่ม “ไปข้อความล่าสุด” และเลื่อนลงต่อได้ (เทสต์ใน Task 3 และ 5)
3. **วางข้อความยาวหรือหลายบรรทัดลงช่องค้น:** ตัดที่ 100 ตัวอักษรแล้วค้นตามปกติ ไม่ขึ้น “ค้นหาไม่สำเร็จ” (เทสต์ใน Task 8)
4. **ข้อความยาว 4,000 ตัวอักษรที่มีคำค้นหลายร้อยจุด หรือมีอีโมจิรวมร่างติดกับคำ:** แถวยังไม่เกิน 2 บรรทัด อีโมจิไม่แตก และพิมพ์ต่อไม่ค้าง (เทสต์ใน Task 7)
5. **สลับห้องบน Desktop หรือออกจากห้องระหว่างกำลังค้นหรือกำลังไปที่ผล:** ห้องใหม่ไม่มีแถบค้นหา ผล หรือ Toast ของห้องเดิม (เทสต์ใน Task 9)

## โครงไฟล์

| ไฟล์ | หน้าที่ | Task |
|---|---|---|
| `src/shared/search.ts` (ใหม่) | แยกคำ เทียบตัวพิมพ์ ใช้ร่วมสองฝั่ง | 1 |
| `src/worker/do/search.ts` (ใหม่) | สร้าง SQL ของการค้น | 1 |
| `src/worker/do/chatroom.ts`, `src/worker/http/rooms.ts` | ค้น, `from`, `aroundId`, `lookup` | 1–2 |
| `src/client/oldRange.ts` (ใหม่) | ฟังก์ชันล้วนของช่วงเก่าและสำเนา Quote | 3 |
| `src/client/store.ts`, `lib/deletedFiles.ts`, `lib/reactions.ts` | ฟิลด์ใหม่, ไฟล์ของบัญชีที่ลบ, รีแอคชันของเรา | 3 |
| `src/client/api.ts`, `src/client/rooms.tsx` | คำสั่งของห้อง | 4 |
| `components/room/useJump.ts` (ใหม่), `screens/Room.tsx`, `room/Timeline.tsx`, `room/RoomStates.tsx`, `components/Viewer.tsx`, `components/ForwardDialog.tsx`, `lib/pins.ts` | ช่วงเก่าบนจอ และการไปที่ข้อความ | 5 |
| `components/room/useQuotes.ts` (ใหม่), `screens/Room.tsx`, `room/Timeline.tsx` | Quote ที่ต้นทางไม่ได้โหลด | 6 |
| `src/client/lib/search.ts` (ใหม่), `src/client/ui/Marked.tsx` (ใหม่) | แถวผลและไฮไลต์ | 7 |
| `components/room/useRoomSearch.ts`, `room/SearchBar.tsx`, `room/SearchResults.tsx` (ใหม่), `ui/TopBar.tsx` | ค้นและรายการผล | 8 |
| `src/client/nav/NavProvider.tsx`, `screens/Room.tsx`, `components/MessageItem.tsx` | ปุ่มกลับหลายชั้น ไปที่ผล ไล่ผล ปิด | 9 |

---

### Task 1: ค้นในห้อง (Server)

**Files:**
- Create: `src/shared/search.ts`, `src/worker/do/search.ts`, `test/shared/searchCases.ts`, `test/worker/search.test.ts`
- Modify: `src/shared/limits.ts`, `src/shared/protocol.ts`, `src/worker/do/chatroom.ts`, `src/worker/http/rooms.ts`

**Interfaces:**
- Produces:

```ts
// shared/protocol.ts
export interface SearchResult { messages: Message[]; more: boolean }   // ใหม่ไปเก่า

// shared/search.ts
export function foldAscii(s: string): string;            // แปลงเฉพาะ A–Z ความยาวเท่าเดิม ตรงกับ lower() ของ SQLite
export function searchWords(q: string): string[] | null; // trim, ความยาว SEARCH_MIN–SEARCH_MAX, แยกด้วย \s+, fold, ตัดคำซ้ำ; null = ค้นไม่ได้
export interface Searchable { text: string | null; attachments: { kind: string; name: string | null }[]; linkPreview: { title: string | null } | null; filesGone?: true }
export function matches(m: Searchable, words: string[]): boolean; // ทุกคำอยู่ในข้อความ ชื่อไฟล์ kind 'file' หรือชื่อเรื่องลิงก์

// worker/do/search.ts
export function searchQuery(words: string[], o: { before?: number; gone: string[] }): { sql: string; params: (string | number)[] };

// ChatRoom RPC: present = สมาชิกใน room_members ของ D1; สมาชิกใน DO ที่ไม่อยู่ในนี้คือบัญชีที่ถูกลบ (gone)
search(userId: string, words: string[], o: { before?: number; present: string[] }): Promise<SearchResult>;
```

- [ ] **Step 1: เขียนชุดกรณีร่วม** `test/shared/searchCases.ts` ส่งออก `SEARCH_CASES: { name: string; message: Searchable; q: string; hit: boolean }[]` ใช้ทั้ง SQL ในเทสต์นี้และ `matches()` ใน Task 7 (ครอบ S01, S02, S03, S05)

| ข้อความ | q | hit |
|---|---|---|
| `พรุ่งนี้ไปประชุมที่ออฟฟิศสิบโมงนะ` | `ประชุม` / `ไป` / `ประชุมสาย` | true / true / false |
| `ล้างรถเสร็จแล้ว` | `รถ` | true |
| `Deploy ขึ้น Prod แล้ว` | `dEPLOY` / `prod deploy` / `prod พรุ่งนี้` | true / true / false |
| `ลด 100% a_b "x" *` | `100%` / `0_` / `a_b` / `"x"` / `*` + เว้นวรรค + `a` | true / false / true / true / true |
| text null, ไฟล์ `ใบเสนอราคา_Q4.pdf` kind `file` | `เสนอราคา` / `q4.PDF` | true / true |
| text null, รูป `IMG_01.jpg` kind `image`, `placeholder` มี `abcdabcd` | `img` / `abcdabcd` | false / false |
| `ดูนี่ https://example.com/plan` + title `รีวิวกล้อง Mirrorless`, description `ของดี`, siteName `Shop` | `example.com` / `กล้อง ดูนี่` / `ของดี` / `shop` | true / true / false / false |
| `CAFÉ` | `café` | false (เฉพาะ A–Z) |

- [ ] **Step 2: เขียนเทสต์ที่ยังไม่ผ่าน** `test/worker/search.test.ts` ใช้ fixture แบบ `pins.test.ts` และ `befriend`, `signup`, `upload` จาก helper เดิม

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `searchWords: trims, splits, folds, drops repeats, refuses short and long` | `' Prod  prod ไป '` → `['prod','ไป']`; `'ก'`, `'   '`, 101 ตัวอักษร → `null`; `'รถ'` → `['รถ']` |
| `every shared case matches the same way in SQL` | แทรกแต่ละกรณีลง `messages` ด้วย `runInDurableObject` แล้ว `room.search` เจอตรง `hit` |
| `newest first, 50 at a time, no repeats and no gaps` | 120 ข้อความมีคำ `ประชุม` คั่นด้วยข้อความอื่นและ `mark` ให้ `seq` เว้นช่วง ไล่ด้วย `before` ได้ 50, 50, 20 `more` = true, true, false ไม่มี id ซ้ำ |
| `unsent and system messages never come back; an edit is searched as it reads now` | `unsend` แล้วไม่เจอ, `edit` แล้วเจอคำใหม่ไม่เจอคำเก่า, แถว `type = 'system'` ไม่เจอ |
| `a deleted account's direct file names are skipped, its words and forwarded files are not` | `present` ไม่มีผู้ส่ง: ชื่อไฟล์ `flags = 0` ไม่เจอ, `flags = 1` (`FORWARDED`) เจอ, ข้อความเจอ |
| `a miss reads each message once and writes nothing` (S25) | รัน `searchQuery` ใน `runInDurableObject` ห้อง 300 ข้อความ ไฟล์แนบรวม 30 `rowsRead <= 330`, `rowsWritten === 0` |
| `HTTP: result shape, no-store, POST only` | 200 `{ messages, more }`, `cache-control: no-store`, `GET` เส้นทางเดียวกันได้ 404 |
| `HTTP: strangers 404, bad input 400, a room that fails 503` | คนนอกและห้องที่ไม่มีได้ body เดียวกัน; `q: 5`, `q: 'ก'`, `q` 101 ตัว, `before: -1`, `before: '3'`, ไม่ใช่ JSON → 400 `invalid`; แถวใน `room_members` ที่ห้องใน DO ไม่ถูก `init` → 503 `unavailable` |
| `a closed room is searched as before` | หลัง `unfriend`, `block` และลบบัญชีเพื่อน ยัง 200 |
| `the query is never logged` | spy `console.*` ระหว่างค้นสำเร็จและ 503 ไม่มีข้อความใดมีคำค้น |

- [ ] **Step 3: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.worker.ts test/worker/search.test.ts` ต้อง FAIL เพราะไม่มี `@/shared/search`
- [ ] **Step 4: เขียน `shared/search.ts`, ค่าคงที่ และ `SearchResult`** ตาม Interfaces
- [ ] **Step 5: เขียน `searchQuery`** รูปคำสั่งนี้วัดแล้วใน spec ห้ามเปลี่ยนเป็น `LIKE` หรือค้น JSON ทั้งก้อน เงื่อนไข `sender_id NOT IN` ใส่เมื่อ `gone` ไม่ว่าง

```sql
SELECT * FROM messages
 WHERE deleted_at IS NULL AND type <> 'system' AND seq < :before
   AND ( instr(lower(text), :w) > 0
      OR (link_preview IS NOT NULL AND instr(lower(link_preview ->> '$.title'), :w) > 0)
      OR (attachments <> '[]' AND (flags & 1 OR sender_id NOT IN (:gone…))
          AND EXISTS (SELECT 1 FROM json_each(attachments) a
                       WHERE a.value ->> '$.kind' = 'file' AND instr(lower(a.value ->> '$.name'), :w) > 0)) )
   -- ทำซ้ำวงเล็บต่อคำ ผูกคำละหนึ่งพารามิเตอร์แล้วอ้างซ้ำด้วย ?1, ?2
 ORDER BY seq DESC LIMIT 51
```

- [ ] **Step 6: เพิ่ม `ChatRoom.search` และเส้นทาง** `POST /rooms/:id/search` อ่าน `SELECT user_id FROM room_members WHERE room_id = ?` ครั้งเดียว ใช้ทั้งตรวจสิทธิ์และเป็น `present` ห้องโยน Error → 503 `{ error: 'unavailable' }`
- [ ] **Step 7: รันให้ผ่าน** คำสั่งเดิมต้อง PASS แล้ว `npm run test:worker` และ `npm run typecheck`
- [ ] **Step 8: Commit** `feat: search a room's messages`

---

### Task 2: โหลดรอบข้อความ ต่อลงล่าง และขอทีละ id (Server)

**Files:**
- Modify: `src/shared/limits.ts`, `src/worker/do/chatroom.ts`, `src/worker/http/rooms.ts`
- Test: `test/worker/rooms.test.ts`, `test/worker/sync.test.ts`

**Interfaces:**
- Produces:

```ts
history(userId: string, q: { before?: number; around?: number; from?: number; aroundId?: string; limit?: number }): Promise<Message[] | null>; // null = ไม่มี aroundId ในห้อง
lookup(userId: string, ids: string[]): Promise<Message[]>;   // เรียงตาม seq ข้าม id ที่ไม่มี รวมข้อความที่ถูกยกเลิกส่งแบบไม่มีเนื้อหา
// GET  /api/rooms/:id/messages?from=<seq>&limit=   ข้อความ seq >= from เก่าไปใหม่
// GET  /api/rooms/:id/messages?aroundId=<id>&limit=
// POST /api/rooms/:id/messages/lookup { ids }      1–LOOKUP_MAX ตัว ตัวละไม่เกิน 64 อักษร
```

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน**

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `from includes the message it names, across cursor gaps` | ห้องที่ `mark` คั่นทุกข้อความ `from = seq ของ m5, limit 3` → `[m5, m6, m7]` |
| `aroundId centres on the message; unknown is null, unsent is there without words` | `limit 4` → 2 ก่อนหน้า ตัวมันเอง และ 1 ถัดไป; id แปลก → `null`; ข้อความที่ `unsend` → อยู่ในหน้า `text: null` |
| `a forwarded pair is never cut at either end` | ส่งต่อพร้อมข้อความประกอบด้วย `room.forward` ให้คู่อยู่ตรงขอบหน้าของ `from` และ `aroundId` ได้ครบคู่ |
| `lookup returns what the room has, tombstones without words` | ขอ `[m2, unsent, 'nope']` → สองตัว ตัวหลัง `text: null` |
| `HTTP: which errors mean missing` | คนนอก 404; `aroundId` ที่ไม่มี 404 `not_found`; ห้องที่ไม่ถูก `init` ใช้ `from`, `aroundId`, `lookup` → 503 `unavailable`; `before` เดิมยัง 404 |
| `HTTP: bad queries are 400` | `from=abc`, `from=1&before=2`, `aroundId=a&around=3`, `aroundId` ยาว 65, `ids: []`, `ids` 51 ตัว, `ids: [1]` |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.worker.ts test/worker/rooms.test.ts test/worker/sync.test.ts`
- [ ] **Step 3: เพิ่ม `from` และ `aroundId` ใน `history`** `aroundId` แปลงเป็น `seq` ด้วยแถวใน `messages` แล้วใช้ทางเดิมของ `around` กติกาคู่ส่งต่อท้ายฟังก์ชันใช้ร่วมกัน และเพิ่ม `lookup`
- [ ] **Step 4: ผูกเส้นทาง** 503 ใช้เฉพาะ `from`, `aroundId` และ `lookup` ทุกคำตอบใหม่ `no-store`
- [ ] **Step 5: รันให้ผ่าน** คำสั่งใน Step 2, `npm run test:worker`, `npm run typecheck`
- [ ] **Step 6: Commit** `feat: load a room around, onward from, and by message id`

---

### Task 3: ช่วงเก่าและสำเนา Quote ใน State

**Files:**
- Create: `src/client/oldRange.ts`, `test/client/oldRange.test.ts`
- Modify: `src/client/store.ts` (ฟิลด์ใหม่, export `mergeServerCopy` และ `place`, `reconcileReactions`), `src/client/lib/deletedFiles.ts`, `src/client/lib/reactions.ts`
- Test: `test/client/deletedFiles.test.tsx`, `test/client/reactions.test.ts`, `test/client/local-db.test.ts`

**Interfaces:**
- Produces:

```ts
// store.ts — RoomState เพิ่ม
range?: OldRange;
quotes?: Record<string, LocalMessage | null>;   // null = Server บอกว่าไม่มีในห้อง

// oldRange.ts
export interface OldRange { target: string; messages: Map<string, LocalMessage>; order: string[]; hasOlder: boolean }
export interface ShownList { messages: ReadonlyMap<string, LocalMessage>; order: readonly string[]; old: boolean; hasOlder: boolean }
/** หน้าซ้อนกับ messages: รวมเข้า messages และไม่มี range เหลือ */
export function openRange(s: RoomState, target: string, page: Message[], hasOlder: boolean): RoomState;
export function growRange(s: RoomState, page: Message[], hasOlder?: boolean): RoomState;
export function closeRange(s: RoomState): RoomState;
/** สิ่งที่ห้องแสดง: range เมื่อมี ไม่เช่นนั้น messages; สำเนาใน range ผ่าน pendingOps แล้ว */
export function shownList(s: RoomState, liveHasMore: boolean): ShownList;
/** messages → range → quotes; null = ไม่มีในห้อง, undefined = ยังไม่รู้ */
export function findMessage(s: RoomState, id: string): LocalMessage | null | undefined;
/** สำเนาล่าสุดของข้อความที่ Server ส่งมา; null เมื่อถูกยกเลิกส่ง */
export function currentCopy(s: RoomState, m: Message): LocalMessage | null;
export function keepQuote(s: RoomState, id: string): RoomState;                       // จำข้อความจาก range ไว้ใน quotes
export function takeQuotes(s: RoomState, asked: string[], found: Message[]): RoomState;
export function missingQuotes(s: RoomState, shown: ShownList, also: string | null): string[];  // replyToId ที่ findMessage ได้ undefined ไม่ซ้ำ

// lib/deletedFiles.ts — เปิดฟังก์ชันเดิมให้ผลค้นใช้
export function withoutFiles(m: LocalMessage, userId: string, urls: string[]): LocalMessage;
```

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน** ใช้ `msg`, `range`, `held` แบบเดียวกับ `pinsStore.test.ts` รายการล่าสุดคือ seq 4,941–5,000

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `a far page is shown by itself; the live list, preview and snapshot do not change` | หลัง `openRange` กับ seq 101–150: `messages` เป็นตัวเดิม (`toBe`), `shownList.old` true ได้ 50 ตัว, `roomPreview` เท่าเดิม, `saveRoomSnapshot` ไม่มี seq < 4,941 |
| `a page that overlaps the live list joins it at once` | หน้า 4,911–4,960 → `range` undefined, `messages` 4,911–5,000 เรียงครบไม่ซ้ำ |
| `growing up and down keeps order; reaching the live list joins, with nothing missing` | โตด้วย 51–100 แล้วลงทีละ 50 จนทับ 4,941 → `range` undefined และ `order` = 51–5,000 |
| `join does not depend on seq being consecutive` | ข้อความ seq 10, 13, 17 หน้าซ้อนด้วย id |
| `an edit, unsend, reaction and card that come while it is open show in it` | `applyEvents` กับ id ในช่วง → `shownList` แสดงผลใหม่ และหลังรวมกับรายการล่าสุดยังถูก |
| `a page or quote that comes after the unsend brings no words back` | `message.deleted` ก่อน แล้ว `openRange` / `growRange` / `takeQuotes` / `currentCopy` ได้ `text: null` หรือ `null` |
| `quotes: missing, asked, unknown, edited, unsent, kept from the range` | `missingQuotes` ไม่ซ้ำ; `takeQuotes(['a','x'], [a])` → `x` เป็น `null` และไม่ถูกขอซ้ำ; `keepQuote` แล้ว `closeRange` ยัง `findMessage` ได้ |
| `reset drops both` | `resetRoom` ไม่มี `range` และ `quotes` |
| `my reaction shows in the range before the server says so, over older events` | `projectReactions` ฉายบนสำเนาที่ผ่าน `pendingOps` แล้ว: มี event ❤️ ของเราค้าง และ pending 👍 → แสดง 👍; `reconcileReactions` แก้สำเนาใน `range` |
| `a deleted account's files are gone from the range and the quotes` | `withoutFilesOf` คืน `urls` ของทั้งสอง และ `filesGone` true ข้อความที่ส่งต่อไม่ถูกแตะ |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.client.ts test/client/oldRange.test.ts`
- [ ] **Step 3: เขียน `oldRange.ts` และแก้สามไฟล์** สำเนาใน `range` และ `quotes` เก็บดิบ การอ่านทุกทางผ่าน `mergeServerCopy(undefined, m, s.pendingOps).message` โดยไม่ใช้ `ops` ที่คืนมา ตอนรวมใช้ `mergeMessages` เดิม
- [ ] **Step 4: รันให้ผ่าน** `npm run test:client` และ `npm run typecheck`
- [ ] **Step 5: Commit** `feat: hold an older stretch of a room beside its latest messages`

---

### Task 4: คำสั่งของห้อง

**Files:**
- Modify: `src/client/api.ts`, `src/client/rooms.tsx`, `test/client/roomHarness.tsx` (เพิ่ม mock `search`, `lookup` และพารามิเตอร์ใหม่ของ `history` ค่าเริ่มต้นตอบว่าง)
- Create: `test/client/roomTravel.test.tsx`

**Interfaces:**
- Produces:

```ts
// api.ts
history(roomId: string, q?: { before?; around?; from?; aroundId?; limit? }, signal?: AbortSignal): Promise<Message[]>;
lookup(roomId: string, ids: string[]): Promise<Message[]>;
search(roomId: string, q: string, before: number | undefined, signal: AbortSignal): Promise<SearchResult>;

// rooms.tsx — RoomActions
export type Reach = 'found' | 'missing' | 'failed' | 'stopped';
goTo(roomId: string, id: string, o?: { signal?: AbortSignal }): Promise<Reach>;
loadOlder(roomId: string, beforeMerge?: () => void): Promise<boolean>;   // เดิม; มี range แล้วโหลดเหนือ range
loadNewer(roomId: string): Promise<boolean>;                             // true = ยังมี range ต่อ
toLatest(roomId: string): void;
loadQuotes(roomId: string, ids: string[], beforeMerge?: () => void): Promise<void>;
keepQuote(roomId: string, id: string): void;
```

`ensureMessage` และ `JUMP_MAX_PAGES` ยังอยู่จนจบ Task 5

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน** ใน `roomTravel.test.tsx` เรียกผ่าน `useRoomActions` ใน Probe

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `goTo: loaded needs no request and leaves the old range; far asks once with aroundId` | ข้อความล่าสุด → `found` ไม่เรียก `history` และ `range` หาย; ไกล → `history('r1', { aroundId, limit: 50 }, …)` ครั้งเดียว |
| `goTo: 404 is missing; 503, a dead line and a page without the message are failed` | หน้าที่ไม่มี id เป้าหมาย (Server รุ่นเก่า) → `failed` และ State ไม่เปลี่ยน (S31) |
| `goTo: stopped at once, and a late page changes nothing` | abort แล้ว resolve หน้า → `stopped`, `range` ไม่เกิด |
| `goTo: the room loaded again meanwhile → failed` | `reset` ระหว่างรอ |
| `loadNewer asks from the last message and refuses a page that lacks it` | `from` = seq ตัวสุดท้ายของ `range`; หน้าที่ไม่มีตัวนั้น → reject และ `range` เท่าเดิม |
| `loadNewer and loadOlder join the live list and carry hasMore over` | รวมแล้ว `meta.hasMore` = `range.hasOlder` เดิม |
| `loadQuotes: 50 at a time, never twice at once, silent on failure` | 70 id → 2 คำขอ; เรียกซ้ำระหว่างรอไม่ยิงเพิ่ม; reject → ไม่มี Toast และ id นั้นยังขอใหม่ได้ |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.client.ts test/client/roomTravel.test.tsx`
- [ ] **Step 3: เขียนคำสั่ง** ใช้ `loadToken` กันผลข้ามการโหลดใหม่เหมือน `loadOlder` `hasOlder` ของหน้า `aroundId` = มีข้อความก่อนเป้าหมายครบ 25
- [ ] **Step 4: รันให้ผ่าน** `npm run test:client`, `npm run typecheck`
- [ ] **Step 5: Commit** `feat: go to any message of a room in one request`

---

### Task 5: ช่วงเก่าบนจอ หมุด และ Reply

**Files:**
- Create: `src/client/components/room/useJump.ts`, `test/client/oldRangeRoom.test.tsx`
- Modify: `src/client/screens/Room.tsx`, `components/room/Timeline.tsx`, `components/room/RoomStates.tsx`, `components/room/useComposerTarget.ts`, `components/Viewer.tsx`, `components/ForwardDialog.tsx`, `lib/pins.ts`, `components/room/PinnedSheet.tsx`, `rooms.tsx` (ลบ `ensureMessage`, `JUMP_MAX_PAGES`)
- Test: `test/client/pinnedSheet.test.tsx`, `test/client/pinnedBar.test.tsx`

**Interfaces:**
- Consumes: `shownList`, `findMessage`, `goTo`, `loadNewer`, `toLatest`
- Produces:

```ts
// useJump.ts — ไปได้ทีละที่
export const JUMP_MS = 10_000;
export type Trip = 'found' | 'missing' | 'failed' | 'offline' | 'slow' | 'left' | 'busy';
export function useJump(o: { roomId: string; online: boolean; loaded(id: string): boolean; goTo: RoomActions['goTo'] }): {
  travel(id: string, timeoutMs?: number): Promise<Trip>;  // ค่าเริ่มต้น JUMP_MS; ครบเวลา = 'slow'; offline และไม่ได้โหลด = 'offline'
  leave(): void;                                          // ที่ค้างอยู่ได้ 'left'; เรียกเองเมื่อออกจากห้อง
  going: string | null;                                   // id ที่ต้องรอโหลด
};
// loaded = อยู่ใน messages หรือ range (ไม่นับ quotes) มีผลแค่กับ 'offline' และ going; travel เรียก goTo ทุกครั้ง เพื่อปิดช่วงเก่าเมื่อเป้าหมายอยู่ในรายการล่าสุด
// Timeline: prop state เปลี่ยนเป็น messages: ReadonlyMap<string, LocalMessage> และ original(id): LocalMessage | null | undefined
// ScrollDownButton: เพิ่ม prop old: boolean → ปุ่มมีคำ “ไปข้อความล่าสุด”
// useComposerTarget(unsent: (id: string) => boolean, roomOpen)
```

**กติกาใน `Room`** แยกสองรายการให้ชัด

| ใช้รายการล่าสุดเสมอ (`live`) | ใช้รายการที่แสดง (`shownList`) |
|---|---|
| เส้น “ข้อความใหม่”, `useMarkSeen`, ตัวตามข้อความใหม่, `unseenCount`, `lastStatusId`, `paused.seq` | `Timeline`, เมนูข้อความ, `ReactionProvider`, ส่งต่อ, Viewer, “โหลดข้อความเก่า” |

- `old` แล้ว: `useMarkSeen.started` = false, `nearBottom` = false เสมอ, `pinToBottom` ไม่ทำงาน, ปุ่มลงล่างแสดงเสมอ, ตัวตามข้อความใหม่จำแค่ id ล่าสุดโดยไม่เลื่อน
- เปิดช่วงใหม่ (`range.target` เปลี่ยน): เลื่อนเป้าหมายไปกลางจอใน layout effect เดียวกับที่วาด และล้าง `paused` กับ `prependSnap` ไม่ให้แวบที่ตำแหน่งอื่น
- `range` หาย: ถ้า `target` เดิมอยู่ใน `messages` คือต่อกันแล้ว ให้อยู่ที่เดิม ไม่เช่นนั้นไปท้ายห้อง
- โหลดลงล่างเมื่อเหลือไม่ถึง 300 px ทีละคำขอ ล้มเหลวแล้วไม่ยิงซ้ำเองจนกด “ลองใหม่”

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน** ใน `oldRangeRoom.test.tsx` บน `roomHarness`

| ชื่อเทสต์ | Assertion หลัก | S |
|---|---|---|
| `a tapped quote far back opens there, centred and ringed, in one request` | `topOf(target)` อยู่กลาง `VIEW`, `history` 1 ครั้ง, เห็นข้อความก่อนและหลัง | S12, S19 |
| `scrolling up and down loads on, keeps the row in place and never runs away` | `topOf` ของแถวเดิมเท่าเดิมหลังแต่ละหน้า (ทั้ง `list.anchoring` true และ false); โหลดลงหนึ่งครั้งแล้วไม่มีคำขอเพิ่มเองเมื่อ `settle(5_000)` | S13 |
| `reaching the latest messages is the room again, without a jump` | ปุ่มมีคำหายไป ข้อความใหม่เกาะท้ายได้ตามเดิม | S13 |
| `a target just above what is loaded joins at once` | ไม่มีปุ่ม “ไปข้อความล่าสุด” | Review 2 |
| `new messages wait on the button, delivered and not read` | `event` 2 ข้อความ → ป้าย “ไปข้อความล่าสุด มีข้อความใหม่ 2 ข้อความ”, มีเฟรม `delivered`, `reads()` ว่าง; กดปุ่ม → ท้ายห้อง และ `reads()` มี | S14 |
| `going into unread messages that were not loaded reads none` | อ่านถึง 4,700, ไป 4,800, `reads()` ว่างจนกดปุ่ม | S15 |
| `sending from there goes to the end; my own pending message is there` | ส่งข้อความแล้วอยู่ท้าย เห็นข้อความที่กำลังส่ง | S16 |
| `menu, edit, unsend, pin, forward and pictures work on a message there` | เมนูครบ, `edit`/`unsend` ส่งเฟรมถูก id, Viewer แสดงรูปในช่วง และปิดแล้ว `topOf` เท่าเดิม | S17 |
| `a page that fails says so once and can be asked again` | Toast “โหลดข้อความถัดไปไม่สำเร็จ” หนึ่งอัน “ลองใหม่” แล้วต่อได้ | 6 |
| `why a trip ended: missing, failed, slow, offline, left` | “ไม่พบข้อความต้นทาง” เฉพาะ `missing`; `failed`, `slow` 10 วินาที และ `offline` ได้ “ไปที่ข้อความนี้ไม่สำเร็จ ลองอีกครั้ง”; `left` ไม่มี Toast | S19, S23 |
| `a reset while there shows the latest messages` | `reset` แล้วไม่มี `range` อยู่ท้ายห้อง | S26 |
| `the chats list still shows the latest message` | แถวแชทและจำนวนยังไม่อ่านไม่เปลี่ยน | S18 |

- [ ] **Step 2: แก้เทสต์หมุดที่ spec ข้อ 7 เปลี่ยน** ใน `pinnedSheet.test.tsx` เปลี่ยน `20 pages back and not there…` เป็น `an old pin is gone to, however old` (เรียก `history` 1 ครั้ง, `sheet()` เป็น null, แถบขยับ) ย้าย assertion เนื้อหา Sheet เดิมไปกรณีเกิน 3 วินาที ใช้คำ `ยังเลื่อนไปหาข้อความนี้ในแชทไม่ได้`; ปรับเทสต์ที่นับหน้าใน `slower than 3 s…`, `an older page that lands after a visit…` และ `an older pin is paged back to…` ให้เป็นคำขอเดียว พฤติกรรมอื่นใน Sheet ห้ามเปลี่ยน
- [ ] **Step 3: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.client.ts test/client/oldRangeRoom.test.tsx test/client/pinnedSheet.test.tsx test/client/pinnedBar.test.tsx`
- [ ] **Step 4: เขียน `useJump` แล้วให้สามทางใช้ร่วมกัน** หมุดใช้ `PIN_JUMP_MS` และเปิด Sheet เมื่อได้ `offline`, `slow` หรือ `failed`; Reply กับ `messageId` ของ route ใช้ `JUMP_MS` ลบ `Miss 'old'` กับข้อความของมัน และลบ `ensureMessage`
- [ ] **Step 5: แยก `live` กับรายการที่แสดงใน `Room`** ตามตารางและกติกาข้างบน แล้วแก้ `Timeline`, `Viewer`, `ForwardDialog`, `useComposerTarget`
- [ ] **Step 6: รันให้ผ่าน** `npm run test:client`, `npm run typecheck`
- [ ] **Step 7: Commit** `feat: read a room from any point, for quotes, pins and activity`

---

### Task 6: Quote ที่ต้นทางไม่ได้โหลด

**Files:**
- Create: `src/client/components/room/useQuotes.ts`, `test/client/quotes.test.tsx`
- Modify: `src/client/screens/Room.tsx`, `test/client/roomHarness.tsx` (ให้กำหนดความสูงรายแถวได้ ค่าเริ่มต้น `ROW`)

**Interfaces:**
- Consumes: `missingQuotes`, `findMessage`, `loadQuotes`, `keepQuote`
- Produces: `useQuotes(o: { roomId: string; state: RoomState | undefined; shown: ShownList | null; replyId: string | null; online: boolean; holdPlace(): void }): void`

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน**

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `a quote whose original is not loaded gets its name and words, for both sides` | `lookup` ครั้งเดียวต่อหน้า ได้ “Mint” และเนื้อหา; ของเราเองได้ “คุณ” |
| `until then, and when it fails or offline: ข้อความต้นทาง, no toast; asked again on reconnect` | reject แล้ว `settle(5_000)` ไม่ยิงซ้ำ, `drop` + `connect` แล้วยิงใหม่ |
| `an edit shows, an unsend shows ยกเลิกข้อความแล้ว, a late answer brings nothing back` | S30 |
| `replying from far back keeps the bar and the quote after going to the end` | กดตอบในช่วงเก่า → แถบตอบกลับยังอยู่เมื่อไปที่อื่น; ส่งแล้ว Quote มีเนื้อหาทันทีโดยไม่มีช่วงที่เป็น “ข้อความต้นทาง” |
| `the row being read does not move when quotes above it grow` | จำลองแถวบนสูงขึ้นหลัง `takeQuotes` แล้ว `topOf` ของแถวแรกที่เห็นเท่าเดิม; คนที่อยู่ท้ายห้องยังอยู่ท้าย |
| `an original the room does not have is asked for once` | `lookup` ตอบ `[]` แล้วไม่ถูกเรียกอีก |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.client.ts test/client/quotes.test.tsx`
- [ ] **Step 3: เขียน `useQuotes` และผูกใน `Room`** `replyTarget` และ `original` ของ `Timeline` ใช้ `findMessage` กดตอบเรียก `keepQuote` ก่อน `target.reply` `holdPlace` จำแถวแรกที่เห็นกับ `top` ของมัน แล้ว layout effect ที่ขึ้นกับ `state.quotes` ปรับ `scrollTop` ตามส่วนต่าง (และ `paused.top` ถ้าถูกคลุม)
- [ ] **Step 4: รันให้ผ่าน** `npm run test:client`, `npm run typecheck`
- [ ] **Step 5: Commit** `feat: quotes show their original even when it is not loaded`

---

### Task 7: แถวผลและไฮไลต์

**Files:**
- Create: `src/client/lib/search.ts`, `src/client/ui/Marked.tsx`, `test/client/search.test.ts`
- Test: `test/client/contrast.test.ts`

**Interfaces:**
- Consumes: `foldAscii`, `matches`, `SEARCH_CASES`
- Produces:

```ts
export interface Piece { text: string; hit: boolean }
export function pieces(text: string, words: string[]): Piece[];            // ต่อกันได้ข้อความเดิม ช่วงที่ทับกันรวมเป็นชิ้นเดียว
export interface RowLine { kind: 'text' | 'file' | 'link'; pieces: Piece[] }
export function rowLines(m: LocalMessage, words: string[]): RowLine[];     // ข้อ 3 ของ spec
export function Marked(p: { text: string; words: string[]; on: 'page' | 'peer' | 'mine' }): ReactNode;  // <mark> ตัวหนา
```

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน**

| ชื่อเทสต์ | Assertion หลัก |
|---|---|
| `every shared case matches the same way as SQL` | `matches` กับ `SEARCH_CASES` |
| `a hit takes the whole Thai cluster` | `pieces('น้ำท่วม', ['น้'])` → `[{น้ำ,hit},{ท่วม}]` (S06) |
| `case folds, the words shown stay as written, overlaps merge` | `pieces('Deploy', ['deploy'])` → `Deploy`; `['ประชุม','ชุมที่']` ใน `ประชุมที่` ชิ้นเดียว |
| `joined emoji stay whole` | `pieces('👨‍👩‍👧รถ', ['รถ'])` ไม่ตัด emoji |
| `a hit deep in a long message starts with … and keeps it in reach` | 4,000 ตัวอักษร 300 จุด: ชิ้นแรกขึ้นต้น `…`, ความยาวรวม ≤ 200, คำแรกที่เจออยู่ใน 60 ตัวอักษรแรก |
| `lines: words first, then the file or title that holds a word not shown yet` | ข้อความตรงและไฟล์ตรงคำเดียวกัน → บรรทัดเดียว; `ประชุม q4` ที่ q4 อยู่ในชื่อไฟล์ → สองบรรทัด; เจอเฉพาะชื่อไฟล์ → บรรทัด `file` เท่านั้น; ขึ้นบรรทัดใหม่ในข้อความยุบเป็นช่องว่าง |
| `marks pass AA in both themes on the page and both bubbles` | เพิ่มคู่สีใน `contrast.test.ts` ≥ 4.5 |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.client.ts test/client/search.test.ts`
- [ ] **Step 3: เขียนสองไฟล์** ขอบชิ้นขยายด้วย `Intl.Segmenter('th', { granularity: 'grapheme' })` สร้างตัวเดียวใช้ซ้ำ สี: หน้าเพจ `bg-chip text-ink`, Bubble เพื่อน `bg-ink text-bg`, Bubble เรา `bg-on-mine text-bubble-mine`
- [ ] **Step 4: รันให้ผ่าน** `npm run test:client`, `npm run typecheck`
- [ ] **Step 5: Commit** `feat: show where a message matches`

---

### Task 8: แถบค้นหาและรายการผล

**Files:**
- Create: `src/client/components/room/useRoomSearch.ts`, `components/room/SearchBar.tsx`, `components/room/SearchResults.tsx`, `test/client/roomSearch.test.tsx`
- Modify: `src/client/ui/TopBar.tsx`, `src/client/screens/Room.tsx`

**Interfaces:**
- Consumes: `api.search`, `searchWords`, `currentCopy`, `matches`, `rowLines`, `Marked`
- Produces:

```ts
export interface RoomSearch {
  mode: 'off' | 'list' | 'at';
  query: string;
  words: string[];                                             // ของผลที่แสดงอยู่ ไม่ใช่ของที่กำลังพิมพ์
  phase: 'short' | 'offline' | 'loading' | 'failed' | 'ready';
  rows: LocalMessage[];                                        // ผ่าน withoutFiles ของ gonePeer, currentCopy และยัง matches
  more: boolean;
  at: string | null;                                           // id ของผลที่อยู่
  open(): void; close(): void; showList(): void; arrived(id: string): void;
  setQuery(q: string): void; submit(): void; retry(): void;
  loadMore(): Promise<LocalMessage[]>;                         // rows หลังโหลด; before = seq ตัวสุดท้ายที่ Server ส่งมา
}
export function useRoomSearch(o: { roomId: string; state: RoomState | undefined; online: boolean; banner: ConnBanner; gonePeer: string | null }): RoomSearch;
// online = socket เปิด; ยังไม่เปิด: banner 'offline' → phase 'offline', 'failed' → 'failed', นอกนั้น 'loading' แล้วค้นเมื่อเปิด
// gonePeer = deletedPeer(summary)
// NavBar เพิ่ม action?: ReactNode (มือถือ คอลัมน์ขวา) และ replace?: ReactNode (แทนแถวชื่อทั้งสองแบบ คง below)
// SearchBar({ search, count, onOlder, onNewer, canOlder, canNewer, busy }), SearchResults({ search, meId, peerName, going, onGo(id, viaKeyboard) })
```

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน**

| ชื่อเทสต์ | Assertion หลัก | S |
|---|---|---|
| `the button is there once the room is ready, closed rooms too, and not before` | `connecting` → ไม่มีปุ่ม; หลังไล่ตามเสร็จ → “ค้นหาในแชท”; ห้องว่างไม่มีปุ่ม; ห้องปิดมีปุ่ม | Review 1 |
| `a tap opens the field with the focus already in it` | หลัง `click()` แบบ sync ก่อน `await` ใด ๆ `document.activeElement` คือช่องค้น | S07 |
| `300 ms after the last key, or at once on Enter; one request per wait` | นับ `apiMock.search`; IME (`isComposing`) ไม่ยิง | 3 |
| `an older answer never replaces a newer one` | resolve สลับลำดับ | S08 |
| `short, first load, none, failed with retry` | ข้อความตามตารางข้อ 3 ตรงตัว ผลเดิมค้างระหว่างรอผลใหม่ | 3 |
| `a long or many-line paste is cut at 100 and searched` | `apiMock.search` ได้ `q` ≤ 100 ไม่มี `\n` | Review 3 |
| `rows: who, when, where it matched` | “คุณ” / “Mint” / “บัญชีที่ถูกลบ”, วันเวลาแบบ `viewerStamp`, Icon ไฟล์และลิงก์มีป้ายสำหรับ Screen Reader; บัญชีที่ถูกลบ: แถวไม่มีชื่อไฟล์ที่ส่งตรง | S04, S22 |
| `scrolling to the end loads the next 50` | `before` = seq ตัวสุดท้าย ไม่มีแถวซ้ำ ป้าย “พบมากกว่า 50 ข้อความ” | S09 |
| `an unsend takes the row away at once, an edit or a card changes it or takes it away` | รวมผลที่มาช้ากว่าการยกเลิกส่ง และการแก้ที่ลบลิงก์ออก | S20 |
| `offline: says so, asks nothing, then searches what is typed on reconnect` | สายหลุดสั้น ๆ ที่ยังไม่ขึ้นแบนเนอร์แสดง “กำลังค้น” ไม่ใช่ Offline | S21 |
| `cancel puts the room back where it was, draft and reply included` | `topOf` เท่าเดิม แถบตอบกลับและร่างยังอยู่ เปิดใหม่ช่องว่าง | S11 |
| `the room under the list is covered: nothing is read, the pinned bar is hidden` | `reads()` ว่างเมื่อมีข้อความใหม่, `[data-pinned-bar]` ไม่มี, ช่องพิมพ์ `inert` | 2 |
| `the result count is announced once it is still` | `role=status` มี “พบ 2 ข้อความ” ครั้งเดียว ไม่มีระหว่างพิมพ์ | Accessibility |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.client.ts test/client/roomSearch.test.tsx`
- [ ] **Step 3: เขียน `useRoomSearch`** คำขอเดียวต่อครั้ง ยกเลิกตัวเก่าด้วย `AbortController` ผลดิบอยู่ใน hook และตัดตัวที่ `currentCopy` ได้ `null` ทิ้งจากหน่วยความจำ `ready` ของห้องกลายเป็น false (โหลดใหม่) → `close()`
- [ ] **Step 4: เขียน `SearchBar`, `SearchResults` และช่องใน `NavBar`** ปุ่มเปิดใช้ `flushSync` แล้ว `focus()` ใน handler เดียวกัน เพราะ iOS เปิดคีย์บอร์ดเฉพาะในการแตะ มือถือใช้ `BarButton` ไอคอน `Search` ใน `action` Desktop ใช้ `PANEL_BUTTON` ก่อนปุ่มแผงขวา ช่องค้น `flex-1 basis-[120px]` ในแถวที่ `flex-wrap` เพื่อให้ตัวนับและปุ่มขึ้นลงตกแถวเองเมื่อแคบ รายการเลื่อนได้เองระหว่าง `--bar-top` กับ `--kb`
- [ ] **Step 5: ผูกใน `Room`** `covered` รวม `search.mode === 'list'` ปุ่มแสดงเมื่อ `settled` และมีข้อความ ระหว่าง `mode !== 'off'` ซ่อนแถบหมุดและคำแนะนำรหัสผ่าน
- [ ] **Step 6: รันให้ผ่าน** `npm run test:client`, `npm run typecheck`
- [ ] **Step 7: Commit** `feat: search a room from its header`

---

### Task 9: ไปที่ผล ไล่ผล และปิด

**Files:**
- Modify: `src/client/nav/NavProvider.tsx`, `src/client/screens/Room.tsx`, `components/room/SearchBar.tsx`, `components/room/Timeline.tsx`, `components/MessageItem.tsx`
- Test: `test/client/nav.test.ts`, `test/client/roomSearch.test.tsx`

**Interfaces:**
- Consumes: `useJump.travel`, `RoomSearch`, `Marked`
- Produces: `interceptBack(handler)` เก็บเป็นชั้น ตัวที่ลงทะเบียนล่าสุดได้ก่อน เอาออกแล้วตัวก่อนหน้ากลับมาทำงาน; `Timeline` prop `found?: { id: string; words: string[] } | null` ส่งต่อเป็น `MessageItem` prop `words?: string[]`

- [ ] **Step 1: เขียนเทสต์ที่ยังไม่ผ่าน**

| ชื่อเทสต์ | Assertion หลัก | S |
|---|---|---|
| `nav: back layers stack; the top one goes first and leaves the rest` | ลงทะเบียน a, b → Back เรียก b; เอา b ออก → Back เรียก a; เอา a ออก → ออกจากห้อง | S27 |
| `a row goes to its message: the list closes when it is there, not before` | ระหว่างรอ แถวมี `aria-busy` และการแตะซ้ำไม่ยิงเพิ่ม; ถึงแล้ว `mode` = `at`, ข้อความกลางจอ, `mark` อยู่ใน Bubble นั้นตัวเดียว, ช่องค้นไม่ถือ Focus | S10 |
| `˄ goes older, ˅ newer, across the page of 50` | `3/12` → `4/12`; ที่ผลแรก ˅ `disabled`; ผลที่ 50 กด ˄ → โหลดเพิ่มแล้วไป `51/70`; แจ้ง “ผลที่ 4 จาก 12” | S09, S10 |
| `the field brings the list back where it was, with the visited row marked` | `scrollTop` ของรายการเท่าเดิม, `aria-current="true"` ที่แถวนั้น | S10 |
| `cancel after a visit stays at the message; before one, where it was` | แถบชื่อกลับมา `mark` หาย | S10–S11 |
| `failed, 10 s, or offline: stays put with one toast; a loaded message is still reached offline` | “ไปที่ข้อความนี้ไม่สำเร็จ ลองอีกครั้ง” รายการยังเปิด | 4, S21 |
| `the message is unsent while there` | Bubble “ยกเลิกข้อความแล้ว” ตัวนับลด ˄ ˅ ยังไปผลข้างเคียงถูก | S20 |
| `sending closes the search at the end of the room` | `mode` = `off`, ไม่มีปุ่ม “ไปข้อความล่าสุด” | S16 |
| `Back and Escape close one layer at a time` | รูปที่เปิดจากช่วงเก่า → ปิดรูป, หน้าส่งต่อ → ปิดหน้าส่งต่อ, แล้วจึงปิดค้นหา, แล้วจึงออกจากห้อง; Escape ขณะเมนูข้อความเปิดปิดแค่เมนู | S27 |
| `keyboard: ↓ to the rows, ↑ ↓ along them, Enter goes and moves the focus to the bubble; closing returns it to the button` | แตะด้วยนิ้วไม่ย้าย Focus ไปที่ Bubble และไม่ Focus ช่องพิมพ์ | S29 |
| `another room, or leaving, takes the search and its trip along` | Desktop: สลับห้องระหว่าง `travel` ค้าง → ห้องใหม่ไม่มีแถบค้นหา ผล หรือ Toast | Review 5 |

- [ ] **Step 2: รันให้เห็นว่าไม่ผ่าน** `npx vitest run -c vitest.config.client.ts test/client/nav.test.ts test/client/roomSearch.test.tsx`
- [ ] **Step 3: ทำ `interceptBack` เป็นชั้น** ใน `NavProvider` ผู้ใช้เดิมสองที่ไม่ต้องแก้
- [ ] **Step 4: ผูกการไปที่ผลใน `Room`** `travel(id)` → `found` แล้วล้าง `paused` → `arrived(id)` → `showMessage(id)` ค้นหาลงทะเบียน `interceptBack` เฉพาะเมื่อ `mode !== 'off'` และ `nav.route.name !== 'viewer'` Escape ฟังที่ `window` และข้ามเมื่อ `defaultPrevented` หรือมี `[role="menu"]`, `[role="dialog"]`, `[role="alertdialog"]` เปิดอยู่
- [ ] **Step 5: ไฮไลต์ใน Bubble** ใช้ `Marked` กับทุกส่วนของ `splitLinks` รวมข้อความในลิงก์ ไม่เปลี่ยน `href`
- [ ] **Step 6: รันให้ผ่าน** `npm test`, `npm run typecheck`, `npm run build` (JS ตอนเปิดแอป ≤ 236.00 kB จดค่าที่ได้)
- [ ] **Step 7: Commit** `feat: go to a search result and step through them`

---

### Task 10: ตรวจในเครื่องตาม Acceptance

**Files:**
- Modify: `docs/superpowers/specs/2026-12-23-message-search-design.md` (หัวข้อ “ผลทดสอบ Local”), `docs/superpowers/specs/2026-12-23-pinned-messages-design.md` (ข้อ 5: Sheet เหลือเฉพาะ Offline, โหลดไม่สำเร็จ หรือเกิน 3 วินาที ชี้มาที่ spec นี้)

- [ ] **Step 1: เตรียมห้องจำลองใน Local** เขียนสคริปต์ชั่วคราวใน scratchpad นอก repo หยุด dev server แล้วแทรก 20,000 แถวลง `messages` ในไฟล์ SQLite ของห้องใต้ `.wrangler/state/v3/do/` พร้อมตั้ง `next_cursor` ให้ตรง เปิดด้วยโปรไฟล์เบราว์เซอร์ใหม่ที่ไม่มี Cache **ห้ามใช้สคริปต์นี้กับ Dev หรือ Prod**
- [ ] **Step 2: Chrome** ผ่าน `preview_start` ที่ 390, 800, 1060 และ 1440 px ทั้ง Light และ Dark และตัวอักษร 200% ไล่ S01–S30 ที่เทสต์อัตโนมัติไม่ครอบหน้าตาจริง จดเวลาของ S12 และดู Network ว่า URL ไม่มีคำค้น (S24)
- [ ] **Step 3: iOS Simulator** Safari ลอง S07 คีย์บอร์ดเปิดในแตะเดียว, S13 ไม่กระโดดเมื่อโหลดขึ้น, S27 ปัดกลับ, S28 บน iPhone SE และ iPhone จอใหญ่
- [ ] **Step 4: Build จริงกับ Service Worker** เปิดแบบ Offline ตรวจ S18 และ S21
- [ ] **Step 5: เขียนผลลง spec** ระบุข้อที่ผ่าน ผ่านบางส่วน และยังไม่ได้ลอง (VoiceOver บนเครื่องจริงลองไม่ได้ในขั้นนี้) จำนวนเทสต์ และขนาด JS
- [ ] **Step 6: Commit** `docs: message search local results`

**จบแผนนี้ที่ Local** ขั้นต่อไปรอ Jean สั่งแยกทีละขั้น: ขึ้น Dev → Jean ลองบน iPhone ด้วยห้องราว 1,200 ข้อความ → PR → Prod → README และ SecondBrain
