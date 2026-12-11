# Null[Chat] Plan 1 — รากฐาน (Foundation) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** สองคนสมัครด้วยชื่อโปรไฟล์ แอดเพื่อนกัน แล้วคุยกันแบบ real-time ได้ถูกลำดับ ไม่เบิ้ล sync ข้ามเครื่องได้ แก้ไขและยกเลิกส่งได้ เห็นสถานะส่งแล้ว / ถึงแล้ว / อ่านแล้ว บน UI เรียบ ๆ ที่ deploy อยู่บน dev

**Architecture:** Worker ตัวเดียว (Hono) เสิร์ฟ SPA (React 19) และ `/api/*` บัญชี session เพื่อน และห้องอยู่ใน D1 ห้องแต่ละห้องเป็น `ChatRoom` DO (SQLite) ที่ให้เลข cursor ต่อห้องและเก็บ event stream ส่วนแต่ละคนมี `UserHub` DO ถือ WebSocket แบบ hibernation ของทุกเครื่อง client ส่งคำสั่งผ่าน socket ไปที่ UserHub แล้ว UserHub ส่งต่อไปที่ ChatRoom ผ่าน DO RPC จากนั้น ChatRoom ส่ง event กลับไปที่ UserHub ของสมาชิกทุกคน

**Tech Stack:** TypeScript, React 19, Vite + `@cloudflare/vite-plugin`, Tailwind CSS v4 (`@tailwindcss/vite`), Cloudflare Workers + Durable Objects (SQLite) + D1, Hono, `uuid` (v7), Vitest + `@cloudflare/vitest-pool-workers`, lucide-react

**Spec:** `docs/superpowers/specs/2026-12-11-null-chat-v1-design.md` (อนุมัติแล้ว 2026-12-11) — คนทำต้องอ่านคู่กับแผนนี้

**แผนชุดนี้มี 3 แผน:**
1. **แผนนี้ — รากฐาน:** บัญชี, เพื่อน, ห้อง, ข้อความ, sync, สถานะ และ UI เรียบ ๆ บน dev
2. **แผน 2 — ไฟล์และแจ้งเตือน:** spike ของ link preview, R2 และเพดาน, รูปและ viewer, Web Push ตามกฎข้อ 7.5, link preview, cache ออฟไลน์ใน IndexedDB, ซ้อมกู้ข้อมูล และ deploy prod
3. **แผน 3 — หน้าจอ:** ใส่ Liquid Glass UI และงานออกแบบของ Jean, คู่มือ Add to Home Screen และตรวจ contrast กับภาษาไทย

แต่ละแผนจบด้วยแอปที่ทำงานได้และทดสอบได้

## Global Constraints

- React 19 + TypeScript + Tailwind CSS v4 และ alias `@/` → `src/` ตั้งไว้ตั้งแต่ Task 1 (ข้อ 7.7 ของ spec: Liquid Glass ต้องใช้)
- ต้องอยู่ใน Cloudflare free tier ห้ามใช้ service ที่เสียเงิน
- ไม่มี E2E: server เก็บเนื้อหาเป็นข้อความธรรมดา
- **dev กับ prod แยกกันทั้งชุด** (ข้อ 13): `wrangler.jsonc` ระดับบนสุดคือ dev (`null-chat-dev`) และ `env.production` คือ prod (`null-chat`) โดย D1 แยกกัน แผนนี้ deploy แค่ dev
- **ห้ามลบหรือเปลี่ยนชื่อ DO class** และห้ามใช้ `deleted_classes` กับ class ที่มีข้อมูล (ข้อ 13) migration ของ DO เพิ่มได้อย่างเดียว
- ไอคอนใช้ `lucide-react` เท่านั้น
- **ข้อความใน UI เป็นภาษาไทย** ตามข้อความที่ spec เขียนไว้ ถ้า spec ไม่ได้เขียนไว้ คนทำเขียนเป็นไทยสั้น ๆ
- **ภาษาใน repo:** commit message และ identifier ในโค้ดเป็นอังกฤษ ส่วน comment ใช้ไทยได้ (ตาม convention ของ null-app)
- โค้ดระดับ production: strict TypeScript, ไม่มี `any` ที่ไม่จำเป็น, ตรวจ input ทุกตัวที่มาจาก client
- **ชื่อโปรไฟล์:** ใช้ได้แค่ `A–Z a–z` ช่องว่าง `-` `'` `.` ยาว 1–40 ตัว และต้องขึ้นต้นด้วยตัวอักษร
- **username:** `<คำแรก>-<suffix 6 ตัว>` เป็นตัวเล็กทั้งหมด ส่วนคำแรกยาวไม่เกิน 20 ตัว และ suffix สุ่มจาก `23456789abcdefghjkmnpqrstuvwxyz`
- **รหัสผ่าน:** ไม่บังคับ ยาวอย่างน้อย 8 ตัว hash ด้วย PBKDF2-SHA256 ผ่าน WebCrypto ส่วนจำนวนรอบมาจาก Task 2
- **ข้อความ:** ยาวไม่เกิน 4000 ตัวอักษร แก้ไขและยกเลิกส่งได้ไม่จำกัดเวลา เฉพาะข้อความของตัวเอง
- Sync: ตกหล่นเกิน 500 event → ส่ง `reset` · หน้าประวัติหน้าละ 50 ข้อความ

## Review Focus

1. **เน็ตกระตุกแล้ว client ส่งข้อความเดิมซ้ำด้วย id เดิม** ต้องได้ข้อความเดียว และได้ seq เดิมกลับมา → test อยู่ใน Task 9
2. **เครื่องออฟไลน์อยู่ระหว่างที่อีกฝั่งแก้หรือยกเลิกข้อความ** พอกลับมาต้องเห็นข้อความที่แก้แล้ว และข้อความที่ยกเลิกต้องหายไป ไม่มีข้อความเก่าโผล่ → test อยู่ใน Task 11 และ Task 12
3. **ขอเป็นเพื่อนหรือขอเข้าจากเครื่องใหม่ด้วย username ที่ไม่มีอยู่จริง** ต้องได้ response หน้าตาเหมือนกับ username ที่มีอยู่ทุกอย่าง → test อยู่ใน Task 7 และ Task 8
4. **คนที่ถูกบล็อกหรือถูกลบเพื่อนยังส่งข้อความผ่าน socket** ต้องถูกปฏิเสธ และไม่มีอะไรถูกบันทึก → test อยู่ใน Task 9
5. **ชื่อโปรไฟล์แปลก ๆ** เช่น `"  Jean   Purin "`, `"Jean-"`, `"J"`, `"Mary-Jane Lee"`, `"O'Neil"`, `"จีน"` ต้องได้ผลตามกฎ หรือถูกปฏิเสธพร้อมเหตุผลที่ถูกต้อง → test อยู่ใน Task 3

---

## File Structure

```
Null[Chat]/
  package.json · tsconfig.json · vite.config.ts · wrangler.jsonc · index.html · .gitignore
  vitest.config.worker.ts        # pool-workers: test/worker/**
  vitest.config.client.ts        # happy-dom: test/client/**, test/shared/**
  scripts/make-admin.sh          # ตั้ง is_admin ผ่าน wrangler d1 execute
  migrations/0001_init.sql       # D1 schema
  src/shared/
    protocol.ts                  # ClientMsg / ServerMsg / RoomEvent / Message / types
    names.ts                     # validateProfileName, deriveUsernameBase, USERNAME_ALPHABET
    limits.ts                    # ค่าคงที่ทั้งหมด (ความยาว, rate limit, gap, page size)
  src/worker/
    index.ts                     # Hono app + export UserHub, ChatRoom
    env.ts                       # interface Env
    http/{auth,login,friends,rooms,admin,socket}.ts   # routes แยกตามเรื่อง
    auth/{session,password,ratelimit,username,origin}.ts
    friends/service.ts           # ความสัมพันธ์ + สร้างห้อง direct
    do/userhub.ts                # class UserHub
    do/chatroom.ts               # class ChatRoom (RPC + SQL)
  src/client/
    main.tsx · App.tsx · styles.css
    api.ts                       # fetch wrappers ตาม endpoint
    socket.ts                    # ChatSocket: reconnect + pending resend
    store.ts                     # applyEvents reducer + room state
    screens/{Start,HaveAccount,Friends,Rooms,Room,Settings}.tsx
    components/{LoginApprovalDialog,MessageItem,Composer}.tsx
  test/worker/*.test.ts · test/client/*.test.ts · test/shared/*.test.ts
  test/worker/helpers.ts         # signup(name) → { cookie, user }, openSocket(cookie)
  docs/superpowers/spikes/2026-12-cpu-pbkdf2.md
```

---

### Task 1: โครงโปรเจกต์ + dev/prod + health

**Files:**
- Create: ไฟล์ config ทั้งหมดใน root ตาม File Structure, `src/worker/index.ts`, `src/worker/env.ts`, `src/client/main.tsx`, `src/client/App.tsx`, `src/client/styles.css`, `test/worker/health.test.ts`

**Interfaces:**
- Produces:
  - `interface Env { DB: D1Database; USER_HUB: DurableObjectNamespace<UserHub>; CHAT_ROOM: DurableObjectNamespace<ChatRoom>; ENVIRONMENT: 'dev' | 'production' }`
  - `app` (Hono) ที่ mount ทุก route ใต้ `/api`
  - export class `UserHub` และ `ChatRoom` (Task 1 ยังเป็น stub ว่าง)

- [ ] **Step 1: `git init` ใน `Null[Chat]/` แล้วสร้างโปรเจกต์ Vite + React 19 + TS พร้อม `@cloudflare/vite-plugin`, `@tailwindcss/vite`, `hono`, `uuid`, `lucide-react`, `vitest`, `@cloudflare/vitest-pool-workers` และ `happy-dom`**

  ติดตั้งเวอร์ชันที่ `@cloudflare/vitest-pool-workers` ระบุว่าเข้ากันได้ ตามเอกสารปัจจุบันของ Cloudflare `.gitignore` ต้องมี `node_modules`, `dist`, `.wrangler` และ `.dev.vars`

- [ ] **Step 2: เขียน `wrangler.jsonc`**

  - **ระดับบนสุด (dev):**
    - `name: "null-chat-dev"`, `vars.ENVIRONMENT: "dev"`
    - `compatibility_date` เป็นวันที่ scaffold และ `compatibility_flags: ["nodejs_compat"]`
    - `assets`: `{ not_found_handling: "single-page-application", run_worker_first: ["/api/*"] }`
    - `d1_databases`: binding `DB`, `migrations_dir: "migrations"`
    - `durable_objects.bindings`: `USER_HUB` → `UserHub` และ `CHAT_ROOM` → `ChatRoom`
    - `migrations: [{ tag: "v1", new_sqlite_classes: ["UserHub", "ChatRoom"] }]`
  - **`env.production`:** `name: "null-chat"`, `vars.ENVIRONMENT: "production"`, D1 คนละตัว และ binding ชุดเดียวกัน

  D1 ของจริงสร้างใน Task 15 ระหว่างนี้ใส่ `database_id` เป็น placeholder ไว้ เพราะการทดสอบใช้ D1 ของ miniflare

- [ ] **Step 3: ตั้ง `tsconfig.json`** ให้มี `"paths": { "@/*": ["./src/*"] }` และ alias เดียวกันใน `vite.config.ts` กับ vitest ทั้งสอง config ส่วน `styles.css` ใส่ `@import "tailwindcss";`

- [ ] **Step 4: เขียน test ที่ fail**

```ts
// test/worker/health.test.ts
it('GET /api/health returns ok', async () => {
  const res = await SELF.fetch('https://chat.test/api/health');
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});
```

- [ ] **Step 5: รัน `npm run test:worker` ต้องได้ FAIL (404)**

- [ ] **Step 6: เพิ่ม `GET /api/health` → `{ ok: true }` ใน `src/worker/index.ts`** และตั้ง npm scripts `dev`, `build`, `test:worker`, `test:client`, `test` (รันทั้งสองชุด), `typecheck`

- [ ] **Step 7: รัน `npm test && npm run typecheck` ต้อง PASS** และ `npm run dev` ต้องเปิดหน้า React ได้ที่ localhost

- [ ] **Step 8: Commit** `chore: scaffold worker + react app with dev/prod environments`

---

### Task 2: Spike — CPU ของ PBKDF2 บน Worker แผนฟรี

> **ต้องให้ Jean ทำก่อน:**
> - รัน `npx wrangler login` ในเครื่องเอง (Claude ทำ OAuth แทนไม่ได้)
> - เช็คว่าบัญชีอยู่บนแผน Workers Free

**Files:**
- Create: `src/worker/auth/password.ts`, `test/worker/password.test.ts`, `docs/superpowers/spikes/2026-12-cpu-pbkdf2.md`
- Modify: `src/shared/limits.ts` (เพิ่ม `PBKDF2_ITERATIONS`)

**Interfaces:**
- Produces:
  - `hashPassword(password: string, iterations?: number): Promise<string>` คืนค่าในรูป `pbkdf2$<iter>$<saltB64url>$<hashB64url>` ใช้ salt 16 byte และ key 32 byte
  - `verifyPassword(password: string, stored: string): Promise<boolean>` อ่าน iterations จากค่าที่เก็บไว้ และเทียบแบบ constant-time
  - `PBKDF2_ITERATIONS: number`

- [ ] **Step 1: เขียน test ที่ fail**

```ts
it('hash then verify round-trips', async () => {
  const h = await hashPassword('correct horse', 1000);
  expect(h).toMatch(/^pbkdf2\$1000\$[\w-]+\$[\w-]+$/);
  expect(await verifyPassword('correct horse', h)).toBe(true);
  expect(await verifyPassword('wrong horse', h)).toBe(false);
});
it('same password hashes differently (salted)', async () => {
  expect(await hashPassword('abcdefgh', 1000)).not.toBe(await hashPassword('abcdefgh', 1000));
});
```

- [ ] **Step 2: รัน `npm run test:worker -- password` ต้อง FAIL**

- [ ] **Step 3: เขียน `hashPassword` / `verifyPassword`** ด้วย `crypto.subtle.importKey('raw', …, 'PBKDF2')` + `deriveBits`

- [ ] **Step 4: รัน test ต้อง PASS**

- [ ] **Step 5: เพิ่ม route ชั่วคราว `POST /api/_spike/pbkdf2?iter=N`**

  ทำงานเฉพาะตอน `env.ENVIRONMENT === 'dev'` แล้ว `npx wrangler deploy` ขึ้น dev (D1 binding ยังเป็น placeholder ได้ เพราะ route นี้ไม่ใช้ D1)

- [ ] **Step 6: วัดผล**

  - ยิงทีละ 20 ครั้งที่ `iter` = 100000, 50000, 25000, 10000
  - บันทึกว่าแต่ละระดับมี response ที่ fail ด้วย "Worker exceeded CPU time limit" (error 1102) กี่ครั้ง
  - บันทึก CPU time (median / p99) จากหน้า Metrics ของ Worker ใน dashboard
  - เลือกค่า **สูงสุดที่ไม่ fail เลยใน 20 ครั้ง** แล้วเขียนผล วันที่ และค่าที่เลือก ลงในไฟล์ spike

- [ ] **Step 7: ตั้งค่าและเก็บกวาด**

  - ตั้ง `PBKDF2_ITERATIONS` เป็นค่าที่เลือก
  - ลบ route spike ทิ้ง แล้ว deploy dev ใหม่
  - ถ้าแม้แต่ 10000 ยัง fail ให้หยุดแล้วรายงานกลับ เพื่อย้ายการ hash ไปทำใน DO ซึ่งมี CPU limit ต่างกัน (ข้อ 13)

- [ ] **Step 8: Commit** `feat: pbkdf2 password hashing with iterations from cpu spike`

---

### Task 3: กฎชื่อโปรไฟล์และ username (shared, pure)

**Files:**
- Create: `src/shared/names.ts`, `src/shared/limits.ts` (ถ้ายังไม่มี), `test/shared/names.test.ts`

**Interfaces:**
- Produces:
  - `type NameError = 'not_english' | 'length' | 'must_start_letter'`
  - `validateProfileName(raw: string): { ok: true; value: string } | { ok: false; error: NameError }` — trim และยุบช่องว่างซ้ำให้เหลือช่องเดียวก่อนตรวจ
  - `deriveUsernameBase(profileName: string): string` — รับชื่อที่ผ่านการตรวจแล้ว
  - `USERNAME_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'`
  - `randomSuffix(): string` — 6 ตัว สุ่มด้วย `crypto.getRandomValues`
  - `normalizeUsername(input: string): string` — trim และแปลงเป็นตัวเล็ก ใช้ตอนค้นหา

- [ ] **Step 1: เขียน test ที่ fail**

```ts
it.each([
  ['Jean Purin', 'Jean Purin', 'jean'],
  ['  Jean   Purin ', 'Jean Purin', 'jean'],
  ['Mary-Jane Lee', 'Mary-Jane Lee', 'mary-jane'],
  ["O'Neil", "O'Neil", 'oneil'],
  ['J', 'J', 'j'],
  ['Jean-', 'Jean-', 'jean'],
  ['A.B. Smith', 'A.B. Smith', 'ab'],
  ['Abcdefghijklmnopqrstuvwxyz Z', 'Abcdefghijklmnopqrstuvwxyz Z', 'abcdefghijklmnopqrst'],
])('accepts %j', (raw, value, base) => {
  expect(validateProfileName(raw)).toEqual({ ok: true, value });
  expect(deriveUsernameBase(value)).toBe(base);
});
it.each([
  ['จีน', 'not_english'], ['Jean2', 'not_english'], ['Jean_P', 'not_english'],
  ['', 'length'], ['   ', 'length'], ['A'.repeat(41), 'length'],
  ['-Jean', 'must_start_letter'], ["'Jean", 'must_start_letter'],
])('rejects %j with %s', (raw, error) => {
  expect(validateProfileName(raw)).toEqual({ ok: false, error });
});
it('suffix is 6 chars from the alphabet', () => {
  for (let i = 0; i < 200; i++) expect(randomSuffix()).toMatch(/^[23456789abcdefghjkmnpqrstuvwxyz]{6}$/);
});
it('normalizeUsername lowercases and trims', () => {
  expect(normalizeUsername('  Jean-K3X9PQ ')).toBe('jean-k3x9pq');
});
```

  กฎที่ test ข้างบนล็อกไว้ (ผมตัดสินเองจาก spec): ใน base ยุบ `-` ที่ซ้ำกันและตัด `-` ที่หัวและท้ายทิ้ง และตัดความยาวเหลือ 20 ตัวหลังจากตัด `'` กับ `.` ออกแล้ว

- [ ] **Step 2: รัน `npm run test:client -- names` ต้อง FAIL**
- [ ] **Step 3: เขียนฟังก์ชันใน `src/shared/names.ts`**
- [ ] **Step 4: รัน test ต้อง PASS**
- [ ] **Step 5: Commit** `feat: profile name validation and username derivation`

---

### Task 4: D1 schema + สมัคร + session + rate limit + ตรวจ Origin

**Files:**
- Create: `migrations/0001_init.sql`, `src/worker/auth/{session,ratelimit,username,origin}.ts`, `src/worker/http/auth.ts`, `test/worker/helpers.ts`, `test/worker/signup.test.ts`
- Modify: `vitest.config.worker.ts` (โหลด migration ตามวิธี `readD1Migrations` + `applyD1Migrations` ในเอกสารของ pool-workers), `src/worker/index.ts`

**Schema (`0001_init.sql`)** — ทุกเวลาเก็บเป็น epoch ms (INTEGER)
- `users(id TEXT PK, username TEXT UNIQUE NOT NULL, profile_name TEXT NOT NULL, password_hash TEXT, is_admin INTEGER NOT NULL DEFAULT 0, disabled_at INTEGER, created_at INTEGER NOT NULL)`
- `sessions(id TEXT PK /* SHA-256 hex ของ token */, user_id TEXT NOT NULL REFERENCES users(id), device_label TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, revoked_at INTEGER)`
- `login_requests(id TEXT PK, user_id TEXT, poll_secret_hash TEXT NOT NULL, device_label TEXT NOT NULL, status TEXT NOT NULL /* pending|approved|denied|claimed */, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)`
  - `user_id` เป็น NULL ได้ ในกรณีที่ username ไม่มีอยู่จริง
- `login_codes(code_hash TEXT PK, user_id TEXT NOT NULL, created_by TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER)`
- `relationships(user_a TEXT NOT NULL, user_b TEXT NOT NULL, status TEXT NOT NULL /* pending|friends|blocked */, requested_by TEXT, blocked_by TEXT, declined_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(user_a, user_b), CHECK(user_a < user_b))`
- `rooms(id TEXT PK, kind TEXT NOT NULL /* direct|group|channel */, direct_key TEXT UNIQUE, created_at INTEGER NOT NULL)`
- `room_members(room_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL /* owner|member */, notify TEXT NOT NULL DEFAULT 'all', joined_at INTEGER NOT NULL, PRIMARY KEY(room_id, user_id))`
- `rate_limits(key TEXT PK, window_start INTEGER NOT NULL, count INTEGER NOT NULL)`

**Interfaces:**
- Consumes: `validateProfileName`, `deriveUsernameBase`, `randomSuffix` (Task 3)
- Produces:
  - `createSession(env: Env, userId: string, deviceLabel: string): Promise<{ token: string; sessionId: string }>`
  - `sessionCookie(token: string): string` — `nc_session=<token>; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=34560000` (400 วัน)
  - `requireSession` — Hono middleware ที่ใส่ `c.var.user: { id, username, profileName, isAdmin, hasPassword }` และ `c.var.sessionId`
    - session ที่ไม่มี ถูก revoke หรือ user ถูกปิด → 401
    - ต่ออายุ `last_seen_at` และ cookie ใหม่ ถ้าครั้งล่าสุดเก่ากว่า 24 ชั่วโมง
  - `hit(env: Env, key: string, limit: number, windowSec: number): Promise<boolean>` — คืน `false` เมื่อเกิน ใช้ fixed window ใน `rate_limits`
  - `generateUsername(env: Env, profileName: string): Promise<string>` — สุ่ม suffix ใหม่ถ้าชนกับที่มีอยู่ ไม่เกิน 5 ครั้ง ถ้ายังชนให้ throw
  - `checkOrigin` — middleware สำหรับ method ที่ไม่ใช่ GET และ request upgrade ของ socket: ถ้า `Origin` ไม่ตรงกับ origin ของ request → 403
  - `deviceLabel(req: Request): string` — สรุปชื่อเครื่องจาก User-Agent เช่น `"iPhone · Safari"`, `"Mac · Chrome"`
- **Endpoints:**
  - `POST /api/signup {profileName}`
    - สำเร็จ → `201 {user}` พร้อม Set-Cookie
    - ชื่อไม่ผ่าน → `400 {error: NameError}`
    - เกิน rate limit → `429`
  - `GET /api/me` → `{user}`
  - `PATCH /api/me {profileName}`
  - `POST /api/logout`
- **ค่าคงที่ใน `limits.ts`:** `SIGNUP_PER_IP = { limit: 5, windowSec: 3600 }`

- [ ] **Step 1: เขียน test ที่ fail (`signup.test.ts`)**

```ts
it('signup creates user with derived username and sets session cookie', async () => {
  const res = await post('/api/signup', { profileName: 'Jean Purin' });
  expect(res.status).toBe(201);
  const { user } = await res.json();
  expect(user.username).toMatch(/^jean-[23456789abcdefghjkmnpqrstuvwxyz]{6}$/);
  expect(user.profileName).toBe('Jean Purin');
  expect(user.hasPassword).toBe(false);
  expect(res.headers.get('set-cookie')).toMatch(/nc_session=.+HttpOnly; Secure; SameSite=Lax/);
});
it('two people named Jean get different usernames', async () => { /* signup x2 → usernames differ, both start with "jean-" */ });
it('rejects Thai profile name', async () => { /* 400 { error: 'not_english' } */ });
it('GET /api/me without cookie is 401, with cookie returns user', async () => {});
it('PATCH /api/me changes profileName but not username', async () => {});
it('logout revokes the session (next /api/me is 401)', async () => {});
it('POST without matching Origin is 403', async () => {});
it('6th signup from same IP within an hour is 429', async () => { /* CF-Connecting-IP header */ });
```

  `test/worker/helpers.ts` มี `post(path, body, cookie?)` ที่ใส่ `Origin: https://chat.test` ให้เอง และมี `signup(name): Promise<{ cookie: string; user: Me }>`

- [ ] **Step 2: รัน `npm run test:worker -- signup` ต้อง FAIL**
- [ ] **Step 3: เขียน migration, `session.ts`, `ratelimit.ts`, `username.ts`, `origin.ts` และ `http/auth.ts`** — เก็บ token แบบสุ่ม 32 byte (base64url) ใน cookie แต่ใน D1 เก็บแค่ SHA-256 ของมัน
- [ ] **Step 4: รัน test ต้อง PASS**
- [ ] **Step 5: Commit** `feat: d1 schema, signup with generated username, cookie sessions`

---

### Task 5: ตั้งรหัสผ่าน + เข้าด้วยรหัสผ่าน

**Files:**
- Modify: `src/worker/http/auth.ts`
- Create: `src/worker/http/login.ts`, `test/worker/password-login.test.ts`

**Interfaces:**
- Consumes: `hashPassword`, `verifyPassword`, `PBKDF2_ITERATIONS` (Task 2), `createSession`, `hit` (Task 4)
- Produces:
  - `POST /api/me/password {password, logoutOthers: boolean}` → `204` ถ้าสั้นกว่า 8 ตัว → `400 {error:'too_short'}` ถ้า `logoutOthers` เป็นจริง ให้ revoke session อื่นของคนนี้ทั้งหมดใน D1 ส่วนการตัด socket ที่เปิดค้างอยู่ Task 6 จะเพิ่มเอง
  - `POST /api/login/password {username, password}`
    - สำเร็จ → `200 {user}` พร้อม Set-Cookie
    - ผิด ไม่มี username นี้ หรือยังไม่ได้ตั้งรหัสผ่าน → `401 {error:'invalid'}` เหมือนกันทุกกรณี
- **ค่าคงที่:** `PASSWORD_PER_USERNAME = { limit: 10, windowSec: 900 }`, `PASSWORD_PER_IP = { limit: 30, windowSec: 900 }`

- [ ] **Step 1: เขียน test ที่ fail**

```ts
it('set password then log in from a new device', async () => {
  const { cookie, user } = await signup('Jean Purin');
  expect((await post('/api/me/password', { password: 'longenough', logoutOthers: false }, cookie)).status).toBe(204);
  const res = await post('/api/login/password', { username: user.username.toUpperCase(), password: 'longenough' });
  expect(res.status).toBe(200);
  expect(res.headers.get('set-cookie')).toContain('nc_session=');
});
it('short password is rejected', async () => { /* 'short' → 400 too_short */ });
it('wrong password, unknown user, and no-password user all return identical 401', async () => {
  // เทียบ status และ body ของทั้งสามกรณีว่าเท่ากัน
});
it('11th wrong attempt for a username within 15 min is 429', async () => {});
it('logoutOthers revokes other sessions but keeps current', async () => {});
```

- [ ] **Step 2: รันต้อง FAIL** · **Step 3: เขียนโค้ด** · **Step 4: รันต้อง PASS**

  กรณี username ไม่มีอยู่จริง ให้ยังรัน `verifyPassword` กับ hash ปลอมหนึ่งครั้ง เพื่อให้เวลาตอบใกล้เคียงกับกรณีที่มีบัญชีจริง

- [ ] **Step 5: Commit** `feat: optional password and password login`

---

### Task 6: UserHub DO + socket + session ที่ผูกกับเครื่อง

**Files:**
- Create: `src/shared/protocol.ts`, `src/worker/do/userhub.ts`, `src/worker/http/socket.ts`, `src/worker/http/sessions.ts`, `test/worker/userhub.test.ts`
- Modify: `src/worker/http/auth.ts` (logout และ logoutOthers ของ Task 5 ต้องเรียก `kickSessions` ด้วย)

**Interfaces:**
- Produces (`protocol.ts`, ใช้ร่วมกันทุก task หลังจากนี้):

```ts
export type Entity = { kind: 'link' | 'mention' | 'bold'; offset: number; length: number; url?: string; userId?: string };
export interface Message {
  id: string; roomId: string; seq: number; senderId: string;
  type: 'text' | 'attachment' | 'system';
  text: string | null; entities: Entity[]; attachmentIds: string[];
  replyToId: string | null; forwardedFrom: string | null; threadId: string | null;
  flags: number; linkPreview: null; createdAt: number; editedAt: number | null; deletedAt: number | null;
}
export type RoomEvent =
  | { cursor: number; kind: 'message.created'; message: Message }
  | { cursor: number; kind: 'message.edited'; id: string; text: string; entities: Entity[]; editedAt: number }
  | { cursor: number; kind: 'message.deleted'; id: string; deletedAt: number }
  | { cursor: number; kind: 'member.read'; userId: string; seq: number }
  | { cursor: number; kind: 'member.delivered'; userId: string; seq: number };
export type ClientMsg =
  | { t: 'hello'; cursors: Record<string, number> }
  | { t: 'send'; roomId: string; id: string; text: string; replyToId?: string }
  | { t: 'edit'; roomId: string; id: string; text: string }
  | { t: 'unsend'; roomId: string; id: string }
  | { t: 'read'; roomId: string; seq: number }
  | { t: 'delivered'; roomId: string; seq: number }
  | { t: 'typing'; roomId: string }
  | { t: 'presence'; visible: boolean; roomId: string | null }
  | { t: 'login.decide'; requestId: string; approve: boolean };
export type ServerMsg =
  | { t: 'ack'; id: string; seq: number; createdAt: number }
  | { t: 'nack'; id: string; reason: 'not_allowed' | 'too_long' | 'not_found' | 'invalid' }
  | { t: 'events'; roomId: string; events: RoomEvent[] }
  | { t: 'reset'; roomId: string }
  | { t: 'typing'; roomId: string; userId: string }
  | { t: 'online'; userId: string; online: boolean }
  | { t: 'login.request'; requestId: string; deviceLabel: string; expiresAt: number }
  | { t: 'rooms.changed' } | { t: 'friends.changed' };
```

  `seq` ของข้อความเท่ากับ `cursor` ของ event `message.created` ของข้อความนั้น (ใช้ตัวนับเดียวกันต่อห้อง)

- **`class UserHub extends DurableObject<Env>`** (ชื่อ instance = `idFromName(userId)`):
  - `fetch(req)` — รับ WebSocket upgrade ที่ Worker ตรวจ session แล้ว และส่ง header `X-User-Id`, `X-Session-Id`, `X-Device-Label` มาให้
    - ใช้ `ctx.acceptWebSocket(ws)` และ `serializeAttachment({ sessionId, deviceLabel, visible: false, roomId: null, beatAt })`
    - ตั้ง `setWebSocketAutoResponse` สำหรับ `"ping"` → `"pong"`
  - `webSocketMessage(ws, data)` — parse เป็น `ClientMsg` ถ้า parse ไม่ได้ให้ปิด socket ด้วย code 1008
    - `presence` → อัปเดต attachment
    - ข้อความชนิดอื่นจะถูกส่งต่อใน Task 7, 9, 10, 11
  - `deliver(msg: ServerMsg): Promise<void>` — ส่งไปทุก socket ของคนนี้
  - `isOnline(): Promise<boolean>` — มี socket เปิดอยู่อย่างน้อยหนึ่งตัว
  - `kickSessions(sessionIds: string[]): Promise<void>` — ปิด socket ของ session เหล่านั้นด้วย code 4001
  - online/offline: ตอนจำนวน socket เปลี่ยนจาก 0 เป็น 1 หรือจาก 1 เป็น 0 ให้ query เพื่อนจาก D1 แล้วเรียก `deliver({t:'online', …})` ที่ UserHub ของเพื่อนแต่ละคน
- **Endpoints:**
  - `GET /api/socket` (upgrade) — requireSession + checkOrigin
  - `GET /api/sessions` → `[{id, deviceLabel, lastSeenAt, current}]`
  - `DELETE /api/sessions/:id` → revoke และ kick (ทำได้เฉพาะ session ของตัวเอง)

- [ ] **Step 1: เขียน test ที่ fail**

```ts
it('socket upgrade requires a session', async () => { /* no cookie → 401 */ });
it('deliver reaches every open socket of the user', async () => {
  // signup → เปิด socket 2 ตัวด้วย cookie เดียวกัน → stub.deliver({t:'rooms.changed'}) → ทั้งสองได้รับ
});
it('revoking a session closes its socket with 4001', async () => {});
it('logout from device A does not close device B socket', async () => {});
it('invalid JSON closes the socket with 1008', async () => {});
```

  `helpers.openSocket(cookie)` คืน `{ ws, next(): Promise<ServerMsg> }` สร้างจาก `SELF.fetch(..., { headers: { Upgrade: 'websocket', Origin } })` แล้วเรียก `res.webSocket.accept()`

- [ ] **Step 2: FAIL** · **Step 3: เขียนโค้ด** · **Step 4: PASS**
- [ ] **Step 5: Commit** `feat: userhub durable object with per-device sockets`

---

### Task 7: เข้าจากเครื่องใหม่ (ขออนุญาต / โค้ด admin) + สคริปต์ admin + ปิดบัญชี

**Files:**
- Modify: `src/worker/http/login.ts`, `src/worker/do/userhub.ts`
- Create: `src/worker/http/admin.ts`, `scripts/make-admin.sh`, `test/worker/login-request.test.ts`, `test/worker/admin.test.ts`

**Interfaces:**
- Consumes: `UserHub.deliver`, `createSession`, `hit`
- Produces:
  - `POST /api/login/request {username}` → `202 {requestId, pollSecret, expiresAt}` **รูปแบบเหมือนกันเสมอ** ไม่ว่า username จะมีอยู่จริงหรือไม่
    - ถ้ามีอยู่จริง ให้ส่ง `{t:'login.request', requestId, deviceLabel, expiresAt}` ไปที่ UserHub ของคนนั้น
    - คำขอหมดอายุใน 5 นาที
  - `GET /api/login/request/:id?secret=…` → `{status: 'pending' | 'approved' | 'denied' | 'expired'}`
    - ครั้งแรกที่ status เป็น `approved` ให้แนบ Set-Cookie แล้วเปลี่ยน status เป็น `claimed` ถ้าเรียกซ้ำหลังจากนั้นจะได้ `expired`
  - `ClientMsg {t:'login.decide'}` ใน UserHub → อัปเดต `login_requests` เฉพาะคำขอที่ `user_id` ตรงกับเจ้าของ hub เท่านั้น
  - `POST /api/login/code {username, code}` → `200 {user}` พร้อม Set-Cookie ถ้าโค้ดผิดหรือหมดอายุ → `401 {error:'invalid'}`
  - `POST /api/admin/login-codes {username}` (admin) → `{code, expiresAt}` เป็นเลข 8 หลัก อายุ 15 นาที ใช้ได้ครั้งเดียว และเก็บเป็น hash
  - `POST /api/admin/users/:id/disable` (admin) → ตั้ง `disabled_at`, revoke ทุก session และ kick
  - `scripts/make-admin.sh <username> [--env production]` — `wrangler d1 execute … --remote --command "UPDATE users SET is_admin=1 WHERE username=?"`
- **ค่าคงที่:** `LOGIN_REQUEST_PER_USERNAME = { limit: 3, windowSec: 600 }`, `LOGIN_REQUEST_PER_IP = { limit: 10, windowSec: 600 }`, `LOGIN_CODE_PER_IP = { limit: 10, windowSec: 900 }`

- [ ] **Step 1: เขียน test ที่ fail**

```ts
it('new device gets in after the old device approves', async () => {
  // A signup + openSocket → B POST /api/login/request {username}
  // → A ได้ login.request → A ส่ง login.decide approve
  // → B poll ได้ approved + cookie → B /api/me เป็นบัญชีเดียวกับ A
});
it('denied request never yields a cookie', async () => {});
it('unknown username returns the same 202 shape and stays pending until expired', async () => {});
it('a hub cannot approve a request for another user', async () => {});
it('approved request can be claimed only once', async () => {});
it('admin code logs in once; reuse is 401', async () => {});
it('non-admin cannot create login codes (403)', async () => {});
it('disabled user: sessions revoked, socket closed, cannot sign in again', async () => {});
```

- [ ] **Step 2: FAIL** · **Step 3: เขียนโค้ด** · **Step 4: PASS**
- [ ] **Step 5: Commit** `feat: device approval login, admin login codes, disable accounts`

---

### Task 8: ระบบเพื่อน + สร้างห้อง direct

**Files:**
- Create: `src/worker/friends/service.ts`, `src/worker/http/friends.ts`, `test/worker/friends.test.ts`
- Modify: `src/worker/http/admin.ts` (เพิ่มการลบบัญชี)
- Modify: `src/worker/do/chatroom.ts` (เพิ่ม `init` และ `setCanSend`)

**Interfaces:**
- Consumes: `normalizeUsername` (Task 3), `hit` (Task 4), `UserHub.deliver` (Task 6)
- Produces:
  - `ChatRoom.init(roomId: string, members: { userId: string; role: 'owner' | 'member' }[]): Promise<void>` — ถ้าเรียกซ้ำจะไม่มีผลเพิ่ม
  - `ChatRoom.setCanSend(userId: string, canSend: boolean): Promise<void>`
  - **Endpoints:**
    - `POST /api/friends/requests {username}` → `202 {}` เสมอ ไม่ว่าจะเป็นกรณีไหน ได้แก่ ไม่มี username นี้, เป็นตัวเอง, ถูกบล็อก หรือเป็นเพื่อนกันอยู่แล้ว
      - ถ้าอีกฝั่งเคยส่งคำขอมาหาเราอยู่แล้ว ถือว่ารับทันที
    - `GET /api/friends` → `{ friends: Peer[]; incoming: Peer[]; outgoing: Peer[]; blocked: Peer[] }`
      - `Peer = { userId, username, profileName, online: boolean, roomId: string | null }`
    - `POST /api/friends/:userId/accept` → สร้างห้อง `direct` (`direct_key = "<a>:<b>"`) และ room_members ทั้งสองคนเป็น `member` แล้วเรียก `ChatRoom.init`
      - ถ้าเคยมีห้องอยู่แล้ว ให้ใช้ห้องเดิมแล้วเรียก `setCanSend(true)` ให้ทั้งสองคน
    - `POST /api/friends/:userId/decline` → ลบคำขอทิ้ง ฝั่งที่ส่งยังเห็นคำขอเป็น "ส่งแล้ว" ต่อไป (ข้อ 7.1)
      - ทำโดยเก็บ row ไว้ใน `relationships` ด้วยสถานะ `pending` เหมือนเดิม แล้วตั้ง `declined_at`
      - ฝั่งที่ถูกขอจะไม่เห็นคำขอนั้นอีก
    - `POST /api/friends/:userId/block` · `DELETE /api/friends/:userId/block` · `DELETE /api/friends/:userId` (ลบเพื่อน)
      - ทั้งบล็อกและลบเพื่อน → `setCanSend(false)` ให้ทั้งสองคนในห้องเดิม แต่ห้องยังอยู่ให้อ่าน
  - ทุกการเปลี่ยนแปลงส่ง `{t:'friends.changed'}` ไปที่ทั้งสองคน และส่ง `{t:'rooms.changed'}` เมื่อห้องถูกสร้าง
  - `DELETE /api/admin/users/:id` (admin, ย้ายมาจาก Task 7 เพราะต้องใช้ `setCanSend`) → ลบ sessions พร้อม kick, ลบ relationships และ room_members ของคนนั้น แล้วเรียก `ChatRoom.setCanSend(userId, false)` ในทุกห้องที่เขาเคยอยู่
    - ข้อความเก่าของเขายังอยู่ และ UI แสดงชื่อผู้ส่งเป็น "บัญชีที่ถูกลบ" (ผมตัดสินเอง เพราะ spec ระบุแค่เรื่องลบไฟล์ ซึ่งอยู่ในแผน 2)
- **ค่าคงที่:** `FRIEND_REQUEST_PER_USER = { limit: 20, windowSec: 3600 }`

- [ ] **Step 1: เขียน test ที่ fail**

```ts
it('request → accept creates exactly one direct room for the pair', async () => {});
it('mutual requests auto-accept', async () => {});
it('unknown username, self, and existing friend all return identical 202 {}', async () => {});
it('declined request still shows as outgoing for the requester and disappears for the recipient', async () => {});
it('blocked user cannot send a new request (still 202, nothing stored)', async () => {});
it('unfriend keeps the room but sets canSend false for both', async () => {});
it('re-friending reuses the same room', async () => {});
it('21st request in an hour is 429', async () => {});
it('admin delete: user gone, sessions closed, rooms stay readable, canSend false', async () => {});
```

- [ ] **Step 2: FAIL** · **Step 3: เขียนโค้ด** · **Step 4: PASS**
- [ ] **Step 5: Commit** `feat: friend requests, block, unfriend and direct rooms`

---

### Task 9: ChatRoom — ส่งข้อความ (idempotent + seq) + fan-out

**Files:**
- Modify: `src/worker/do/chatroom.ts`, `src/worker/do/userhub.ts` (ส่งต่อ `send`)
- Create: `test/worker/chatroom-send.test.ts`

**SQL ใน ChatRoom** (สร้างตอน constructor ด้วย `CREATE TABLE IF NOT EXISTS`)
- `meta(key TEXT PK, value TEXT)` — เก็บ `room_id` และ `next_cursor`
- `members(user_id TEXT PK, role TEXT, can_send INTEGER, last_read_seq INTEGER DEFAULT 0, last_delivered_seq INTEGER DEFAULT 0)`
- `messages(id TEXT PK, seq INTEGER UNIQUE NOT NULL, sender_id TEXT, type TEXT, text TEXT, entities TEXT, attachment_ids TEXT, reply_to_id TEXT, forwarded_from TEXT, thread_id TEXT, flags INTEGER DEFAULT 0, link_preview TEXT, created_at INTEGER, edited_at INTEGER, deleted_at INTEGER)`
- `events(cursor INTEGER PK, kind TEXT NOT NULL, payload TEXT NOT NULL)`

**Interfaces:**
- Consumes: `ChatRoom.init/setCanSend` (Task 8), `UserHub.deliver` (Task 6), `protocol.ts`
- Produces:
  - `ChatRoom.send(userId: string, input: { id: string; text: string; replyToId?: string }): Promise<{ ok: true; seq: number; createdAt: number } | { ok: false; reason: 'not_allowed' | 'too_long' | 'invalid' | 'not_found' }>`
    - ถ้าได้ `id` ที่มีอยู่แล้วจากผู้ส่งคนเดิม → คืน seq และ createdAt เดิม ไม่สร้าง event ใหม่
    - คนที่ไม่ใช่สมาชิกหรือ `can_send = 0` → `not_allowed`
    - `text` ที่ trim แล้วว่าง หรือ id ไม่ใช่ UUID → `invalid`
    - ยาวเกิน 4000 → `too_long`
    - `replyToId` ที่ไม่มีในห้อง → `not_found`
  - หลังบันทึกสำเร็จ → `ctx.waitUntil` fan-out `{t:'events', roomId, events:[created]}` ไปที่ UserHub ของสมาชิกทุกคน
  - UserHub รับ `ClientMsg send` → เรียก `ChatRoom.send` → ส่ง `ack` หรือ `nack` กลับไปที่ socket ที่ส่งมา

- [ ] **Step 1: เขียน test ที่ fail**

```ts
it('send assigns increasing seq and fans out to both members', async () => {});
it('resending the same id returns the same seq and creates no second event', async () => {
  const a = await room.send(jean, { id, text: 'hi' });
  const b = await room.send(jean, { id, text: 'hi' });
  expect(b).toEqual(a);
  expect(await countEvents(room)).toBe(1);
});
it('blocked or unfriended member gets not_allowed and nothing is stored', async () => {});
it('non-member gets not_allowed', async () => {});
it('4001-char text is too_long; whitespace-only is invalid', async () => {});
it('reply to a missing message is not_found', async () => {});
it('end-to-end over sockets: A sends, A gets ack, B gets events with same seq', async () => {});
```

- [ ] **Step 2: FAIL** · **Step 3: เขียนโค้ด** · **Step 4: PASS**
- [ ] **Step 5: Commit** `feat: chatroom send with per-room cursor, idempotency and fan-out`

---

### Task 10: แก้ไข + ยกเลิกส่ง

**Files:**
- Modify: `src/worker/do/chatroom.ts`, `src/worker/do/userhub.ts`
- Create: `test/worker/chatroom-edit.test.ts`

**Interfaces:**
- Produces:
  - `ChatRoom.edit(userId, id, text): Promise<{ ok: true } | { ok: false; reason: 'not_allowed' | 'not_found' | 'too_long' | 'invalid' }>`
    - แก้ได้เฉพาะข้อความของตัวเองที่ยังไม่ถูกยกเลิก ตั้ง `edited_at` แล้วเพิ่ม event `message.edited`
  - `ChatRoom.unsend(userId, id): Promise<{ ok: true } | { ok: false; reason: 'not_allowed' | 'not_found' }>`
    - ล้าง `text`, `entities` และ `attachment_ids` เป็น null หรือ `[]` ตั้ง `deleted_at` แล้วเพิ่ม event `message.deleted`
    - ทุก event `message.created` ของ id นั้นที่เก็บไว้ใน `events.payload` ต้องถูกล้างเนื้อหาด้วย ไม่ให้เหลือข้อความเดิมอยู่ใน event log
    - ถ้ายกเลิกซ้ำ → `ok` โดยไม่สร้าง event ใหม่
  - UserHub ส่งต่อ `edit` และ `unsend` แล้วตอบผลเป็น `ack` (ใช้ seq ของข้อความเดิม) หรือ `nack`

- [ ] **Step 1: เขียน test ที่ fail**

```ts
it('edit updates text and emits message.edited', async () => {});
it('cannot edit or unsend someone else\'s message', async () => {});
it('cannot edit an unsent message (not_found)', async () => {});
it('unsend scrubs content from messages AND from the stored created event', async () => {
  // หลัง unsend: SELECT payload FROM events ทุกแถวต้องไม่มีข้อความเดิม
});
it('unsend twice is ok and emits one deleted event', async () => {});
```

- [ ] **Step 2: FAIL** · **Step 3: เขียนโค้ด** · **Step 4: PASS**
- [ ] **Step 5: Commit** `feat: edit and unsend with content scrubbing`

---

### Task 11: Sync + ประวัติ + สถานะอ่าน / ถึงแล้ว + กำลังพิมพ์ + รายการห้อง

**Files:**
- Modify: `src/worker/do/chatroom.ts`, `src/worker/do/userhub.ts`
- Create: `src/worker/http/rooms.ts`, `test/worker/sync.test.ts`, `test/worker/rooms.test.ts`

**Interfaces:**
- Produces:
  - `ChatRoom.eventsSince(userId, cursor: number): Promise<{ reset: true } | { reset: false; events: RoomEvent[] }>`
    - ตกหล่นเกิน 500 event → `reset: true`
    - คนที่ไม่ใช่สมาชิก → throw
  - `ChatRoom.history(userId, q: { before?: number; around?: number; limit?: number }): Promise<Message[]>`
    - limit ค่าเริ่มต้น 50 สูงสุด 100 เรียงตาม seq จากน้อยไปมาก
    - `around` คืนข้อความครึ่งหนึ่งก่อนและครึ่งหนึ่งหลัง seq นั้น
  - `ChatRoom.mark(userId, kind: 'read' | 'delivered', seq: number): Promise<void>` — ค่าเดินหน้าได้อย่างเดียว ถ้าได้ค่าที่เท่าเดิมหรือน้อยกว่าจะไม่ทำอะไร ถ้าเดินหน้าจริงจะเพิ่ม event `member.read` หรือ `member.delivered` และ fan-out
  - `ChatRoom.typing(userId): Promise<void>` — fan-out `{t:'typing'}` ไปที่สมาชิกคนอื่น ไม่บันทึก
  - `ChatRoom.summary(userId): Promise<{ lastCursor: number; lastMessage: Message | null; unread: number; members: { userId: string; lastReadSeq: number; lastDeliveredSeq: number; canSend: boolean }[] }>` — `unread` นับเฉพาะข้อความของคนอื่นที่ยังไม่ถูกยกเลิก และมี seq มากกว่า `last_read_seq` ของเรา
  - **UserHub:**
    - `hello` → เรียก `eventsSince` ทุกห้องใน `cursors` แล้วส่ง `events` หรือ `reset` กลับไปที่ socket นั้น
    - `read` / `delivered` / `typing` → ส่งต่อไปที่ ChatRoom
  - **Endpoints:**
    - `GET /api/rooms` → `RoomSummary[]` ได้แก่ `{ id, kind, peer: Peer | null, lastCursor, lastMessage, unread, canSend, members }` เรียงตาม `lastMessage.createdAt` จากใหม่ไปเก่า
    - `GET /api/rooms/:id/messages?before=&around=&limit=` → `Message[]` ถ้าไม่ใช่สมาชิก → 404

- [ ] **Step 1: เขียน test ที่ fail**

```ts
it('device that was offline gets edits and unsends since its cursor (no stale text)', async () => {
  // B จำ cursor ไว้ → A ส่ง 3 ข้อความ, แก้ข้อความที่ 1, ยกเลิกข้อความที่ 2
  // → B hello {cursors} → events สุดท้ายสะท้อนสถานะที่แก้แล้ว และ payload ไม่มีข้อความที่ 2
});
it('gap over 500 events returns reset', async () => {});
it('history before/around returns ordered pages of at most limit', async () => {});
it('read cursor only moves forward and fans out member.read', async () => {});
it('unread counts only others\' live messages after my read cursor', async () => {});
it('typing reaches the other member only and is not stored', async () => {});
it('GET /api/rooms lists my rooms with peer and unread; non-member history is 404', async () => {});
```

- [ ] **Step 2: FAIL** · **Step 3: เขียนโค้ด** · **Step 4: PASS**
- [ ] **Step 5: Commit** `feat: cursor sync, history pages, read and delivered cursors, typing`

---

### Task 12: แกนฝั่ง client — api, socket, store

**Files:**
- Create: `src/client/api.ts`, `src/client/socket.ts`, `src/client/store.ts`, `test/client/store.test.ts`, `test/client/socket.test.ts`

**Interfaces:**
- Consumes: `protocol.ts` (Task 6) และ endpoint ทั้งหมดของ Task 4, 5, 7, 8 และ 11
- Produces:
  - `api` — ฟังก์ชันหนึ่งตัวต่อหนึ่ง endpoint เช่น `api.signup(profileName)`, `api.me()`, `api.rooms()`, `api.history(roomId, q)`, `api.friends()`, `api.requestFriend(username)` …
    - ทุกตัว throw `ApiError { status, error? }` เมื่อ status ไม่ใช่ 2xx
  - `type LocalMessage = Message & { status: 'sending' | 'sent' | 'failed' }`
  - `interface RoomState { messages: Map<string, LocalMessage>; order: string[]; cursor: number; members: Record<string, { lastReadSeq: number; lastDeliveredSeq: number }> }`
  - `applyEvents(state: RoomState, events: RoomEvent[]): RoomState` — pure และ idempotent
    - event ที่ `cursor <= state.cursor` ข้ามไป
    - `message.created` ที่ id ตรงกับข้อความ `sending` ในเครื่อง → แทนที่ข้อความนั้นและเปลี่ยนเป็น `sent`
    - `message.deleted` → ข้อความกลายเป็น tombstone ที่ไม่มีเนื้อหา
  - `addPending(state, msg: { id; roomId; senderId; text; replyToId? }): RoomState`
  - `class ChatSocket`
    - `constructor(url, handlers: { onMessage(m: ServerMsg): void; onStatus(s: 'connecting' | 'open' | 'closed'): void }, opts?: { backoffMs?: number[] })`
    - `send(m: ClientMsg): void`
    - `sendChat(m: Extract<ClientMsg, { t: 'send' }>): void` — เก็บไว้ในคิว pending จนกว่าจะได้ `ack` หรือ `nack` ที่ id ตรงกัน
    - หลัง reconnect: ส่ง `hello` ก่อน แล้วส่งข้อความใน pending ทั้งหมดซ้ำด้วย **id เดิม**
    - ไม่ได้ ack ภายใน 10 วินาที → ถือว่า `failed` แจ้งผ่าน handler และ UI แสดงปุ่ม "ส่งอีกครั้ง"
    - backoff ค่าเริ่มต้น `[500, 1000, 2000, 5000, 10000]`
    - ส่ง `"ping"` ทุก 25 วินาที และส่ง `presence` เมื่อเกิด `visibilitychange` และเมื่อเปลี่ยนห้อง

- [ ] **Step 1: เขียน test ที่ fail**

```ts
// store.test.ts
it('applying the same events twice yields the same state', () => {});
it('created event replaces the pending local message with the same id (no duplicate)', () => {});
it('edit then delete leaves a tombstone with no text', () => {});
it('events at or below the current cursor are ignored', () => {});
// socket.test.ts (fake WebSocket)
it('after reconnect sends hello first, then resends pending with the same ids', () => {});
it('ack removes from pending; nack marks failed', () => {});
it('no ack within 10s marks failed', () => { /* fake timers */ });
```

- [ ] **Step 2: FAIL** · **Step 3: เขียนโค้ด** · **Step 4: PASS**
- [ ] **Step 5: Commit** `feat: client api, reconnecting socket with pending resend, event store`

---

### Task 13: UI เรียบ ๆ — สมัคร, มีบัญชีอยู่แล้ว, ป๊อปอัปอนุญาตเครื่องใหม่

> UI ในแผนนี้เป็น Tailwind ธรรมดาที่ใช้ทดสอบ ยังไม่ใช้ Liquid Glass ซึ่งมาในแผน 3 แต่ต้องใช้ทุกพฤติกรรมและข้อความตาม spec ข้อ 7.1 และ 7.7

**Files:**
- Create: `src/client/screens/Start.tsx`, `src/client/screens/HaveAccount.tsx`, `src/client/components/LoginApprovalDialog.tsx`
- Modify: `src/client/App.tsx` (routing ตามสถานะ `me`)

**Interfaces:**
- Consumes: `api`, `ChatSocket`, `validateProfileName` (ตรวจทันทีระหว่างพิมพ์)

- [ ] **Step 1: Start**
  - ช่อง "ชื่อโปรไฟล์" ที่ตรวจทันทีระหว่างพิมพ์ ถ้าเป็น `not_english` ให้แสดงข้อความ "ใช้ได้เฉพาะตัวอักษรภาษาอังกฤษ"
  - ปุ่มสมัคร
  - หลังสมัครสำเร็จ แสดง username ตัวใหญ่ พร้อมปุ่มคัดลอก (lucide `Copy`) และบรรทัด "ต้องใช้ username นี้ตอนเข้าจากเครื่องอื่น" กับ "ตั้งรหัสผ่านไว้ เผื่อเครื่องหายจะได้กลับเข้ามาได้"
  - มีลิงก์ "มีบัญชีอยู่แล้ว"

- [ ] **Step 2: HaveAccount**
  - ช่อง username แล้วเลือกได้สองทาง: "ใส่รหัสผ่าน" หรือ "ขออนุญาตจากเครื่องเดิม"
  - **หน้ารออนุญาต:** poll `GET /api/login/request/:id` ทุก 2 วินาที จนกว่าจะเปลี่ยนสถานะหรือหมดอายุ หน้านี้มีช่อง "โค้ดจาก admin" ด้วย

- [ ] **Step 3: LoginApprovalDialog** — เมื่อได้ `login.request` ให้แสดง "มีเครื่องขอเข้า: <deviceLabel> — อนุญาตไหม" พร้อมปุ่มอนุญาตและปฏิเสธ (ส่ง `login.decide`) และปิดเองเมื่อหมดเวลา

- [ ] **Step 4: ตรวจด้วยมือบน `npm run dev`** สองหน้าต่าง (ปกติกับ incognito)
  - สมัคร "Jean Purin" ได้ `jean-xxxxxx`
  - พิมพ์ "จีน" แล้วเห็นข้อความเตือน
  - เข้าจากหน้าต่างที่สองด้วยการขออนุญาต แล้วกดอนุญาตจากหน้าต่างแรก ต้องเข้าได้

- [ ] **Step 5: Commit** `feat: plain ui for signup, sign-in and device approval`

---

### Task 14: UI เรียบ ๆ — เพื่อน, รายการห้อง, ห้องแชท, ตั้งค่า

**Files:**
- Create: `src/client/screens/{Friends,Rooms,Room,Settings}.tsx`, `src/client/components/{MessageItem,Composer}.tsx`

**Interfaces:**
- Consumes: `api`, `ChatSocket`, `applyEvents`, `addPending` (Task 12)

- [ ] **Step 1: Friends**
  - รายชื่อเพื่อนพร้อมจุดออนไลน์
  - เพิ่มเพื่อนด้วยช่อง username หลังส่งให้แสดง "ส่งคำขอแล้ว" เสมอ และปุ่มคัดลอก "ลิงก์ของฉัน" (`/add/<username>`)
  - คำขอที่ได้รับ (รับ / ปฏิเสธ / บล็อก), คำขอที่ส่งแล้ว และรายชื่อที่บล็อกไว้ (ยกเลิกการบล็อกได้)
  - route `/add/:username`
    - ถ้ามี session → ส่งคำขอแล้วพาไปหน้าเพื่อน
    - ถ้ายังไม่มี → พาไป Start แล้วส่งคำขอให้ต่อเองหลังสมัครเสร็จ

- [ ] **Step 2: Rooms** — รายการห้องจาก `api.rooms()` แสดงชื่อ peer, ข้อความล่าสุด และตัวเลขยังไม่อ่าน รีเฟรชเมื่อได้ `rooms.changed`

- [ ] **Step 3: Room**
  - **ข้อความ:** โหลด `history` หน้าละ 50 และโหลดย้อนหลังเมื่อเลื่อนขึ้นถึงบนสุด, มีตัวคั่นวันที่, เส้น "ข้อความใหม่" และตอนเปิดห้องให้เลื่อนไปที่เส้นนั้น
  - **สถานะข้อความของเรา:** กำลังส่ง / ส่งแล้ว / ถึงแล้ว / อ่านแล้ว คำนวณจาก cursor ของอีกฝั่ง
  - **ป้ายต่าง ๆ:** "(แก้ไขแล้ว)" และ "ยกเลิกข้อความแล้ว"
  - **เมนูกดค้าง (หรือคลิกขวา):** ตอบกลับ, แก้ไข, ยกเลิกส่ง (สองอย่างหลังเฉพาะข้อความของตัวเอง) และคัดลอก
  - **ตอบกลับ:** แถบตอบกลับเหนือช่องพิมพ์ และกดที่ข้อความต้นทางแบบย่อแล้วกระโดดไปข้อความต้นทางได้ (`history({around})` ถ้ายังไม่มีในเครื่อง)
  - **อ่านแล้ว:** ส่ง `read` เป็นชุดเมื่อข้อความเข้ามาในจอขณะที่หน้าแอปอยู่บนจอ ส่วน `delivered` ส่งเมื่อได้รับ events
  - **กำลังพิมพ์:** ส่ง `typing` ไม่เกินหนึ่งครั้งทุก 3 วินาที และแสดง "กำลังพิมพ์…" นาน 5 วินาที
  - **ส่งไม่ได้:** ถ้า `canSend = false` ช่องพิมพ์ปิด และแสดงว่า "ส่งข้อความไม่ได้"
  - **เตือนให้ตั้งรหัสผ่าน:** ถ้า `hasPassword = false` ให้แสดงแถบเตือนหนึ่งครั้งหลังได้รับข้อความแรกว่า "ตั้งรหัสผ่านไว้ แชทนี้จะได้ไม่หายถ้าเปลี่ยนเครื่อง" กดปิดได้ และจำว่าปิดแล้วใน `localStorage`

- [ ] **Step 4: Settings**
  - ชื่อโปรไฟล์ แก้ได้ภายใต้กฎเดิม และแสดง username พร้อมปุ่มคัดลอก
  - ตั้งหรือเปลี่ยนรหัสผ่าน พร้อมตัวเลือก "ออกจากระบบเครื่องอื่นทั้งหมด" และแถบเตือนถ้ายังไม่ได้ตั้ง
  - รายการอุปกรณ์ พร้อมปุ่มออกจากระบบรายเครื่อง และปุ่มออกจากระบบของเครื่องนี้
  - **เฉพาะ admin:** ออกโค้ดเข้าครั้งเดียวให้ username, ปิดบัญชี และลบบัญชี

- [ ] **Step 5: ตรวจด้วยมือสองหน้าต่าง**
  - แอดเพื่อนกันแล้วคุยได้ และลำดับข้อความตรงกันทั้งสองฝั่ง
  - แก้ไขและยกเลิกส่ง แล้วอีกฝั่งเห็นผลทันที
  - ปิดเน็ตฝั่งหนึ่ง (DevTools Offline) แล้วอีกฝั่งแก้และยกเลิกข้อความ พอเปิดเน็ตกลับมา ฝั่งที่ปิดเน็ตต้องเห็นผลถูกต้อง
  - บล็อกแล้วอีกฝั่งส่งไม่ได้

- [ ] **Step 6: Commit** `feat: plain ui for friends, rooms, chat and settings`

---

### Task 15: Deploy ขึ้น dev + ตรวจรับด้วยสองเครื่องจริง

> **ต้องให้ Jean ทำ:** login wrangler แล้ว (ทำไว้ใน Task 2) และเตรียมเครื่องสองเครื่อง เช่น iPhone กับ Mac

- [ ] **Step 1: สร้าง D1 ของ dev** ด้วย `npx wrangler d1 create null-chat-dev` แล้วใส่ `database_id` ลงใน `wrangler.jsonc` (ส่วน prod สร้างในแผน 2)
- [ ] **Step 2:** `npx wrangler d1 migrations apply null-chat-dev --remote` แล้ว `npm run build && npx wrangler deploy`
- [ ] **Step 3: ตั้ง admin** — Jean สมัครบน URL dev แล้วรัน `scripts/make-admin.sh <username>`
- [ ] **Step 4: ตรวจรับตาม checklist** (บันทึกผลลงท้ายไฟล์แผนนี้)
  - [ ] สมัครบนเครื่อง 1 และ 2 แล้วแอดเพื่อนด้วย "ลิงก์ของฉัน"
  - [ ] คุยกันได้ทันที ลำดับข้อความตรงกัน และเห็นสถานะส่งแล้ว / ถึงแล้ว / อ่านแล้ว
  - [ ] ระหว่างพิมพ์ เปิด-ปิดเครื่องบินบนเครื่องหนึ่ง แล้วไม่มีข้อความเบิ้ล
  - [ ] แก้ไขหรือยกเลิกส่งตอนอีกเครื่องปิดแอปอยู่ พอเปิดกลับมาต้องเห็นถูกต้อง
  - [ ] เข้าบัญชีเดียวกันจากเบราว์เซอร์ที่สามด้วยการขออนุญาต แล้วทั้งสามเครื่องเห็นข้อความเดียวกัน
  - [ ] ออกจากระบบเครื่องที่สามจากหน้าอุปกรณ์ แล้ว socket ของเครื่องนั้นถูกตัดทันที
  - [ ] บล็อกแล้วส่งไม่ได้ ยกเลิกการบล็อกแล้วกลับมาคุยในห้องเดิมได้
- [ ] **Step 5: Commit** `chore: deploy foundation to dev and record acceptance results`

---

## หมายเหตุสำหรับแผน 2 และ 3 (ยังไม่ทำในแผนนี้)

- **`Message.linkPreview`** ตอนนี้ typed เป็น `null` แผน 2 จะเปลี่ยนเป็น `LinkPreview | null` และเพิ่ม `RoomEvent` ชนิด `message.preview`
- **ข้อมูลสถานะเครื่อง** (`visible`, `roomId`, `beatAt`) ใน attachment ของ UserHub เก็บไว้แล้วตั้งแต่ Task 6 แผน 2 ใช้ข้อมูลนี้กับกฎ push ข้อ 7.5
- **การลบบัญชี** ในแผน 2 ต้องลบไฟล์ใน R2 ของคนนั้นด้วย

## ผลตรวจรับ (Task 15)

- **วันที่ deploy:** 2026-12-11
- **URL dev:** https://null-chat-dev.purin-tae1997.workers.dev
- **Version ID:** 6a2d704e-75cc-42e3-b33f-566930f04fb1 (migration `0001_init.sql` apply บน D1 dev แล้ว)
- **Smoke test (อ่านอย่างเดียว):** `GET /api/health` → 200 `{"ok":true}`; `GET /` → 200 HTML; `GET /api/me` → 401 `{"error":"unauthorized"}`

Jean: สมัครบน URL dev แล้วรัน `scripts/make-admin.sh <username>`

Checklist ตรวจรับ — **Jean ตรวจผ่านครบ 2026-12-11** บนมือถือจริงกับ Mac (dev):

- [x] สมัครบนเครื่อง 1 และ 2 แล้วแอดเพื่อนด้วย "ลิงก์ของฉัน"
- [x] คุยกันได้ทันที ลำดับข้อความตรงกัน และเห็นสถานะส่งแล้ว / ถึงแล้ว / อ่านแล้ว
- [x] ระหว่างพิมพ์ เปิด-ปิดเครื่องบินบนเครื่องหนึ่ง แล้วไม่มีข้อความเบิ้ล
- [x] แก้ไขหรือยกเลิกส่งตอนอีกเครื่องปิดแอปอยู่ พอเปิดกลับมาต้องเห็นถูกต้อง
- [x] เข้าบัญชีเดียวกันจากเบราว์เซอร์ที่สามด้วยการขออนุญาต แล้วทั้งสามเครื่องเห็นข้อความเดียวกัน
- [x] ออกจากระบบเครื่องที่สามจากหน้าอุปกรณ์ แล้ว socket ของเครื่องนั้นถูกตัดทันที
- [x] บล็อกแล้วส่งไม่ได้ ยกเลิกการบล็อกแล้วต้องแอดเพื่อนใหม่ จึงกลับมาคุยในห้องเดิมได้ (ตาม Task 8 ruling)

แก้ระหว่างตรวจรับ (push เข้า PR #1 และ deploy dev แล้ว):
- `3ed0fd3` ช่องเพิ่มเพื่อนรับลิงก์ที่วางลงไปได้ และเช็ครูปแบบ username
- `78a758a` หน้าแชทบนมือถือเลื่อนแค่รายการข้อความ (iOS ส่งการเลื่อนต่อไปทั้งหน้า)
- `a03fd7e` เมนู "…" ของข้อความสุดท้ายกางขึ้นด้านบนเมื่อที่ด้านล่างไม่พอ
- `cbe4204` ปุ่มลบเพื่อนและบล็อกในแท็บเพื่อน (spec 7.1 มี แต่แผนตกไป)

Jean ตัดสิน: หลังบล็อกหรือลบเพื่อนแล้ว **แก้ไขหรือยกเลิกข้อความของตัวเองไม่ได้** (คงพฤติกรรมเดิมของ server และ UI ซ่อนปุ่ม)
