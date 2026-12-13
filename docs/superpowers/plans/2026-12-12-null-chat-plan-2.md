# Null[Chat] แผน 2 — แจ้งเตือน ไฟล์ และซ้อมกู้ Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**สถานะ:**
- **อนุมัติ:** Jean อนุมัติแล้ว 2026-12-12 (ผ่าน builder check)
- **วิธีลงมือ:** subagent-driven ตามที่ Jean เลือก

**Goal:** ให้ Null[Chat] บน prod (https://chatbynull.site) พร้อมชวนคนที่สองเข้ามาใช้
- **ก่อนถึงด่าน:** ต้องมี Web Push, รูปและไฟล์ผ่าน R2 และซ้อมกู้ข้อมูลบน prod แล้ว
- **หลังด่าน:** link preview, รูปโปรไฟล์, cache ออฟไลน์ใน IndexedDB และลดขนาด JS
- **ตลอดแผน:** ข้อมูลจริงของ Jean บน prod ต้องไม่หายหรือถูกเขียนทับ

**Architecture:**
- **Push:**
  - service worker ตัวแรกของแอป (`/sw.js`) รับ push และแตะแล้วเปิดห้อง
  - UserHub DO เก็บ subscription ต่อ session แล้วตัดสินว่าจะส่ง push หรือไม่ตามกฎข้อ 7.5 จากสถานะเครื่องที่มี heartbeat
  - การเข้ารหัส Web Push (VAPID + aes128gcm) เขียนเองด้วย WebCrypto และรันใน DO
- **ไฟล์:**
  - เครื่องผู้ส่งย่อรูปเอง แล้วส่งไฟล์ผ่าน Worker ต่อเข้า R2 ทีละส่วนโดยไม่โหลดทั้งไฟล์ไว้ในหน่วยความจำ
  - ข้อมูลไฟล์อยู่ในตาราง `attachments` ของ D1 ซึ่งเป็นตัวนับพื้นที่ของทั้งแอปด้วย
  - ข้อความเก็บสำเนาข้อมูลไฟล์แนบไว้ใน ChatRoom เพื่อให้แสดงผลได้โดยไม่ต้องไปถาม D1
- **ซ้อมกู้:**
  - D1 ใช้ Time Travel ผ่าน `wrangler`
  - DO ใช้ PITR ผ่าน route ที่ต้องมี token ลับ ซึ่งตั้งไว้เฉพาะตอนซ้อมหรือกู้ ช่วงอื่น route นี้ตอบ 404
  - ซ้อมบน dev ครบทุกขั้นก่อน แล้วซ้อมบน prod โดยไม่แตะ object ของ Jean
- **หลังด่าน:**
  - link preview ทำใน ChatRoom DO
  - IndexedDB แยกฐานข้อมูลตามบัญชี
  - service worker เก็บหน้าแอปไว้เปิดตอนออฟไลน์

**Tech Stack:** React 19, TypeScript, Vite 8 + `@cloudflare/vite-plugin`, Tailwind CSS v4, Liquid Glass UI, lucide-react, Hono, Cloudflare Workers + Durable Objects (SQLite, PITR) + D1 (Time Travel) + R2 + Cron Triggers, Web Push (RFC 8030/8291/8292), Service Worker, IndexedDB (`idb`), Vitest (`@cloudflare/vitest-plugin` / happy-dom)

**Spec:**
- **ข้อกำหนดหลัก:** `docs/superpowers/specs/2026-12-11-null-chat-v1-design.md` ข้อ 6, 7.1, 7.3–7.6, 8 และ 13
- **ภาษาออกแบบ:** `docs/superpowers/specs/2026-12-11-null-chat-ui-design.md`
- **ไอเดียจาก Vibo:** `docs/superpowers/notes/vibo-ideas.md` ข้อ 1
- **การตัดสินใจของแผนนี้:** หัวข้อถัดไป ซึ่งใช้แทน design doc แยก เพราะ Jean ขอให้ส่งแค่ไฟล์แผน
- **คนทำต้องอ่าน:** spec ทั้งสองฉบับคู่กับแผนนี้

## การตัดสินใจของแผน 2 (brainstorming กับ Jean 2026-12-12)

**Jean เลือก:**
1. **R2:** ถ้า Cloudflare ขอบัตรตอนเปิด R2 Jean จะผูกบัตรเอง (A) และเพดานของแอปกันไม่ให้เกินโควตาฟรี
2. **หน้าจอใหม่:** Claude วาดใน Figma ก่อน แล้ว Jean อนุมัติก่อนเริ่ม task UI (A, Task 4)
3. **รูปโปรไฟล์:** อยู่ในแผน 2 หลังด่าน (A, Task 22)
4. **วิธีจัดแผน:** แผนเดียวเรียงตามด่าน ขึ้น prod สองรอบ คือตอนถึงด่าน (Task 19) และตอนจบแผน (Task 26) ทั้งสองรอบต้องรอ Jean อนุมัติ (A)
5. **บัญชีทดสอบ:**
   - **dev:** Claude สมัครเองได้ตลอดแผน 2 แต่ต้องจดชื่อบัญชีไว้ใน ledger
   - **prod:** ห้ามสมัครบัญชีใด ๆ และห้ามใช้บัญชีของ Jean (A)
   - **ผล:** แผน 1 เคยตั้งไว้ว่าต้องขอก่อนทุกครั้ง ข้อนี้ใช้แทน

**Claude ตัดสินเอง (Jean ยืนยันว่า "ถูกแล้ว" ตอนทวน):**
- **Push:**
  - **service worker:**
    - ก่อนด่านรับ push อย่างเดียว ส่วนการเก็บหน้าแอปไว้เปิดตอนออฟไลน์มาใน Task 24
    - heartbeat ทุก 25 วินาทีระหว่างแอปอยู่บนจอ ถ้าขาดเกิน 60 วินาทีนับว่าไม่ได้อยู่บนจอ
  - **ส่ง push เมื่อ:** มีข้อความใหม่, คำขอเป็นเพื่อน, คำขอถูกรับ, มีเครื่องใหม่ขอเข้า และ (เฉพาะ admin) พื้นที่ถึง 8 GB
  - **รูปแบบแจ้งเตือน:**
    - หนึ่งแจ้งเตือนต่อห้อง (`tag` = roomId, `renotify`)
    - แตะแล้วเปิด `/r/:roomId`
    - ตัวเลขบนไอคอนแอปนับเฉพาะห้องที่ `notify = all`
  - **ข้อจำกัดที่ยอมรับ:**
    - **อ่านหรือยกเลิกส่งจากอีกเครื่อง:** แจ้งเตือนและตัวเลขบนเครื่องที่ปิดแอปอยู่จะค้าง จนกว่าจะเปิดแอปหรือมี push ถัดไป เพราะ iOS ไม่ยอมให้ส่ง push เงียบ
  - **VAPID:**
    - dev กับ prod ใช้คนละชุด
    - private key เป็น secret
    - ส่งแบบ payload ของ Declarative Web Push ซึ่ง SW ก็อ่านได้ (Vibo ข้อ 1.7)
  - **หน้าจอ:**
    - หน้า "เพิ่มเติม › การแจ้งเตือน" เปิดหรือปิดเฉพาะเครื่องนี้ได้ และมีปุ่มส่งแจ้งเตือนทดสอบ
    - แท็บแชทมีแถบชวนเปิดแจ้งเตือน จนกว่าจะเปิดหรือกดปิดแถบ
- **ไฟล์:**
  - **R2:** แยก bucket ระหว่าง dev (`null-chat-dev-files`) กับ prod (`null-chat-files`)
  - **ตารางและเพดาน:** ข้อมูลไฟล์อยู่ในตาราง D1 `attachments` ซึ่งใช้นับพื้นที่ด้วย
    - **ถึง 8 GB:** เตือน admin ครั้งเดียว
    - **ถึง 9.5 GB:** ไม่รับไฟล์ใหม่ พร้อมบอกเหตุผล
  - **รูปและวิดีโอ:**
    - ย่อด้านยาวเหลือ 2048 px
    - รูปเล็ก 640 px สำหรับฟอง (Vibo ข้อ 1.3)
    - รูปเบลอ 24 px ไว้จองพื้นที่
    - ส่งพร้อมกันได้ไม่เกิน 10 ไฟล์ต่อข้อความ
    - "ส่งเป็นไฟล์" คือส่งต้นฉบับโดยไม่ย่อ
    - วิดีโอส่งตามเดิมพร้อมภาพปก
  - **เสิร์ฟไฟล์:**
    - ตรวจว่าเป็นสมาชิกห้องก่อน
    - รองรับ Range (Vibo ข้อ 1.2)
    - ใส่ `nosniff` และ `CSP: sandbox` และไฟล์ที่ไม่ใช่รูปหรือวิดีโอดาวน์โหลดเสมอ (Vibo ข้อ 1.1)
    - server อ่านชนิดไฟล์จากไบต์จริงและขนาดจาก R2 เอง (Vibo ข้อ 1.4)
  - **การลบ:**
    - ยกเลิกส่งหรือลบบัญชีแล้ว ไฟล์ใน R2 ถูกลบจริง
    - ไฟล์ที่อัปค้างไว้แต่ไม่ได้ส่ง cron ลบหลัง 24 ชั่วโมง
    - R2 ไม่มี Time Travel ไฟล์ที่ลบไปแล้วกู้ไม่ได้
- **ซ้อมกู้:**
  - ซ้อมบน dev ให้ครบก่อน
  - **D1 บน prod:**
    - export ก่อน แล้วทำในช่วง 15 นาทีที่ Jean ไม่ได้ใช้แอป
    - ใส่แถวทดสอบ แล้วกู้กลับไปก่อนแถวนั้น
    - ตรวจว่าบัญชีของ Jean ครบ และย้อนการกู้ได้ด้วย bookmark ที่ได้ตอนกู้
  - **DO บน prod:**
    - ซ้อมกับ object ทดสอบที่สร้างใหม่เท่านั้น
    - ไม่แตะห้องหรือ UserHub ของ Jean
  - **ผลที่ได้:** มี runbook กู้ของจริงอยู่ที่ `docs/runbooks/restore.md`
- **link preview:**
  - ดึงเฉพาะลิงก์แรก
  - **กัน SSRF:**
    - ไม่ดึงจาก IP ภายในหรือ localhost
    - timeout 5 วินาที และจำกัดขนาด
    - ตามรีไดเร็กต์ได้ไม่เกิน 3 ครั้ง และตรวจทุกครั้ง
  - **รูป preview:** เก็บสำเนาไว้ใน R2 ไม่เกิน 1 MB และนับรวมในพื้นที่
  - **ยกเลิกส่ง:** ลบ preview กับรูปของมัน และล้าง event เก่าด้วย
  - **ข้อจำกัดที่ยอมรับ:** ไม่ resolve DNS เพื่อตรวจ IP (Vibo ข้อ 1.5) เพราะ Worker เข้าเครือข่ายภายในไม่ได้อยู่แล้วถ้าไม่มี Tunnel
- **รูปโปรไฟล์:** ครอปจัตุรัส 512 px เก็บใน R2
- **cache ออฟไลน์:**
  - IndexedDB แยกตามบัญชี เก็บข้อความล่าสุด 200 ข้อความต่อห้อง รูปเล็ก และแบบร่าง
  - ล้างเมื่อออกจากระบบหรือถูกสั่งออก
- **งานที่ยกมา:**
  - **cron วันละครั้ง:**
    - ล้างข้อมูลหมดอายุใน `rate_limits`, `login_requests` และ `login_codes`
    - ล้าง session ที่ถูกยกเลิก
    - ยกเลิก session ที่ไม่ได้ใช้เกิน 400 วัน (เท่าอายุ cookie)
  - **นับ "เครื่องอื่น" ตอนออกจากระบบ:** นับเฉพาะเครื่องที่ใช้ภายใน 14 วัน
  - **เวลา:** countdown และการนับเวลาใช้เวลาของ server
  - **N+1:** แก้ใน `/api/rooms` กับ `/api/friends`
  - **คำขอเพื่อน 4 ข้อ:** Task 8
  - **ขนาด JS:** แยก vendor chunk และโหลดหน้าตอนยังไม่ login ทีหลัง
- **จาก builder check (Claude ตัดสิน):**
  - **เพดานพื้นที่:** bucket ของ dev กับ prod ใช้โควตาฟรีของบัญชีเดียวกัน dev จึงมีเพดานถาวร 0.3 GB ส่วน prod คง 8 / 9.5 GB
  - **route กู้ DO:**
    - ใช้ token อย่างเดียวที่ตั้งไว้ชั่วคราว จึงไม่ต้องใช้ session ของ Jean
    - หลังกู้ห้อง ระบบส่ง `reset` ให้เครื่องที่ต่ออยู่ ไม่อย่างนั้นข้อความหลังกู้จะหายเงียบ ๆ จนกว่าจะต่อใหม่
  - **migration 0003:** คัดลอกการบล็อกเดิมเข้าตารางใหม่ (เพิ่มอย่างเดียว)
- **ไม่ทำในแผนนี้:**
  - rate limit binding (Vibo ข้อ 1.6) เพราะใช้ `rate_limits` ใน D1 อยู่แล้ว
  - ตัวถอด HEIC
  - อัปไฟล์ใหญ่แบบต่อจากจุดเดิม (v1.x)

## Global Constraints

- **ข้อห้ามของแผน 1 และแผน UI ยังใช้ทั้งหมด** ได้แก่ Global Constraints ของ `2026-12-11-null-chat-ui-plan.md` (Liquid Glass, token สี, ฟอนต์, ไอคอน, ข้อความไทย, px spacing, ส่วนที่เลื่อนได้มีชั้นเดียว)
- **ข้อมูลบน prod ต้องปลอดภัย:**
  - migration ของ D1 ทำได้แค่เพิ่ม (`CREATE TABLE`, `CREATE INDEX`, `ALTER TABLE … ADD COLUMN` และ `INSERT … SELECT` เข้าตารางที่เพิ่งสร้างใน migration เดียวกัน) ห้าม `DROP` เปลี่ยนชื่อ หรือ `UPDATE` / `DELETE` ข้อมูลเดิม
  - SQLite ใน DO ใช้ได้แค่ `CREATE … IF NOT EXISTS` และ `ADD COLUMN` ที่เช็กก่อนว่ายังไม่มีคอลัมน์
  - ห้ามลบหรือเปลี่ยนชื่อ DO class และห้ามใช้ `deleted_classes`
  - R2 แยก bucket ระหว่าง dev กับ prod
  - **deploy prod ต้องรอ Jean อนุมัติในแชทก่อนทุกครั้ง** คนทำ task ไม่ deploy และไม่ push ส่วน controller deploy ได้แค่ dev
  - ห้ามรันคำสั่งที่เขียนหรือลบข้อมูลบน prod (`wrangler delete`, `d1 execute` แบบเขียน, `time-travel restore`) นอกขั้นตอนของ Task 19 ที่ Jean อนุมัติแล้ว
- **Workers Free:**
  - ต่อ request: CPU 10 ms, หน่วยความจำ 128 MB, subrequest 50 ครั้ง
  - ทั้งบัญชีมี Cron Trigger ได้ 5 ตัว
  - งานที่กิน CPU (PBKDF2, การเข้ารหัส Web Push, การ parse link preview) ต้องรันใน DO
- **Secret:** `VAPID_PRIVATE_JWK` และ `RESTORE_TOKEN` ตั้งด้วย `wrangler secret put` แยกตาม env
  - ห้ามอยู่ใน repo, vault, hub หรือข้อความ commit
  - ค่าของ dev ในเครื่องอยู่ใน `.dev.vars` (gitignored)
  - ค่าในการทดสอบเป็น key ที่สร้างเฉพาะสำหรับเทสต์
  - **`RESTORE_TOKEN` ไม่ตั้งค้างไว้:**
    - ตั้งค่าสุ่มใหม่ (32 ไบต์) ตอนจะซ้อมหรือกู้จริงเท่านั้น โดยเก็บค่าไว้แค่ในตัวแปรของ shell ที่ใช้สั่ง
    - เสร็จแล้ว `wrangler secret delete RESTORE_TOKEN`
    - ช่วงที่ไม่มี secret นี้ route กู้ตอบ 404
- **ค่าคงที่ใน `src/shared/limits.ts`:**

  | ค่าคงที่ | ค่า |
  |---|---|
  | `FILE_MAX_BYTES` | `100_000_000` |
  | `THUMB_MAX_BYTES` | `1_000_000` |
  | `IMAGE_LONG_EDGE` | `2048` |
  | `THUMB_LONG_EDGE` | `640` |
  | `PLACEHOLDER_EDGE` | `24` |
  | `PLACEHOLDER_MAX_CHARS` | `2048` |
  | `ATTACHMENTS_PER_MESSAGE` | `10` |
  | `STORAGE_WARN_BYTES` | `8_000_000_000` |
  | `STORAGE_BLOCK_BYTES` | `9_500_000_000` |
  | `ORPHAN_UPLOAD_TTL_MS` | `24 h` |
  | `PRESENCE_BEAT_MS` | `25_000` |
  | `PRESENCE_STALE_MS` | `60_000` |
  | `PREVIEW_TIMEOUT_MS` | `5_000` |
  | `PREVIEW_MAX_REDIRECTS` | `3` |
  | `PREVIEW_IMAGE_MAX_BYTES` | `1_000_000` |
  | `PREVIEW_MAX_HTML_BYTES` | จาก Task 1 (`131_072` ตาม R67) |
  | `AVATAR_EDGE` | `512` |
  | `SESSION_IDLE_REVOKE_MS` | `400 วัน` |
  | `OTHER_DEVICE_RECENT_MS` | `14 วัน` |
  | `LOCAL_MESSAGES_PER_ROOM` | `200` |

- **เพดานพื้นที่ override ได้:** `STORAGE_WARN_BYTES` และ `STORAGE_BLOCK_BYTES` ตั้งเป็น var ของ env ชื่อเดียวกันได้ (ไม่ตั้ง = ใช้ค่าในตาราง)
  - **dev ตั้งไว้ถาวร:** warn `200_000_000` และ block `300_000_000`
    - **เหตุผล:** bucket ของ dev กับ prod ใช้โควตาฟรี 10 GB ของบัญชีเดียวกัน จึงรวมกันได้ไม่เกิน 9.8 GB โดย prod ยังใช้ 8 / 9.5 GB ตามที่ Jean เลือก
  - **ตรวจรับ:** ตอนตรวจเพดานบน dev ให้ลดค่าลงชั่วคราวได้อีก
- **ข้อความใน UI:** คำไทยที่แผนนี้เขียนไว้เป็น draft ถ้า Figma ใน Task 4 ต่างจากนี้ ให้ใช้ของ Figma Jean ตรวจถ้อยคำตอนตรวจรับ
- **Vibo เป็น AGPL:** หยิบได้แค่ไอเดีย ห้ามคัดลอกโค้ด
- **ทุก task ต้องผ่าน:** `npm run typecheck && npm test` ส่วน task ที่แตะ client ต้องผ่าน `npm run build` ด้วย

## Review Focus

1. **เครื่องที่ถือ cursor ล้ำหน้า server หลังกู้ DO:** server ต้องส่ง `reset` ให้เครื่องโหลดใหม่ ไม่อย่างนั้นข้อความที่มาหลังกู้จะหายเงียบ ๆ เพราะได้ cursor ซ้ำกับที่เครื่องเคยเห็น (ตอนนี้ `eventsSince` คืน `events: []`) → test ใน Task 17
2. **iPhone พัก PWA ไว้แต่ socket ยังดูเหมือนต่ออยู่ และ `visible` ค้างเป็น true:** ต้องยังได้ push เมื่อ heartbeat ขาดเกิน 60 วินาที → test ใน Task 10
3. **subscription ที่ client ส่ง endpoint มาเป็น URL ภายใน (เช่น `https://127.0.0.1/`):** ต้องถูกปฏิเสธ เพราะ server จะ `fetch` endpoint นั้น → test ใน Task 10
4. **ยกเลิกส่งข้อความที่มีรูปหรือ preview:** ไฟล์ใน R2 ต้องหาย, ตัวนับพื้นที่ต้องลดลง, `/api/files/:id` ต้องตอบ 404 และ event เก่าต้องไม่มี preview เหลือ → test ใน Task 13 และ Task 20
5. **ออกจากระบบหรือถูกสั่งออก แล้วบัญชีอื่นเข้าบนเครื่องเดียวกัน:** ต้องไม่เห็นข้อความ แบบร่าง หรือรูปเล็กของบัญชีเดิม → test ใน Task 23

---

## File Structure

```
migrations/0003_user_blocks.sql          ใหม่ · การบล็อกรายคน (Task 8)
migrations/0004_attachments.sql          ใหม่ · attachments + app_state (Task 13)
migrations/0005_avatar.sql               ใหม่ · users.avatar_id (Task 22)
wrangler.jsonc                           แก้ · r2_buckets, triggers.crons, vars VAPID_* ทั้ง dev และ env.production
.dev.vars.example                        ใหม่ · ชื่อ secret ที่ dev ต้องมี (ไม่มีค่า)
scripts/vapid-keys.mjs                   ใหม่ · สร้างคู่ key VAPID
scripts/check-dist.mjs                   แก้ · ต้องมี sw.js และ JS เริ่มต้นไม่เกินงบ
public/_headers                          ใหม่ · /sw.js no-cache
docs/superpowers/spikes/2026-12-{link-preview-cpu,r2,images-viewer}.md   ใหม่
docs/runbooks/restore.md                 ใหม่ · วิธีกู้ D1 + DO
src/shared/limits.ts · protocol.ts · types.ts · activity.ts              แก้
src/shared/files.ts                      ใหม่ · Attachment, LinkPreview, sniffMime, kindOf
src/worker/env.ts · index.ts             แก้ · FILES, VAPID_*, RESTORE_TOKEN, scheduled()
src/worker/cron.ts                       ใหม่ · งานรายวัน
src/worker/presence.ts                   ใหม่ · peersById (D1 ครั้งเดียว)
src/worker/push/{webpush,rules,payload}.ts    ใหม่
src/worker/http/push.ts                  ใหม่
src/worker/files/{service,serve}.ts      ใหม่
src/worker/http/files.ts                 ใหม่
src/worker/preview/fetch.ts              ใหม่
src/worker/http/restore.ts               ใหม่
src/worker/do/userhub.ts · chatroom.ts   แก้
src/worker/http/{rooms,friends,activity,admin,auth,sessions}.ts · friends/service.ts   แก้
src/sw/sw.ts · src/sw/handlers.ts        ใหม่ · service worker (tsconfig.sw.json)
src/client/push/push.ts                  ใหม่
src/client/clock.ts                      ใหม่
src/client/files/{resize,video,upload,outbox}.ts   ใหม่
src/client/local/{db,persist,drafts}.ts            ใหม่
src/client/components/{AttachmentBubble,AttachPicker,LinkPreviewCard,Viewer}.tsx   ใหม่
src/client/screens/more/Notifications.tsx          ใหม่
src/client/ui/Avatar.tsx · screens/* · rooms.tsx · store.ts · socket.ts · session.tsx · App.tsx · main.tsx   แก้
test/worker/{cron,presence,push-crypto,push-rules,push-api,files,files-serve,preview,restore,blocks}.test.ts   ใหม่
test/client/{clock,push,sw-handlers,resize,outbox,local-db,drafts,renders}.test.ts                          ใหม่
```

---

## ระยะที่ 1 — ก่อนถึงด่าน (Task 1–19)

### Task 1: Spike — CPU ของ link preview (spec ข้อ 13)

**Files:**
- Create: `docs/superpowers/spikes/2026-12-link-preview-cpu.md`
- Temporary (dev เท่านั้น ลบใน step สุดท้าย): route `GET /api/_spike/preview?url=` และ RPC `ChatRoom.spikePreview(url)`

**Interfaces:**
- Produces: ค่า `PREVIEW_MAX_HTML_BYTES` และข้อสรุปว่า parse ใน ChatRoom DO ได้ (ถ้าไม่ได้ ให้เขียนลง spike ว่าต้องลดขนาดเท่าไร)

- [ ] **Step 1:** ทำ route ชั่วคราวสองแบบ
  - **แบบ A:** ดึงหน้าแล้ว parse og:* ด้วย `HTMLRewriter` ใน Worker
  - **แบบ B:** ทำงานเดียวกันใน ChatRoom DO ชื่อ `spike-preview`
  - **ขนาดที่อ่าน:** 128 KB, 512 KB และ 1 MB ของ HTML
- [ ] **Step 2: deploy dev แล้วยิง 20 URL จริง** ได้แก่ YouTube, X, GitHub, Wikipedia ไทย, Pantip, เว็บข่าวไทยหน้าใหญ่, Medium, Facebook (ได้หน้า login), ไฟล์ PDF และ URL ที่ตอบ 404
  - URL ละ 3 รอบต่อแบบ
- [ ] **Step 3: วัดผล**
  - CPU P50/P90/P99 จาก GraphQL analytics แบบเดียวกับ `2026-12-cpu-pbkdf2.md`
  - นับ error 1102
  - ลอง `fetch('http://127.0.0.1/')`, `http://169.254.169.254/` และ `http://[::1]/` จาก Worker แล้วจดว่าเกิดอะไร
- [ ] **Step 4: เขียนผลและตัดสิน**
  - **รันที่ไหน:** ChatRoom DO (ค่าเริ่มต้น) ถ้าแบบ A มี P99 เกิน 10 ms ให้ระบุไว้เป็นเหตุผล
  - **ขนาด:** `PREVIEW_MAX_HTML_BYTES` ใช้ขนาดเล็กสุดที่ยังได้ og:title ของ 18/20 URL
- [ ] **Step 5:** ลบ route และ RPC ชั่วคราว แล้ว deploy dev ใหม่
- [ ] **Step 6: Commit** `docs: link preview cpu spike`

### Task 2: Spike — R2, เพดาน และวิธีชำระเงิน (spec ข้อ 7.4, 8)

> **ต้องให้ Jean ทำ:** เปิด R2 ใน Cloudflare dashboard และผูกบัตรหรือ PayPal ถ้าระบบขอ (Jean ตอบ A ไว้แล้ว) Claude ทำแทนไม่ได้ เพราะเป็นการใส่ข้อมูลการชำระเงิน

**Files:**
- Create: `docs/superpowers/spikes/2026-12-r2.md`
- Modify: `wrangler.jsonc` (`r2_buckets` binding `FILES` ทั้ง dev และ `env.production`)
- Temporary (dev): route `PUT /api/_spike/blob` และ `GET /api/_spike/blob`

**Interfaces:**
- Produces: bucket `null-chat-dev-files` (dev) และ `null-chat-files` (prod สร้างแต่ยังไม่มีข้อมูล) และ binding `FILES: R2Bucket`

- [ ] **Step 1: ให้ Jean เปิด R2 แล้วจดลง spike**
  - หน้าเปิด R2 ขออะไรบ้าง
  - ต้องผูกวิธีชำระเงินไหม
  - โควตาฟรีที่หน้า pricing แสดงวันนี้
- [ ] **Step 2: สร้าง bucket** ด้วย `npx wrangler r2 bucket create null-chat-dev-files` และ `npx wrangler r2 bucket create null-chat-files`
  - ยังไม่ต้องใส่ CORS หรือ public access เพราะทุกไฟล์วิ่งผ่าน Worker
- [ ] **Step 3: route ชั่วคราว**
  - **อัป:** ส่ง `req.body` เข้า `env.FILES.put(key, req.body)` โดยต้องมี `Content-Length`
  - **ดาวน์โหลด:** ตอบ Range
  - **ทดสอบบน dev:**
    - อัปไฟล์สุ่ม 95 MB ด้วย `curl --data-binary` 3 ครั้ง แล้วจด CPU, หน่วยความจำ (error 1102 หรือ exceeded memory) และเวลา
    - ไฟล์ 101 MB ต้องถูกตัดที่ขอบ (จด status ที่ได้)
- [ ] **Step 4: วิดีโอ MP4 30 วินาทีที่อัปไว้:** เปิดบน iPhone Safari ผ่าน `<video src>` ต้องเล่นและลากหาตำแหน่งได้ (Range 206) ส่วน Jean ตรวจบนเครื่องจริง
- [ ] **Step 5: เขียนวิธีนับพื้นที่ลง spike**
  - **ใช้:** ผลรวม `size` ใน D1 (Task 13)
  - **ไม่ใช้:** metric ของ R2 เพราะช้าและเป็นค่าเฉลี่ย GB-month
- [ ] **Step 6:** ลบ route ชั่วคราวและ object ทดสอบ (`wrangler r2 object delete`) แล้ว deploy dev ใหม่
- [ ] **Step 7: Commit** `chore: r2 buckets and spike notes`

### Task 3: Spike — ย่อรูป ภาพปกวิดีโอ และ viewer บน iPhone (spec ข้อ 7.4)

**Files:**
- Create: `docs/superpowers/spikes/2026-12-images-viewer.md`
- Temporary: `src/client/screens/SpikeMedia.tsx` ที่ `/__spike/media` (ลบใน step สุดท้าย)

**Interfaces:**
- Produces: วิธีย่อรูปที่ใช้ได้บน iOS (ใช้ใน Task 14) และพฤติกรรม viewer ที่ต้องเลี่ยง (ใช้ใน Task 16)

- [ ] **Step 1: หน้าทดลองที่ `/__spike/media`**
  - **เลือกไฟล์:** `<input type=file accept="image/*,video/*" multiple>`
  - **ย่อรูป:** ใช้ `createImageBitmap(file, { imageOrientation: 'from-image' })` → canvas → `toBlob('image/jpeg', 0.85)` ที่ 2048, 640 และ 24 px แล้วแสดงขนาดและเวลา
  - **วิดีโอ:** ดึงภาพปกจาก `<video>` (`loadeddata` → `currentTime = 0.1` → canvas) และ `duration`
  - **viewer:** รูปเต็มจอที่ pinch-zoom ได้และปัดซ้ายขวาได้ พร้อมปุ่มบันทึกผ่าน `navigator.share({ files })`
- [ ] **Step 2: deploy dev แล้วให้ Jean ตรวจบน iPhone (แอปบนหน้าจอโฮม)**
  1. รูปกล้อง 48 MP ย่อได้ไม่ค้างหรือแครช และทิศทางรูปถูก
  2. เลือก HEIC จากคลังแล้วได้ JPEG หรือไม่ (จดชนิดไฟล์ที่ได้)
  3. ภาพปกวิดีโอขึ้นไหม
  4. pinch-zoom ใน viewer ชนกับการซูมทั้งหน้าไหม
  5. ปัดจากขอบซ้ายใน viewer แล้วปิด viewer หรือย้อนหน้า
  6. ปุ่มบันทึกเปิด share sheet ที่มี "บันทึกรูปภาพ" ไหม
- [ ] **Step 3: เขียนผลและข้อสรุปลง spike**
  - วิธีย่อรูปที่ใช้ และ fallback ถ้า `createImageBitmap` ล้ม คือส่งเป็นไฟล์ พร้อมบอกผู้ใช้
  - viewer จะปิดตัวเองด้วย `history.back()` หรือไม่
- [ ] **Step 4:** ลบหน้าและ route ชั่วคราว แล้ว deploy dev ใหม่
- [ ] **Step 5: Commit** `docs: images and viewer spike`

### Task 4: ออกแบบหน้าจอใหม่ใน Figma (Jean อนุมัติก่อน Task 12, 15, 16, 21, 22)

> ทำคู่กับ Task 1–3 และ 5–11 ได้ ส่วน task UI ต้องรอผลของ task นี้

**Files:**
- Figma: ไฟล์ Playground `x3dNZZSb9ytPylLnvnNRV9` หน้า "Chat App" ใน section ใหม่ "แผน 2"
- Modify: ท้ายไฟล์แผนนี้ หัวข้อ "ผลออกแบบ (Task 4)"

**Interfaces:**
- Produces: frame P1–P12 พร้อม node id และคำตัดสินของ Jean ที่ task UI ใช้อ้างอิง

- [ ] **Step 1: โหลดสกิลก่อนเขียนลง Figma** คือ `figma:figma-use` (บังคับก่อน `use_figma`) และ `figma:figma-generate-design`
  - ใช้ local components และตัวแปรสีชุด `Null[Chat] color` ที่มีอยู่
  - ข้อความใช้ Ekkamai Vibe ถ้า Figma เห็นฟอนต์แล้ว ถ้ายังไม่เห็นใช้ Anuphan ชั่วคราวเหมือนเดิม
- [ ] **Step 2: วาดทั้ง light และ dark ตามกฎของ kit และ token**

  | frame | หน้าจอ | สถานะที่ต้องมี |
  |---|---|---|
  | P1 | ช่องพิมพ์ + ปุ่มแนบ (`plus`) + เมนูแนบ | รูปภาพ / ไฟล์ / ส่งเป็นไฟล์ |
  | P2 | ฟองรูปเดียว | แนวตั้งและแนวนอน ตอนเบลอระหว่างโหลดและตอนโหลดเสร็จ |
  | P3 | อัลบั้ม | 2, 3, 4 และ 5 รูปขึ้นไป (มี "+N") |
  | P4 | ฟองวิดีโอ | ภาพปกกับความยาว |
  | P5 | ฟองไฟล์ | ไอคอน, ชื่อ, ขนาด และไฟล์ที่ถูกลบแล้ว |
  | P6 | กำลังอัปและอัปไม่สำเร็จ | แบบเดียวกับ D11 ของแผน UI |
  | P7 | viewer เต็มจอ | ปิด, บันทึก/แชร์, "2/5" และพื้นหลัง (อาจต้องเพิ่ม token) |
  | P8 | การ์ด link preview | ฝั่งเราและฝั่งเพื่อน มีรูปและไม่มีรูป |
  | P9 | แถบชวนเปิดแจ้งเตือนในแท็บแชท + หน้า "เพิ่มเติม › การแจ้งเตือน" | เปิดอยู่ / ปิด / เครื่องบล็อกไว้ / ต้องติดตั้งก่อน |
  | P10 | พื้นที่ใกล้เต็ม | แถบใช้พื้นที่ในหน้า admin และข้อความตอนอัปไม่ได้เพราะเต็ม |
  | P11 | รูปโปรไฟล์ | หน้าโปรไฟล์: เปลี่ยนรูป / ลบรูป และวิธีครอป (ตัดกลางอัตโนมัติ หรือให้ลากเลือกตำแหน่ง) |
  | P12 | แถวในรายการแชทที่มีแบบร่าง | ป้าย "แบบร่าง" |

- [ ] **Step 3: ตรวจก่อนส่ง Jean**
  - ทุกคู่สีของ frame ใหม่ต้องผ่าน contrast AA
  - ถ้ามี token ใหม่ ให้เพิ่มทั้งในตัวแปร Figma และในตารางท้ายไฟล์นี้
- [ ] **Step 4: ส่งลิงก์ให้ Jean ตรวจบนมือถือ** แล้วบันทึกลงท้ายไฟล์แผนนี้ ได้แก่ คำตัดสินแต่ละ frame, node id, token ใหม่ และคำที่ Jean แก้
- [ ] **Step 5: Commit** `docs: plan 2 screen designs approved`

### Task 5: cron รายวันและ session ที่ค้าง (ยกมาจากแผน 1 Task 4 และ 7, และแผน UI Task 13)

**Files:**
- Create: `src/worker/cron.ts`, `test/worker/cron.test.ts`
- Modify: `src/worker/index.ts` (เพิ่ม `scheduled`), `wrangler.jsonc` (`triggers.crons: ["17 20 * * *"]` ทั้ง dev และ `env.production` คือ 03:17 เวลาไทย), `src/worker/do/userhub.ts` (ล้าง key `revoked:*` ที่เก่า), `src/client/screens/More.tsx`, `src/client/lib/more.ts`, `test/client/more.test.ts`

**Interfaces:**
- Produces:
  - `runDailyCleanup(env: Env, now: number): Promise<CleanupReport>` โดย `CleanupReport = { rateLimits: number; loginRequests: number; loginCodes: number; revokedSessions: number; idleSessions: number; orphanUploads: number }` ส่วน `orphanUploads` เป็น 0 ไปจนกว่า Task 13 จะต่อเข้ามา
  - `otherDeviceCount(sessions: SessionInfo[], now: number): number` ใน `lib/more.ts` นับเฉพาะแถวที่ `current === false` และ `now − lastSeenAt ≤ OTHER_DEVICE_RECENT_MS`

- [ ] **Step 1: เขียน test ที่ fail**

```ts
// test/worker/cron.test.ts
it('deletes expired rate-limit windows, old login rows and revoked sessions, and keeps live ones', async () => {
  // seed: rate_limits window_start = now - 2 วัน กับ now - 10 นาที
  //       login_requests expires_at = now - 2 วัน กับ now + 1 นาที
  //       login_codes used/expired เกิน 1 วัน
  //       session revoked_at = now - 31 วัน กับ now - 1 วัน
  const r = await runDailyCleanup(env, now);
  expect(r).toMatchObject({ rateLimits: 1, loginRequests: 1, loginCodes: 1, revokedSessions: 1 });
  // แถวที่ยังใช้อยู่ยังอยู่ครบ
});
it('revokes sessions idle for more than 400 days and kicks their sockets', async () => {});
it('runs from the scheduled handler', async () => {
  // createScheduledController() + worker.scheduled(...) แล้วตรวจว่าข้อมูลถูกล้าง
});
```

```ts
// test/client/more.test.ts
it('counts only other sessions used within 14 days', () => {
  expect(otherDeviceCount([cur, seen3daysAgo, seen20daysAgo], now)).toBe(1);
});
```

- [ ] **Step 2:** `npm run test:worker -- cron && npm run test:client -- more` ต้อง FAIL
- [ ] **Step 3: เขียน `runDailyCleanup`**
  - **ลบ:**
    - `rate_limits` ที่ `window_start < now − 1 วัน` (ทุก window ใน `limits.ts` ไม่เกิน 1 ชั่วโมง)
    - `login_requests` ที่ `expires_at < now − 1 วัน`
    - `login_codes` ที่ `used_at` หรือ `expires_at` เก่ากว่า 1 วัน
    - `sessions` ที่ `revoked_at < now − 30 วัน`
  - **ยกเลิก session ค้าง:** session ที่ `last_seen_at < now − SESSION_IDLE_REVOKE_MS` ให้ตั้ง `revoked_at` แล้วเรียก `kickSessions` ของ UserHub
  - **`scheduled` handler:** เรียกด้วย `ctx.waitUntil` และพิมพ์ผลเป็น JSON บรรทัดเดียว
  - **UserHub:** ตอน hub ได้ socket ใหม่ ให้ลบ key `revoked:<id>` ที่เก่ากว่า 400 วัน
- [ ] **Step 4: `More.tsx`** ใช้ `otherDeviceCount` แทน `sessions.length` ในการเลือกคำเตือนแรงตอนออกจากระบบ (Task 7 เปลี่ยน `now` เป็น `serverNow()`)
- [ ] **Step 5:** test ต้อง PASS แล้วรัน `npm run typecheck && npm test`
- [ ] **Step 6: Commit** `feat: daily cleanup cron and recent-device count at logout`

### Task 6: N+1 ของ `/api/rooms` และ `/api/friends` (ยกมาจากแผน 1 Task 11)

**Files:**
- Create: `src/worker/presence.ts`, `test/worker/presence.test.ts`
- Modify: `src/worker/http/rooms.ts`, `src/worker/friends/service.ts` (`listFriends`), `src/worker/do/userhub.ts`

**Interfaces:**
- Produces:
  - `peersById(env: Env, ids: string[]): Promise<Map<string, { username: string; profileName: string }>>` ใช้ D1 query เดียว (`WHERE id IN (SELECT value FROM json_each(?))`)
  - `UserHub.presenceOf(ids: string[]): Promise<Record<string, boolean>>` อ่านจาก cache `online:<userId>` ที่ hub เก็บไว้ตอนได้ `deliver({t:'online'})` ส่วน id ที่ไม่มีใน cache ให้ถาม hub ของคนนั้นครั้งเดียวแล้วเก็บไว้

- [ ] **Step 1: เขียน test ที่ fail**

```ts
it('peersById resolves every id with one prepared statement', async () => {
  const spy = countingDb(env.DB); // ห่อ DB แล้วนับการเรียก prepare
  const m = await peersById({ ...env, DB: spy }, [a.user.id, b.user.id, c.user.id]);
  expect(m.size).toBe(3);
  expect(spy.prepared).toBe(1);
});
it('presenceOf follows online/offline of a friend without asking their hub again', async () => {});
it('GET /api/rooms still returns the right peer and online state for three rooms', async () => {});
```

- [ ] **Step 2:** `npm run test:worker -- presence` ต้อง FAIL
- [ ] **Step 3: เขียนตาม Interfaces แล้วเปลี่ยนสอง route ให้ใช้**
  - **`/api/rooms`:** ถาม D1 หนึ่งครั้งสำหรับ user ทุกคน และถาม `presenceOf` ของ hub ตัวเองหนึ่งครั้ง
  - **`/api/friends`:** ใช้ `presenceOf` แทน `isOnline` ทีละคน
  - **เรื่องที่ยังต้องรักษา:** แสดงออนไลน์เฉพาะเพื่อนเท่านั้น
- [ ] **Step 4:** test ใหม่และ `rooms.test.ts`, `friends.test.ts` เดิมต้อง PASS
- [ ] **Step 5: Commit** `perf: batch peer lookups and cache friend presence in the hub`

### Task 7: ใช้เวลาของ server (ยกมาจากแผน UI Task 6, 14)

**Files:**
- Create: `src/client/clock.ts`, `test/client/clock.test.ts`
- Modify: `src/shared/protocol.ts` (`ServerMsg { t: 'clock'; now: number }`), `src/worker/do/userhub.ts` (ส่ง `clock` ตอนรับ socket), `src/client/socket.ts`, `src/client/session.tsx` (อ่าน header `Date` ของ `/api/me` ครั้งแรก), จุดที่ใช้นาฬิกา: `components/LoginApprovalDialog.tsx`, `screens/Waiting.tsx`, `screens/Activity.tsx`, `activity.tsx`, `screens/more/Devices.tsx`, `screens/More.tsx`

**Interfaces:**
- Produces:
  - `noteServerTime(serverNow: number, sentAt: number, receivedAt: number): void`
  - `serverNow(): number` คืน `Date.now() + offset` และถ้ายังไม่เคยได้ค่า offset เป็น 0
  - `clockOffset(): number`

- [ ] **Step 1: เขียน test ที่ fail**

```ts
it('offset is server time minus the midpoint of the round trip', () => {
  noteServerTime(10_000, 1_000, 1_200); // midpoint 1_100
  expect(clockOffset()).toBe(8_900);
});
it('a later sample with a shorter round trip wins', () => {});
it('countdown left = expiresAt - serverNow(), not Date.now()', () => {});
```

- [ ] **Step 2:** `npm run test:client -- clock` ต้อง FAIL
- [ ] **Step 3: เขียน `clock.ts`** ให้เก็บตัวอย่างที่ round trip สั้นที่สุด แล้วเปลี่ยนจุดที่ใช้นาฬิกาตามรายการในหัว task
  - **จุดที่เปลี่ยน:** countdown, การเช็กหมดอายุ, "ใช้ล่าสุด" และ `otherDeviceCount`
  - **ให้คงนาฬิกาเครื่อง:** การจัดวันที่ในรายการแชทและในห้อง เพราะ "วันนี้" ต้องตามเครื่องของผู้ใช้
- [ ] **Step 4:** test ต้อง PASS และ `test/worker/userhub.test.ts` ต้องมีข้อ "first frame after upgrade is clock"
- [ ] **Step 5: Commit** `feat: server clock offset for countdowns and recency`

### Task 8: คำขอเพื่อน 4 ข้อ (ยกมาจากแผน UI R25, R26)

**Files:**
- Create: `migrations/0003_user_blocks.sql`, `test/worker/blocks.test.ts`
- Modify: `src/worker/friends/service.ts`, `src/worker/do/userhub.ts` (prune, re-request), `src/worker/http/activity.ts`, `test/worker/activity.test.ts`

**Interfaces:**
- Produces:
  - **ตาราง:** `user_blocks(blocker_id TEXT NOT NULL, blocked_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (blocker_id, blocked_id))` และ `CREATE INDEX idx_user_blocks_blocked ON user_blocks(blocked_id)`
  - **ย้ายการบล็อกเดิม:** ใน migration เดียวกันคัดลอกการบล็อกที่มีอยู่ ด้วย `INSERT INTO user_blocks SELECT blocked_by, CASE WHEN user_a = blocked_by THEN user_b ELSE user_a END, updated_at FROM relationships WHERE status = 'blocked'` ซึ่งเพิ่มอย่างเดียว ไม่แตะ `relationships`
  - **ที่มาของรายการ "บัญชีที่บล็อก":** `user_blocks`
  - **`relationships`:** ยังเป็นตัวตัดสินว่าห้องปิด
- [ ] **Step 1: เขียน test ที่ fail ทั้ง 4 ข้อ**

```ts
it('pruning to 200 rows never drops an unresolved friend.request', async () => {});
it('a request sent again after block → unblock is new again: unseen +1 and one activity.changed', async () => {
  // B ขอ A, B บล็อก A, B ปลดบล็อก, B ขอใหม่ → แถวของ A มี createdAt ใหม่ และ unseen = 1
});
it('blocking someone who already blocked me is stored and survives their unblock', async () => {
  // B บล็อก A แล้ว A บล็อก B (204 เหมือนเดิม) → B ปลดบล็อก → relationships ยัง blocked (blocked_by = A)
  // GET /api/friends ของ A มี B อยู่ใน blocked
});
it('an open request from a disabled account is hidden like one from a deleted account', async () => {});
it('a block that existed before migration 0003 is in user_blocks and can be lifted from the app', async () => {});
```

- [ ] **Step 2:** `npm run test:worker -- blocks activity` ต้อง FAIL
- [ ] **Step 3: เขียน**
  - **prune:** ลบเฉพาะแถวที่ไม่ใช่ `friend.request` ที่ยังไม่ resolve
  - **`activityAdd` ของ `friend.request` ที่ซ้ำกับแถวที่ยังไม่ resolve:** อัปเดต `created_at = now` แทนการทิ้ง แล้วส่ง `activity.changed` (และ push ใน Task 10)
  - **`blockUser`:** เขียน `user_blocks` ทุกครั้ง
  - **`unblockUser`:** ลบแถวของตัวเอง ถ้าอีกฝั่งยังมีแถวใน `user_blocks` ให้เปลี่ยน `relationships` เป็น `blocked_by = อีกฝั่ง` แทนการลบ
  - **`openRequesters` ใน `/api/activity`:** ไม่นับคนที่ `disabled_at IS NOT NULL`
- [ ] **Step 4: apply migration ในเครื่อง** (`npm run db:migrate:local`) แล้ว test ทั้งหมดต้อง PASS
- [ ] **Step 5: Commit** `fix: friend request edge cases and per-user blocks`

### Task 9: Web Push — เข้ารหัสและ VAPID

**Files:**
- Create: `src/worker/push/webpush.ts`, `scripts/vapid-keys.mjs`, `test/worker/push-crypto.test.ts`, `.dev.vars.example`
- Modify: `src/worker/env.ts` (`VAPID_PUBLIC_KEY: string; VAPID_PRIVATE_JWK: string; VAPID_SUBJECT: string`), `wrangler.jsonc` (var `VAPID_PUBLIC_KEY` แยก dev/prod และ `VAPID_SUBJECT: "https://chatbynull.site"`), `vitest.config.worker.ts` (binding ของ key ทดสอบ)

**Interfaces:**
- Produces:
  - `interface PushSubscriptionKeys { endpoint: string; p256dh: string; auth: string }` (ค่า base64url)
  - `encryptPayload(plaintext: Uint8Array, sub: PushSubscriptionKeys, fixed?: { salt: Uint8Array; serverKeys: CryptoKeyPair }): Promise<Uint8Array>` เป็น aes128gcm ตาม RFC 8291 มี record เดียว และ `rs = 4096`
  - `vapidAuthHeader(endpoint: string, env: Pick<Env, 'VAPID_PUBLIC_KEY' | 'VAPID_PRIVATE_JWK' | 'VAPID_SUBJECT'>, now: number): Promise<string>` คืน `vapid t=<jwt ES256>, k=<public key>` โดย `aud` = origin ของ endpoint, `exp` = now + 12 ชั่วโมง และ `sub` = `VAPID_SUBJECT`
  - `buildPushRequest(sub: PushSubscriptionKeys, payload: object, env, now: number, ttlSec = 86_400): Promise<Request>` ใส่ header `TTL`, `Urgency: high`, `Content-Encoding: aes128gcm` และ `Authorization`

- [ ] **Step 1: เขียน test ที่ fail**
  - **เทียบกับ RFC:** ใช้ test vector ของ RFC 8291 Appendix A (คัดลอกค่า key, salt และผลลัพธ์จาก RFC ตรงตัว)

```ts
it('encrypts the RFC 8291 Appendix A example byte for byte', async () => {
  const out = await encryptPayload(utf8('When I grow up, I want to be a watermelon'), RFC_SUB, RFC_FIXED);
  expect(b64url(out)).toBe(RFC_BODY);
});
it('VAPID JWT verifies with the public key and has aud, exp ≤ 24h and sub', async () => {});
it('buildPushRequest sets TTL, Urgency, Content-Encoding and Authorization', async () => {});
```

- [ ] **Step 2:** `npm run test:worker -- push-crypto` ต้อง FAIL
- [ ] **Step 3: เขียน `webpush.ts`** ด้วย WebCrypto ล้วน
  - ใช้ ECDH P-256, HKDF-SHA256, AES-128-GCM และ ECDSA P-256 แบบ IEEE P1363 สำหรับ JWT
  - ไม่เพิ่ม dependency
- [ ] **Step 4: `scripts/vapid-keys.mjs`** พิมพ์ `VAPID_PUBLIC_KEY` (raw base64url) และ `VAPID_PRIVATE_JWK` (JSON)
  - **ตั้ง secret ของ dev:** controller ตั้งด้วย `npx wrangler secret put VAPID_PRIVATE_JWK`
  - **ห้ามเก็บค่า:** ใน repo หรือที่อื่น
  - **`.dev.vars.example`:** มีแค่ชื่อ secret
- [ ] **Step 5:** test ต้อง PASS
- [ ] **Step 6: Commit** `feat: web push encryption and vapid`

### Task 10: Push — subscription, กฎการส่ง, badge และ push ของ activity (spec ข้อ 7.5)

**Files:**
- Create: `src/worker/push/rules.ts`, `src/worker/push/payload.ts`, `src/worker/http/push.ts`, `test/worker/push-rules.test.ts`, `test/worker/push-api.test.ts`
- Modify: `src/worker/do/userhub.ts`, `src/worker/do/chatroom.ts` (`fanOut` → `onRoomEvent`), `src/worker/index.ts`, `src/worker/http/sessions.ts` + `auth.ts` + `admin.ts` (ลบ subscription ของ session ที่ถูกยกเลิก), `src/client/socket.ts` (heartbeat)

**Interfaces:**
- Consumes: `buildPushRequest` (Task 9)
- Produces:
  - `rules.ts`:
    - `interface DeviceState { sessionId: string; visible: boolean; roomId: string | null; beatAt: number }`
    - `onScreen(d: DeviceState, now: number): boolean` คือ `visible && now − beatAt ≤ PRESENCE_STALE_MS`
    - `pushTargets(devices: DeviceState[], subs: { sessionId: string; endpoint: string }[], roomId: string | null, now: number): string[]` คืน endpoint ที่ต้องส่ง
  - `payload.ts`:
    - `messagePush(sender: string, msg: Message, unreadBadge: number): PushPayload`
    - `activityPush(row: ActivityRow, actorName: string | null, badge: number): PushPayload | null`
    - `PushPayload = { web_push: 8030; notification: { title: string; body: string; navigate: string; tag: string }; app_badge: number; data: { kind: string; roomId?: string; messageId?: string } }`
  - UserHub:
    - ตาราง `push_subs(endpoint TEXT PRIMARY KEY, session_id TEXT, p256dh TEXT, auth TEXT, created_at INTEGER, fails INTEGER DEFAULT 0)`
    - ตาราง `room_badge(room_id TEXT PRIMARY KEY, unread INTEGER)`
    - RPC: `pushSubscribe(sessionId, sub)`, `pushUnsubscribe(endpoint)`, `pushDropSessions(ids: string[])`, `pushTest(sessionId)`, `onRoomEvent(roomId: string, event: RoomEvent, unread: number)`
    - field `pushTransport: (r: Request) => Promise<Response>` ที่เทสต์เปลี่ยนได้ผ่าน `runInDurableObject`
  - HTTP:
    - `GET /api/push/config` → `{ publicKey }`
    - `PUT /api/push/subscription` body `{ endpoint, keys: { p256dh, auth } }` → 204
    - `DELETE /api/push/subscription` body `{ endpoint }` → 204
    - `POST /api/push/test` → 202 (จำกัด 5 ครั้งต่อ 10 นาที)

- [ ] **Step 1: เขียน test ที่ fail**

```ts
// push-rules.test.ts
it('no push to anyone when one device has the room on screen', () => {
  expect(pushTargets([dev('s1', true, 'r1', now)], subs('s1', 's2'), 'r1', now)).toEqual([]);
});
it('pushes to devices off screen when the room is open nowhere', () => {
  expect(pushTargets([dev('s1', true, 'r2', now)], subs('s1', 's2'), 'r1', now)).toEqual(['e-s2']);
});
it('a visible device whose heartbeat is 61 s old counts as off screen', () => {
  expect(pushTargets([dev('s1', true, 'r1', now - 61_000)], subs('s1'), 'r1', now)).toEqual(['e-s1']);
});
// push-api.test.ts
it('rejects an endpoint outside the push-service allowlist (https://127.0.0.1/x → 400)', async () => {});
it('a message from a friend pushes once per off-screen device with tag=roomId and app_badge', async () => {});
it('a room with notify=none sends no push and is left out of app_badge', async () => {});
it('410 from the push service deletes that subscription', async () => {});
it('revoking a session deletes its subscriptions', async () => {});
it('friend.request, friend.accepted, login.request and admin.storage rows push; login.new does not', async () => {});
```

- [ ] **Step 2:** `npm run test:worker -- push` ต้อง FAIL
- [ ] **Step 3: เขียน**
  - **ChatRoom:**
    - **เมื่อมี event `message.created`, `message.deleted` หรือ `member.read`:** นับ unread ของแต่ละสมาชิก แล้วเรียก `hub.onRoomEvent(roomId, event, unread)` แทน `deliver`
    - **event อื่น:** ส่งแบบเดิม
  - **UserHub `onRoomEvent`:**
    - ส่ง `{t:'events'}` ให้ทุก socket แล้วเก็บ `room_badge`
    - **ส่ง push เมื่อเข้าเงื่อนไขทั้งหมด:** เป็น `message.created` ของคนอื่น, D1 `room_members.notify = 'all'` และ `pushTargets` ไม่ว่าง
    - **badge:** ผลรวม `room_badge.unread` ของห้องที่ `notify = 'all'` (ถาม D1 ครั้งเดียว)
    - ชื่อผู้ส่งอ่านจาก D1
  - **ข้อความใน push (draft):**
    - **ข้อความใหม่:** title = ชื่อผู้ส่ง, body = ข้อความ 120 ตัวแรก ถ้าเป็นไฟล์แนบ (Task 13) ใช้ "ส่งรูป" / "ส่งรูป N รูป" / "ส่งวิดีโอ" / "ส่งไฟล์ <ชื่อ>"
    - **`friend.request`:** "<ชื่อ> ขอเป็นเพื่อน" → `/activity`
    - **`friend.accepted`:** "<ชื่อ> รับคำขอเป็นเพื่อนแล้ว" → `/activity`
    - **`login.request`:** "<อุปกรณ์> ขอเข้าบัญชีของคุณ" body "เปิดแอปเพื่ออนุญาตหรือปฏิเสธภายใน 5 นาที" → `/activity` (tag `login`)
    - **`admin.storage`:** "พื้นที่ไฟล์ใช้ไป 8 GB แล้ว" → `/more/admin`
    - **ทดสอบ:** "ทดสอบการแจ้งเตือน" body "ถ้าเห็นข้อความนี้ แจ้งเตือนใช้ได้แล้ว"
  - **endpoint allowlist:** `https:` เท่านั้น และ host ต้องลงท้ายด้วย `push.apple.com`, `fcm.googleapis.com`, `notify.windows.com` หรือ `push.services.mozilla.com`
  - **ผลจาก push service:**
    - **404 หรือ 410:** ลบ subscription นั้น
    - **429 หรือ 5xx:** เพิ่ม `fails` และลบเมื่อครบ 10
  - **`kickSessions` และ `kickAll`:** เรียก `pushDropSessions` ด้วย
  - **client `socket.ts`:** ส่ง `presence` ซ้ำทุก `PRESENCE_BEAT_MS` ขณะ `visibilityState === 'visible'` ทำคู่กับ ping (auto-response ping ไม่ปลุก DO จึงอัปเดต `beatAt` ไม่ได้)
- [ ] **Step 4:** test ใหม่และ `sync.test.ts`, `userhub.test.ts`, `activity.test.ts` ต้อง PASS
- [ ] **Step 5: Commit** `feat: push subscriptions, delivery rules and badge`

### Task 11: Service worker และ push ฝั่ง client (ยังไม่มีหน้าจอ)

**Files:**
- Create: `src/sw/sw.ts`, `src/sw/handlers.ts`, `tsconfig.sw.json`, `src/client/push/push.ts`, `public/_headers`, `test/client/sw-handlers.test.ts`, `test/client/push.test.ts`
- Modify: `vite.config.ts` (input `sw` ออกเป็น `sw.js` ที่ root ของ dist ไม่มี hash), `scripts/check-dist.mjs` (ต้องมี `dist/client/sw.js`), `package.json` (typecheck รวม `tsconfig.sw.json`), `src/client/main.tsx` (register เมื่อ `import.meta.env.PROD`), `src/client/rooms.tsx` (badge และปิดแจ้งเตือน), `src/client/nav/NavProvider.tsx` (รับ `{t:'open', url}` จาก SW), `src/client/session.tsx` (ออกจากระบบแล้ว unsubscribe)

**Interfaces:**
- Consumes: API ของ Task 10
- Produces:
  - `handlers.ts` (pure):
    - `toNotification(payload: unknown): { title: string; options: NotificationOptions } | null` ตั้ง `tag`, `renotify: true` และ `data`
    - `clickTarget(data: unknown): string` คืน path และถ้าค่าไม่ถูกต้องคืน `/`
  - `push.ts`:
    - `pushSupport(): 'ok' | 'needs-install' | 'unsupported' | 'denied'`
    - `enablePush(): Promise<'on' | 'denied' | 'failed'>` ต้องเรียกจากการกดของผู้ใช้เท่านั้น
    - `disablePush(): Promise<void>`
    - `isPushOn(): Promise<boolean>`
    - `resyncPush(): Promise<void>` ส่ง subscription เดิมไปผูกกับ session ปัจจุบันตอนแอปเปิด
    - `setBadge(n: number): void`
    - `closeRoomNotifications(roomId: string, messageId?: string): Promise<void>`

- [ ] **Step 1: เขียน test ที่ fail**

```ts
it('toNotification keeps tag=roomId, renotify, body and navigate from a declarative payload', () => {});
it('toNotification returns null for junk', () => {});
it('clickTarget only allows same-origin paths (no "//evil.com", no "https://…")', () => {});
it('pushSupport is needs-install on iOS Safari outside standalone', () => {});
it('badge = sum of unread over rooms with notify=all', () => {});
```

- [ ] **Step 2:** `npm run test:client -- sw-handlers push` ต้อง FAIL
- [ ] **Step 3: เขียน SW**
  - `push` → `showNotification` และ `setAppBadge(app_badge)`
  - `notificationclick` → focus หน้าต่างที่เปิดอยู่แล้ว `postMessage({t:'open', url})` ถ้าไม่มีหน้าต่างให้ `clients.openWindow(url)`
  - `install` / `activate` → `skipWaiting` และ `clients.claim`
  - **ไม่มี `fetch` handler ใน task นี้**
  - **`public/_headers`:** `/sw.js` ได้ `Cache-Control: no-cache`
- [ ] **Step 4: เขียน client**
  - เปิดแอปหรือ rooms เปลี่ยน → `setBadge(ผลรวม)`
  - ได้ `member.read` ของตัวเองหรือเปิดห้องบนจอ → `closeRoomNotifications(roomId)`
  - ได้ `message.deleted` → ปิดแจ้งเตือนที่ `data.messageId` ตรงกัน
  - ออกจากระบบ → `disablePush()` ก่อนเรียก `/api/logout`
- [ ] **Step 5:** test ต้อง PASS แล้วรัน `npm run typecheck && npm run build` ซึ่ง `check-dist` ต้องเจอ `sw.js`
- [ ] **Step 6: Commit** `feat: service worker for push and client push helpers`

### Task 12: หน้าจอการแจ้งเตือน (Figma P9)

**Files:**
- Create: `src/client/screens/more/Notifications.tsx`
- Modify: `src/client/nav/routes.ts` (`/more/notifications`), `src/client/screens/More.tsx` (แถว "การแจ้งเตือน" ในกลุ่มแอป), `src/client/screens/Chats.tsx` (แถบชวนเปิด), `src/client/lib/onboarding.ts` (จำว่ากดปิดแถบแล้ว), `test/client/nav.test.ts`, `test/client/onboarding.test.ts`

**Interfaces:**
- Consumes: `pushSupport`, `enablePush`, `disablePush`, `isPushOn` (Task 11), `POST /api/push/test`

- [ ] **Step 1: เขียน test ที่ fail**
  - `fromRoute('/more/notifications')` → แท็บเพิ่มเติม และ stack `['/', '/more', '/more/notifications']`
  - `shouldOfferPush({ support: 'ok', on: false, dismissed: false })` → `true` ส่วน `dismissed: true` → `false`
- [ ] **Step 2: ทำหน้าตาม Figma P9**
  - **switch "การแจ้งเตือนบนเครื่องนี้":** เปิดต้องเรียก `enablePush` จากการกดเท่านั้น
  - **ข้อความตามสถานะ (draft):**
    - **เครื่องบล็อกไว้:** "เครื่องนี้ปิดการแจ้งเตือนของแอปไว้ เปิดได้ที่การตั้งค่าของเครื่อง"
    - **ต้องติดตั้งก่อน:** "ติดตั้งแอปบนหน้าจอโฮมก่อน ถึงจะรับแจ้งเตือนได้" พร้อมลิงก์ `/install`
  - **ปุ่ม "ส่งแจ้งเตือนทดสอบ"**
  - **หมายเหตุใต้กลุ่ม:** "ปิดแจ้งเตือนรายห้องได้ที่หน้าของเพื่อน"
  - **แถบในแท็บแชท:** "เปิดการแจ้งเตือน จะได้ไม่พลาดข้อความ" มีปุ่ม "เปิด" กับ ✕ (draft)
- [ ] **Step 3:** `npm run typecheck && npm run build && npm test` ต้องผ่าน
  - controller ตรวจใน Browser pane ว่าแถว หน้า และแถบแสดงถูกตามสถานะ
- [ ] **Step 4: Commit** `feat: notification settings and enable prompt`

### Task 13: ไฟล์ฝั่ง server — R2, อัป, เสิร์ฟ, เพดาน และการลบ (spec ข้อ 6.5, 6.6, 7.4)

**Files:**
- Create: `migrations/0004_attachments.sql`, `src/shared/files.ts`, `src/worker/files/service.ts`, `src/worker/files/serve.ts`, `src/worker/http/files.ts`, `test/worker/files.test.ts`, `test/worker/files-serve.test.ts`
- Modify: `src/shared/protocol.ts`, `src/shared/limits.ts`, `src/worker/env.ts` (`FILES: R2Bucket`, var override ของเพดาน), `src/worker/do/chatroom.ts`, `src/worker/do/userhub.ts` (`parseClientMsg` และ `routeSend`), `src/worker/push/payload.ts` (คำของไฟล์แนบใน push), `src/worker/http/admin.ts` (ลบไฟล์ตอนลบบัญชี และ `GET /api/admin/storage`), `src/worker/cron.ts` (`orphanUploads`)

**Interfaces:**
- Produces:
  - **migration 0004:**
    - ตาราง `attachments(id TEXT PRIMARY KEY, room_id TEXT, uploader_id TEXT NOT NULL, purpose TEXT NOT NULL /* message|preview|avatar */, r2_key TEXT NOT NULL, thumb_key TEXT, mime TEXT NOT NULL, size INTEGER NOT NULL, thumb_size INTEGER NOT NULL DEFAULT 0, name TEXT, width INTEGER, height INTEGER, duration_ms INTEGER, placeholder TEXT, status TEXT NOT NULL /* uploading|ready|attached */, message_id TEXT, created_at INTEGER NOT NULL, deleted_at INTEGER)`
    - index `(room_id)`, `(uploader_id)` และ `(status, created_at)`
    - ตาราง `app_state(key TEXT PRIMARY KEY, value TEXT NOT NULL)`
  - **`files.ts` (shared):**
    - `type AttachmentKind = 'image' | 'video' | 'file'`
    - `interface Attachment { id: string; kind: AttachmentKind; mime: string; size: number; name: string | null; width: number | null; height: number | null; durationMs: number | null; placeholder: string | null; hasThumb: boolean }`
    - `sniffMime(head: Uint8Array): string | null` รู้จัก JPEG, PNG, GIF, WebP, MP4/M4V และ QuickTime ถ้าไม่รู้จักคืน null
    - `isInlineMime(m: string): boolean`
  - **`protocol.ts`:**
    - `Message.attachments: Attachment[]` (คง `attachmentIds` ไว้ด้วย)
    - `ClientMsg send` เพิ่ม `attachmentIds?: string[]` ถ้ามีไฟล์แนบ text เป็น `''` ได้
  - **HTTP:**
    - `POST /api/rooms/:id/attachments` body `{ kind, mime, size, name?, width?, height?, durationMs?, placeholder?, hasThumb }` → 201 `{ id }` หรือ 507 `{ error: 'storage_full' }` หรือ 413
    - `PUT /api/attachments/:id/blob` (stream ต้องมี `Content-Length`) → 204
    - `PUT /api/attachments/:id/thumb` (≤ `THUMB_MAX_BYTES`) → 204
    - `GET /api/files/:id` และ `GET /api/files/:id/thumb`
    - `GET /api/admin/storage` → `{ usedBytes, warnBytes, blockBytes }`
  - **service:**
    - `storageUsed(env): Promise<number>` คือ `SUM(size + thumb_size) WHERE deleted_at IS NULL`
    - `deleteAttachments(env, ids: string[]): Promise<void>` ตั้ง `deleted_at`, ลบ R2 ทั้งไฟล์และ thumb แล้วเช็กเพดานเตือนใหม่
    - `deleteUserFiles(env, userId)`

- [ ] **Step 1: เขียน test ที่ fail**

```ts
// files.test.ts
it('upload flow: create → PUT blob → PUT thumb → send with attachmentIds → peer gets message.attachments', async () => {});
it('size comes from R2 and mime from the bytes: a PNG declared as image/jpeg is stored as image/png', async () => {});
it('unknown bytes declared as image/jpeg are stored as application/octet-stream (download only)', async () => {});
it('blob over FILE_MAX_BYTES or Content-Length mismatch → 413 and nothing stays in R2', async () => {});
it('only the uploader can PUT, only to a room they can send in, and only attachments of that room can be sent', async () => {});
it('more than 10 attachmentIds → nack invalid', async () => {});
it('push body for attachments: "ส่งรูป", "ส่งรูป 3 รูป", "ส่งวิดีโอ", "ส่งไฟล์ report.pdf"', async () => {});
it('crossing STORAGE_WARN_BYTES adds one admin.storage activity per admin, once', async () => {});
it('at STORAGE_BLOCK_BYTES a new upload gets 507 storage_full but text still sends', async () => {});
it('unsend deletes the R2 objects, lowers storageUsed and /api/files/:id becomes 404', async () => {});
it('admin delete account deletes that user\'s files from R2', async () => {});
it('cron deletes uploads not attached after 24 h', async () => {});
// files-serve.test.ts
it('non-member gets 404 (same as missing), member gets 200', async () => {});
it('Range: bytes=0-99 → 206 with Content-Range and 100 bytes', async () => {});
it('headers: nosniff, CSP sandbox, private immutable cache; non-media → Content-Disposition attachment', async () => {});
```

- [ ] **Step 2:** `npm run test:worker -- files` ต้อง FAIL
- [ ] **Step 3: เขียน migration 0004** แล้ว `npm run db:migrate:local`
- [ ] **Step 4: เขียน service, route และ serve ตาม Interfaces**
  - **key ใน R2:** `m/<roomId>/<attachmentId>` และ `m/<roomId>/<attachmentId>.t`
  - **ตอน PUT blob:**
    - `put(key, req.body)` โดยไม่ buffer
    - อ่าน 16 ไบต์แรกด้วย `get(key, { range: { length: 16 } })` แล้วตั้ง `mime` จริงด้วย `sniffMime`
    - อ่าน `size` จาก `head()`
    - ตั้ง `status = 'ready'`
  - **ตอนสร้างแถว:** นับขนาดที่บอกมาเข้าไปในพื้นที่ทันที เพื่อจองไว้ก่อนอัป
- [ ] **Step 5: ต่อเข้ากับข้อความ**
  - **`parseClientMsg` ของ `send`:** รับ `attachmentIds` ที่เป็น array ของ string และ `text` ว่างได้เมื่อมีไฟล์แนบ
  - **`UserHub.routeSend`:** ตรวจ `attachmentIds` กับ D1 ทั้งหมด (ผู้อัป ห้อง และ status `ready` หรือ `attached` ที่ `message_id` เดียวกัน) แล้วส่ง `Attachment[]` ให้ ChatRoom
  - **`ChatRoom.send`:**
    - เก็บ JSON ลงคอลัมน์ใหม่ `messages.attachments` โดยเช็ก `PRAGMA table_info` ก่อน `ALTER … ADD COLUMN`
    - ข้อความที่มีไฟล์แนบได้ `type = 'attachment'`
  - **หลัง ack:** ตั้ง `status = 'attached'` และ `message_id`
  - **ตอน unsend:** เรียก `deleteAttachments` ด้วย `ctx.waitUntil`
  - **`scrubEvents`:** ล้าง `attachments` ของข้อความนั้นด้วย
- [ ] **Step 6:** test ทั้งหมดต้อง PASS
- [ ] **Step 7: Commit** `feat: attachments on r2 with storage caps`

### Task 14: ไฟล์ฝั่ง client — ย่อรูป ภาพปก อัป และคิวส่ง

**Files:**
- Create: `src/client/files/resize.ts`, `src/client/files/video.ts`, `src/client/files/upload.ts`, `src/client/files/outbox.ts`, `test/client/resize.test.ts`, `test/client/outbox.test.ts`
- Modify: `src/client/api.ts`, `src/client/rooms.tsx` (ส่งข้อความที่มีไฟล์), `src/client/store.ts` (`addPending` รับ `attachments` ของเครื่องเอง)

**Interfaces:**
- Consumes: HTTP ของ Task 13 และผล spike ของ Task 3
- Produces:
  - `fitWithin(w: number, h: number, edge: number): { w: number; h: number }`
  - `prepareImage(file: File): Promise<PreparedFile | null>` คืน null เมื่อย่อไม่ได้ ผู้เรียกต้องส่งเป็นไฟล์แทน
  - `prepareVideo(file: File): Promise<PreparedFile>`
  - `prepareFile(file: File): PreparedFile`
  - `PreparedFile = { kind: AttachmentKind; blob: Blob; thumb: Blob | null; placeholder: string | null; width: number | null; height: number | null; durationMs: number | null; name: string | null; mime: string }`
  - `uploadOne(roomId: string, p: PreparedFile, onProgress: (sent: number, total: number) => void, signal: AbortSignal): Promise<string>` ใช้ XHR เพื่อให้ได้ progress และคืน attachmentId
  - `Outbox`: `enqueue(roomId, messageId, files: PreparedFile[], text: string)` สถานะ `preparing | uploading(pct) | sending | failed`, `retry(messageId)`, `cancel(messageId)` เมื่ออัปครบจึงส่ง socket `send` ด้วย messageId เดิม

- [ ] **Step 1: เขียน test ที่ fail**

```ts
it('fitWithin keeps aspect and never upscales', () => {
  expect(fitWithin(8064, 6048, 2048)).toEqual({ w: 2048, h: 1536 });
  expect(fitWithin(800, 600, 2048)).toEqual({ w: 800, h: 600 });
});
it('a file over FILE_MAX_BYTES is refused before upload with reason too_big', () => {});
it('outbox: upload failure → failed; retry reuses the same messageId and skips files already uploaded', async () => {});
it('outbox: 507 storage_full → failed with reason storage_full and no retry offered', async () => {});
it('more than 10 files are split into messages of 10', () => {});
```

- [ ] **Step 2:** `npm run test:client -- resize outbox` ต้อง FAIL
- [ ] **Step 3: เขียนตาม Interfaces**
  - **ย่อรูป:** `createImageBitmap` แบบ `from-image` แล้วออกเป็น JPEG คุณภาพ 0.85
  - **placeholder:** `toDataURL('image/jpeg', 0.5)` ที่ 24 px ต้องไม่เกิน `PLACEHOLDER_MAX_CHARS`
  - **ส่งเป็นไฟล์:** `prepareFile` ไม่ย่อ
  - **HEIC:** ให้เป็น `kind: 'file'`
- [ ] **Step 4:** test ต้อง PASS
- [ ] **Step 5: Commit** `feat: client image resize, upload and outbox`

### Task 15: หน้าจอไฟล์ — แนบ ฟอง สถานะ และพื้นที่ (Figma P1–P6, P10)

**Files:**
- Create: `src/client/components/AttachPicker.tsx`, `src/client/components/AttachmentBubble.tsx`
- Modify: `src/client/components/Composer.tsx`, `src/client/components/MessageItem.tsx`, `src/client/components/room/Timeline.tsx`, `src/client/lib/roomPreview.ts` (ตัวอย่างข้อความ "รูป" / "วิดีโอ" / "ไฟล์"), `src/client/components/AdminPanel.tsx` (แถบพื้นที่), `test/client/lib.test.ts`

**Interfaces:**
- Consumes: `Outbox` (Task 14), `Attachment` (Task 13)
- Produces: `albumLayout(n: number): { cols: number; rows: number; spans: number[] }` และ `bubbleBox(a: Attachment, maxW: number): { w: number; h: number }` ใช้จองพื้นที่ตามสัดส่วนจริง

- [ ] **Step 1: เขียน test ที่ fail**
  - `albumLayout` ตั้งแต่ 1 ถึง 10 รูป
  - `bubbleBox` ของรูปแนวตั้ง 3:4 ที่ `maxW` 262 ต้องได้ `{ w: 262, h: 349 }` และสูงไม่เกิน 1.5 เท่าของความกว้าง
  - `roomPreview` ของข้อความที่มีรูป 3 รูป → "รูป 3 รูป"
- [ ] **Step 2: ทำ UI ตาม Figma**
  - **ฟองรูป:**
    - จองพื้นที่ด้วย `bubbleBox` และแสดง placeholder เบลอ
    - โหลด `/api/files/:id/thumb` (ไม่มี thumb ใช้ตัวเต็ม) แล้วจางเข้า (ไม่มีแอนิเมชันเมื่อเปิดลด motion)
  - **ฟองไฟล์:** แตะแล้วดาวน์โหลด
  - **สถานะการส่ง:** กำลังอัปแสดงเปอร์เซ็นต์ อัปไม่สำเร็จแสดงบรรทัด `danger` "อัปโหลดไม่สำเร็จ · แตะเพื่อลองใหม่"
  - **ไฟล์ที่ถูกลบ (404):** "ไฟล์นี้ถูกลบแล้ว"
  - **พื้นที่เต็ม:** toast "พื้นที่เก็บไฟล์ของแอปเต็มแล้ว ตอนนี้ส่งได้แค่ข้อความ"
  - **ไฟล์ใหญ่เกิน:** "ไฟล์ใหญ่เกิน 100 MB" (draft)
- [ ] **Step 3:** `npm run typecheck && npm run build && npm test` ต้องผ่าน
  - controller ตรวจใน Browser pane บน dev แบบ throttle เน็ตเป็น Slow 3G ว่าหน้าจอไม่กระโดดตอนรูปโหลดเสร็จ
- [ ] **Step 4: Commit** `feat: attachment picker, bubbles and storage states`

### Task 16: Viewer เต็มจอ (Figma P7, spec ข้อ 7.4)

**Files:**
- Create: `src/client/components/Viewer.tsx` (lazy chunk)
- Modify: `src/client/screens/Room.tsx`, `src/client/nav/stack.ts` (viewer เป็นชั้นบน stack เพื่อให้ back ปิดได้ ตามผล Task 3)

**Interfaces:**
- Produces: `viewerItems(messages: LocalMessage[], startId: string): { items: Attachment[]; index: number }` รวมรูปและวิดีโอของห้องที่โหลดอยู่ เรียงตาม seq

- [ ] **Step 1: เขียน test ที่ fail**
  - `viewerItems` ข้ามข้อความที่ถูกยกเลิกส่งและข้ามไฟล์ที่ไม่ใช่สื่อ
  - back ใน viewer ปิด viewer โดยไม่ออกจากห้อง (`nav.test.ts`)
- [ ] **Step 2: ทำตาม Figma P7**
  - **รูป:** ปัดซ้ายขวาเปลี่ยนรูป และ pinch-zoom ด้วย CSS `touch-action` ตามผล spike
  - **วิดีโอ:** ใช้ `<video controls playsinline>`
  - **บันทึก:** `navigator.share({ files })` ถ้าไม่รองรับให้ดาวน์โหลด
  - **คีย์บอร์ด:** ← → และ Escape ใช้ได้ และโฟกัสต้องคืนให้ฟองที่เปิด
- [ ] **Step 3:** `npm run typecheck && npm run build && npm test` ต้องผ่าน
- [ ] **Step 4: Commit** `feat: full-screen media viewer`

### Task 17: เครื่องมือกู้ DO, reset เมื่อ cursor ล้ำหน้า, ซ้อมบน dev และ runbook

**Files:**
- Create: `src/worker/http/restore.ts`, `test/worker/restore.test.ts`, `docs/runbooks/restore.md`
- Modify: `src/worker/do/chatroom.ts`, `src/worker/do/userhub.ts`, `src/worker/env.ts` (`RESTORE_TOKEN?: string`), `src/worker/index.ts`

**Interfaces:**
- Produces:
  - RPC บน `ChatRoom` และ `UserHub`:
    - `pitrBookmark(at: number): Promise<string>` อ่านอย่างเดียว
    - `pitrRestore(bookmark: string): Promise<string>` คืน undo bookmark แล้วเรียก `ctx.abort()` หลังตอบ
  - RPC ของ object ทดสอบบน `ChatRoom` ซึ่งใช้ได้เฉพาะ object ที่ไม่มี `meta.room_id`:
    - `drillWrite(marker: string)`
    - `drillRead(): Promise<string[]>`
    - `drillWipe()` (`deleteAll`)
  - HTTP (คนเรียกคือ controller ด้วย `curl` จากเครื่องของ Jean จึงไม่ต้องใช้ session ของใคร):
    - **สิทธิ์:**
      - ต้องมี header `X-Restore-Token` ที่ตรงกับ `RESTORE_TOKEN` (เทียบแบบ constant-time) และมี `Origin` ตรงกับ host
      - ถ้าไม่ได้ตั้ง secret ให้ตอบ 404 เสมอ
      - ทุกครั้งที่เรียกให้พิมพ์ log หนึ่งบรรทัด
    - `POST /api/restore/bookmark` body `{ cls: 'room' | 'hub', name: string, at: number }`
    - `POST /api/restore/apply` body `{ cls, name, bookmark }`
      - **ถ้าเป็น room:** หลัง apply ให้เรียก `announceRoomReset(env, roomId)` ซึ่งส่ง `{ t: 'reset', roomId }` ไปที่ hub ของสมาชิกทุกคนตาม D1 เพื่อให้เครื่องที่ต่ออยู่โหลดห้องใหม่
      - **ถ้าเป็น hub:** ปิด socket ทั้งหมดของ hub นั้นด้วย code 1012 เพื่อให้เครื่องต่อใหม่และส่ง `hello`
    - `POST /api/restore/drill` body `{ name, op: 'write' | 'read' | 'wipe', marker? }` เฉพาะ `name` ที่ขึ้นต้นด้วย `drill-`
  - `ChatRoom.eventsSince` คืน `{ reset: true }` เมื่อ `cursor > lastCursor`

- [ ] **Step 1: เขียน test ที่ fail**

```ts
it('eventsSince with a cursor ahead of the room returns reset', async () => {});
it('a client whose cursor is ahead gets reset on hello, reloads, and sees messages sent after', async () => {});
it('restore routes: 404 without RESTORE_TOKEN set, 403 with a wrong token or a foreign Origin', async () => {});
it('announceRoomReset sends {t:"reset", roomId} to every connected member device', async () => {});
it('drill ops refuse a real room (one with meta.room_id) and names not starting with drill-', async () => {});
```

  PITR ใช้ในเครื่องไม่ได้ (เอกสาร Cloudflare บอกว่าไม่รองรับ local) test จึงครอบคลุมแค่สิทธิ์และ drill ส่วนการกู้จริงตรวจบน dev ใน Step 4

- [ ] **Step 2:** `npm run test:worker -- restore sync` ต้อง FAIL
- [ ] **Step 3: เขียนตาม Interfaces** แล้ว test ต้อง PASS และ commit `feat: restore tooling and reset for cursors ahead`
- [ ] **Step 4: controller ซ้อมบน dev ตามร่าง runbook**
  1. **ตั้ง token:** สุ่มค่าใหม่ใส่ตัวแปร shell แล้ว `wrangler secret put RESTORE_TOKEN` (dev) จากนั้น deploy dev
  2. **D1:**
     - `npx wrangler d1 time-travel info null-chat-dev` จด bookmark B0 กับจำนวนแถวของทุกตาราง
     - ใส่แถว `rate_limits('drill:<ts>')`
     - `time-travel restore --bookmark=B0` จด undo bookmark
     - ตรวจว่าแถวทดสอบหายและจำนวนแถวตรงกับที่จด
  3. **DO ทดสอบ:**
     - `drill write A`
     - ขอ bookmark ที่ "ตอนนี้"
     - `drill write B`
     - apply bookmark
     - `drill read` ต้องได้ `[A]`
     - `drill wipe`
  4. **ห้องจริงบน dev:**
     - สองบัญชีทดสอบคุยกัน 5 ข้อความ
     - กู้ห้องกลับไปตอนมี 3 ข้อความ
     - เครื่องที่เปิดค้างต้อง reset แล้วเห็น 3 ข้อความ
     - ส่งข้อความใหม่แล้วทั้งสองเครื่องเห็นตรงกัน
  5. **ปิด token:** `wrangler secret delete RESTORE_TOKEN` (dev) แล้วต้องได้ 404 จาก `/api/restore/bookmark`
- [ ] **Step 5: เขียน `docs/runbooks/restore.md`** ประกอบด้วย
  - คำสั่งจริงของแต่ละขั้น
  - **กู้ให้ตรงเวลาเดียวกัน:** D1 และ DO ต้องกู้ไปที่เวลาเดียวกัน ถ้าไม่ตรง ห้องที่สร้างหลังเวลานั้นจะมีอยู่ใน DO แต่ไม่มีใน D1
  - **กู้ UserHub:** ทำให้ activity และ push subscription ย้อน แต่การยกเลิก session ยึดตาม D1
  - **R2:** กู้ไม่ได้
  - **D1 Time Travel บน Workers Free:** ย้อนได้ 7 วัน
  - **DO PITR:** ย้อนได้ 30 วัน
- [ ] **Step 6: Commit** `docs: restore runbook and dev drill results`

### Task 18: ตรวจรับรอบ 1 บน dev (Jean, iPhone แอปบนหน้าจอโฮม + Mac)

**Files:**
- Modify: ท้ายไฟล์แผนนี้ หัวข้อ "ผลตรวจรับรอบ 1 (Task 18)"

- [ ] **Step 1: controller เตรียม dev**
  - `npm run db:migrate:dev && npm run build && npx wrangler deploy`
  - `curl -s https://null-chat-dev.purin-tae1997.workers.dev/api/health` ต้องได้ `{"ok":true}`
  - สมัครบัญชีทดสอบบน dev ได้ตามปกติ
- [ ] **Step 2: Jean ตรวจตาม checklist**
  - [ ] เปิดแจ้งเตือนจากแถบในแท็บแชทได้ทั้ง iPhone และ Mac และปุ่มทดสอบส่งถึง
  - [ ] ปิดแอปแล้วอีกบัญชีส่ง 3 ข้อความ: มีแจ้งเตือนเดียวต่อห้องที่อัปเดตตามข้อความล่าสุด, แตะแล้วเปิดห้องนั้น และตัวเลขบนไอคอนถูก
  - [ ] เปิดห้องนั้นอยู่บน Mac: iPhone ไม่ได้ push / เปิดห้องอื่นบน Mac: Mac ขึ้น toast ในแอปและ iPhone ได้ push
  - [ ] ปิดแจ้งเตือนห้อง: ไม่มี push และตัวเลขบนไอคอนไม่นับห้องนั้น
  - [ ] คำขอเป็นเพื่อนและเครื่องใหม่ขอเข้ามี push และแตะแล้วไปแท็บการแจ้งเตือน
  - [ ] ส่งรูปจากกล้อง, อัลบั้ม 4 รูป, วิดีโอ 30 วินาที, PDF และ "ส่งเป็นไฟล์": อีกฝั่งเห็นรูปเบลอที่จองพื้นที่ไว้ก่อน และหน้าไม่กระโดด
  - [ ] viewer: ซูม ปัด บันทึกรูป เล่นวิดีโอ และปิดด้วยการปัดหรือปุ่มได้
  - [ ] ยกเลิกส่งรูป: หายทั้งสองฝั่ง และตัวเลขในหน้า admin ลดลง
  - [ ] โหมดเครื่องบินระหว่างอัป: ขึ้นว่าอัปไม่สำเร็จ แตะแล้วส่งต่อได้ และไม่มีข้อความเบิ้ล
  - [ ] เพดาน: controller deploy dev ชั่วคราวด้วย `STORAGE_WARN_BYTES` และ `STORAGE_BLOCK_BYTES` ต่ำ ๆ แล้ว Jean เห็นการเตือน admin และข้อความว่าพื้นที่เต็ม จากนั้น deploy กลับค่าเดิม
  - [ ] ผลตรวจรับของแผน 1 และแผน UI ไม่ถอยหลัง: เลื่อนบน iOS, คีย์บอร์ด, เมนู และ dark mode
- [ ] **Step 3:** บันทึกผลและสิ่งที่ Jean ตัดสินลงท้ายไฟล์ แล้ว commit `docs: plan 2 round 1 acceptance`

### Task 19: ขึ้น prod รอบ 1 และซ้อมกู้บน prod (ด่าน) — ต้องได้คำอนุมัติจาก Jean สองครั้ง

> **ห้ามเริ่ม step ไหนของ task นี้จนกว่า Jean จะพิมพ์อนุมัติในแชท:**
> - **ครั้งที่ 1:** อนุมัติการ deploy (Step 1–4)
> - **ครั้งที่ 2:** อนุมัติช่วงเวลาซ้อมกู้ที่ Jean จะไม่ใช้แอป 15 นาที (Step 5–8)

**Files:**
- Modify: ท้ายไฟล์แผนนี้ หัวข้อ "ผล prod รอบ 1 และซ้อมกู้ (Task 19)", `README.md` (Production deploy: R2, secret, cron, push)

- [ ] **Step 1: ตั้ง secret ของ prod** (ค่าไม่ผ่านแชทและไม่อยู่ที่ไหนนอก Cloudflare)
  - `node scripts/vapid-keys.mjs` ส่ง private key ต่อเข้า `npx wrangler secret put VAPID_PRIVATE_JWK --env production` ทาง pipe โดยไม่พิมพ์ค่าออกมา
  - ใส่ `VAPID_PUBLIC_KEY` ของ prod ลงใน `wrangler.jsonc`
  - ยังไม่ตั้ง `RESTORE_TOKEN` (ตั้งใน Step 7)
- [ ] **Step 2: migration ของ prod**
  - `npm run db:migrate:prod` (0003, 0004 ซึ่งเพิ่มอย่างเดียว)
  - ก่อนรันต้องจด `wrangler d1 time-travel info null-chat --env production` ไว้เป็นจุดย้อน
- [ ] **Step 3: deploy** ด้วย `CLOUDFLARE_ENV=production npm run build && npx wrangler deploy`
- [ ] **Step 4: smoke test**
  - `GET /api/health` ได้ 200
  - `/sw.js` ได้ 200 และ `no-cache`
  - `/manifest.webmanifest` ได้ 200
  - Jean เปิดแอปบน iPhone และ Mac แล้วยังอยู่ในระบบ แชทเดิมอยู่ครบ
  - Jean เปิดแจ้งเตือนได้ และปุ่มทดสอบส่งถึง
- [ ] **Step 5: เตรียมซ้อม D1**
  - `npx wrangler d1 export null-chat --remote --env production --output <scratchpad>/prod-<ts>.sql` เก็บนอก repo และลบทิ้งหลังซ้อมผ่าน เพราะมี hash ของ session และรหัสผ่าน
  - จดจำนวนแถวของทุกตาราง และจด bookmark B0
- [ ] **Step 6: ซ้อม D1**
  - ใส่แถว `rate_limits('drill:<ts>', now, 0)`
  - `npx wrangler d1 time-travel restore null-chat --env production --bookmark=B0` จด undo bookmark
  - ตรวจว่าแถวทดสอบหาย จำนวนแถวตรงกับที่จด และแถวบัญชีของ Jean ยังอยู่
  - **ถ้าผิด:** restore ไปที่ undo bookmark ทันทีแล้วหยุด
- [ ] **Step 7: ซ้อม DO**
  - ตั้ง `RESTORE_TOKEN` ค่าสุ่มใหม่ของ prod ด้วย `wrangler secret put --env production`
  - ซ้อมด้วย object `drill-<date>` ตามขั้นเดียวกับ Task 17 Step 4.3
  - ขอ `pitrBookmark` ของห้องจริงของ Jean เวลา 1 ชั่วโมงก่อน ซึ่งเป็นการอ่านอย่างเดียว ไม่ apply เพื่อยืนยันว่า PITR ใช้ได้กับ object จริง
  - เสร็จแล้ว `wrangler secret delete RESTORE_TOKEN --env production` และ `/api/restore/bookmark` ต้องได้ 404
- [ ] **Step 8: ปิดการซ้อม**
  - Jean เปิดแอปแล้วทุกอย่างปกติ
  - ลบไฟล์ export
  - บันทึกผลลงท้ายไฟล์และ runbook
  - commit `docs: prod deploy 1 and restore drill`
- [ ] **Step 9: บอก Jean ว่าถึงด่านแล้ว** ชวนคนที่สองได้ และเตือนว่า:
  - **iPhone:** ต้องเป็น iOS 16.4 ขึ้นไป และ Add to Home Screen ก่อนสมัคร
  - **ตั้งรหัสผ่านไว้:** เผื่อลบไอคอนแอปออก จะได้กลับเข้ามาได้

---

## ระยะที่ 2 — หลังด่าน (Task 20–26)

### Task 20: Link preview ฝั่ง server (spec ข้อ 7.6)

**Files:**
- Create: `src/worker/preview/fetch.ts`, `test/worker/preview.test.ts`
- Modify: `src/shared/files.ts` (`LinkPreview`), `src/shared/protocol.ts` (`Message.linkPreview: LinkPreview | null`, `RoomEvent message.preview`), `src/worker/do/chatroom.ts`, `src/worker/files/service.ts` (purpose `preview`)

**Interfaces:**
- Consumes: `PREVIEW_MAX_HTML_BYTES` (Task 1), `deleteAttachments` (Task 13)
- Produces:
  - `interface LinkPreview { url: string; title: string | null; description: string | null; siteName: string | null; image: { id: string; width: number | null; height: number | null } | null }`
  - `RoomEvent { cursor; kind: 'message.preview'; id: string; preview: LinkPreview | null }`
  - `firstUrl(text: string): string | null`
  - `isBlockedHost(host: string): boolean`
  - `fetchLinkPreview(url: string, fetchImpl: typeof fetch): Promise<Omit<LinkPreview, 'image'> & { imageUrl: string | null } | null>`
  - field `previewFetch` บน ChatRoom ที่เทสต์เปลี่ยนได้

- [ ] **Step 1: เขียน test ที่ fail**

```ts
it.each(['localhost', '127.0.0.1', '10.0.0.5', '172.16.1.1', '192.168.1.1', '169.254.169.254', '100.64.0.1',
  '0.0.0.0', '[::1]', '[fc00::1]', '[fe80::1]', '[::ffff:127.0.0.1]', '2130706433', '0x7f000001', '017700000001',
  'printer.local', 'db.internal'])('blocks %s', (h) => expect(isBlockedHost(h)).toBe(true));
it('follows at most 3 redirects and checks each hop (redirect to 127.0.0.1 → null)', async () => {});
it('only http/https on ports 80/443; non-HTML → null; stops reading after PREVIEW_MAX_HTML_BYTES', async () => {});
it('reads og:* then twitter:* then <title>, decodes entities, trims title 200 / description 300', async () => {});
it('a sent message with a link gets one message.preview event; the image is stored as a preview attachment', async () => {});
it('editing to a different link replaces the preview; editing the link out sets preview null', async () => {});
it('unsend clears link_preview, scrubs message.preview events and deletes the preview image', async () => {});
it('a preview that finishes after unsend is dropped (no event, no R2 object)', async () => {});
```

- [ ] **Step 2:** `npm run test:worker -- preview` ต้อง FAIL
- [ ] **Step 3: เขียน**
  - **`fetch.ts`:**
    - ใช้ `redirect: 'manual'` และ `AbortSignal.timeout(PREVIEW_TIMEOUT_MS)`
    - อ่าน body ทีละส่วนจนถึงเพดานขนาด แล้ว parse ด้วย `HTMLRewriter`
  - **ChatRoom:**
    - หลัง `send` หรือ `edit` สำเร็จและมี `firstUrl` ให้รันใน `ctx.waitUntil`
    - **ดึงรูป:** ใช้กฎเดียวกันทุกข้อ ต้องไม่เกิน `PREVIEW_IMAGE_MAX_BYTES` และ `sniffMime` ต้องเป็นรูป ถ้าพื้นที่ถึงเพดานแล้วให้ข้ามรูป
    - **ก่อนเขียนผล:** ข้อความต้องยังไม่ถูกลบ และ `firstUrl` ต้องยังเป็น URL เดิม
    - **เขียนผล:** `messages.link_preview` แล้วต่อ event
  - **`scrubEvents`:** ล้าง `message.preview` ของ id นั้นด้วย
- [ ] **Step 4:** test ต้อง PASS
- [ ] **Step 5: Commit** `feat: link preview with ssrf guards and unsend scrub`

### Task 21: การ์ด link preview (Figma P8)

**Files:**
- Create: `src/client/components/LinkPreviewCard.tsx`
- Modify: `src/client/store.ts` (`applyOne` รับ `message.preview`), `src/client/components/MessageItem.tsx`, `test/client/store.test.ts`

- [ ] **Step 1: เขียน test ที่ fail**
  - `message.preview` ที่มาก่อนข้อความเข้า `pendingOps` แล้วนำมาใช้เมื่อข้อความมาถึง
  - `preview: null` ลบการ์ด
  - preview ของข้อความที่ถูกยกเลิกส่งแล้วถูกทิ้ง
- [ ] **Step 2: ทำการ์ดตาม Figma P8**
  - ทั้งการ์ดเป็นลิงก์ `target="_blank" rel="noopener noreferrer"`
  - รูปโหลดจาก `/api/files/:id`
  - ชื่อเว็บใช้ `siteName` ถ้าไม่มีใช้ host
- [ ] **Step 3:** `npm run typecheck && npm run build && npm test` ต้องผ่าน
- [ ] **Step 4: Commit** `feat: link preview card`

### Task 22: รูปโปรไฟล์ (Figma P11)

**Files:**
- Create: `migrations/0005_avatar.sql` (`ALTER TABLE users ADD COLUMN avatar_id TEXT`)
- Modify: `src/shared/types.ts` (`Me.avatarId`, `Peer.avatarId`), `src/shared/activity.ts` (`ActivityActor.avatarId`), `src/worker/http/auth.ts` (`PUT /api/me/avatar`, `DELETE /api/me/avatar`), ทุก query ที่สร้าง `Peer` หรือ `Me` (`presence.ts`, `friends/service.ts`, `http/activity.ts`, `auth/session.ts`), `src/worker/files/serve.ts`, `src/worker/http/admin.ts`, `src/client/ui/Avatar.tsx`, `src/client/screens/more/Profile.tsx`, `src/client/files/resize.ts` (`squareCrop`)

**Interfaces:**
- Produces:
  - `squareCrop(file: File, edge = AVATAR_EDGE): Promise<Blob | null>` ตัดกลางอัตโนมัติ หรือตามวิธีที่ Figma P11 เลือก
  - `PUT /api/me/avatar` รับ body เป็นรูป (≤ `THUMB_MAX_BYTES`, ต้อง `sniffMime` เป็นรูป) → 200 `{ avatarId }` แล้วลบรูปเดิม
  - **สิทธิ์ดูรูป:** ทุกคนที่ login แล้ว เพราะ id เป็น uuid v4 ที่เดาไม่ได้ (R74) และเห็นได้เฉพาะคนที่มีความสัมพันธ์กัน

- [ ] **Step 1: เขียน test ที่ fail**
  - เปลี่ยนรูปแล้ว R2 มีรูปเดียว
  - `GET /api/friends` และ `/api/rooms` ได้ `avatarId`
  - ลบบัญชีแล้วรูปหาย
  - รูปที่ไม่ใช่ภาพ → 400
- [ ] **Step 2:** apply migration ในเครื่องแล้วเขียน server จน test PASS
- [ ] **Step 3: `Avatar`**
  - แสดง `<img>` ขนาดเดิม (40/48/56/96) พร้อม `alt=""`
  - โหลดไม่ได้ให้กลับไปใช้ตัวอักษรย่อ
  - หน้าโปรไฟล์ทำตาม P11
- [ ] **Step 4:** `npm run typecheck && npm run build && npm test` ต้องผ่าน
- [ ] **Step 5: Commit** `feat: profile photos`

### Task 23: IndexedDB แยกตามบัญชี, แบบร่าง และการล้าง (spec ข้อ 7.1, 7.3)

**Files:**
- Create: `src/client/local/db.ts`, `src/client/local/persist.ts`, `src/client/local/drafts.ts`, `test/client/local-db.test.ts`, `test/client/drafts.test.ts`
- Modify: `package.json` (`idb` pin เวอร์ชันตรงตัว และ `fake-indexeddb` เป็น devDependency สำหรับเทสต์), `src/client/rooms.tsx` (hydrate จาก IDB ก่อนต่อ socket แล้วเก็บหลังเปลี่ยน debounce 500 ms), `src/client/session.tsx` (เก็บ `Me` ล่าสุด ถ้าเน็ตล่มให้เข้าโหมดออฟไลน์ ถ้าได้ 401 หรือ 4001 ให้ล้าง), `src/client/components/Composer.tsx`, `src/client/screens/Chats.tsx` (ป้ายแบบร่างตาม P12), `src/client/components/AttachmentBubble.tsx` (เก็บและอ่านรูปเล็กจาก IDB)

**Interfaces:**
- Produces:
  - `openAccountDb(userId: string): Promise<AccountDb>` ใช้ฐานชื่อ `nullchat:<userId>` และ store `rooms`, `messages` (key `[roomId, seq]`), `drafts`, `thumbs`, `meta`
  - `saveRoomSnapshot(db, roomId, state: RoomState): Promise<void>` เก็บ 200 ข้อความล่าสุด, `cursor` และ `members`
  - `loadRoomSnapshots(db): Promise<Record<string, RoomState>>`
  - `wipeAccount(userId: string): Promise<void>` ลบฐานและ key ของบัญชีนั้นใน `localStorage`
  - `wipeOtherAccounts(keepUserId: string): Promise<void>`
  - `useDraft(roomId): [string, (text: string) => void, () => void]`

- [ ] **Step 1: เขียน test ที่ fail**

```ts
it('snapshot keeps the newest 200 messages and the cursor they were applied up to', async () => {});
it('hydrate then hello with the snapshot cursor; events since apply on top without duplicates', async () => {});
it('wipeAccount removes messages, drafts and thumbs; signing in as B after A never reads A', async () => {});
it('401 from /api/me wipes the signed-in account; a network error boots offline from the cached Me', async () => {});
it('draft survives a reload, shows on the room row, and is removed on send or when emptied', async () => {});
```

- [ ] **Step 2:** `npm run test:client -- local-db drafts` ต้อง FAIL
- [ ] **Step 3: เขียนตาม Interfaces**
  - **ตอนเข้าบัญชีใหม่:** เรียก `wipeOtherAccounts`
  - **`indexedDB.databases()`:** ถ้าเบราว์เซอร์ไม่มี ให้อ่านรายชื่อจาก `localStorage['nc.accounts']`
- [ ] **Step 4:** test ต้อง PASS แล้วรัน `npm run typecheck && npm run build && npm test`
- [ ] **Step 5: Commit** `feat: per-account offline cache and drafts`

### Task 24: Service worker เก็บหน้าแอปไว้เปิดตอนออฟไลน์

**Files:**
- Modify: `src/sw/sw.ts`, `src/sw/handlers.ts`, `vite.sw.config.ts` (ฝังรายชื่อไฟล์ใน `/assets` และ version ลงใน `sw.js` ตอน build ของ SW หลัง build แอป ตาม R82), `test/client/sw-handlers.test.ts`

**Interfaces:**
- Produces: `routeFor(url: URL, mode: RequestMode): 'network-first-shell' | 'cache-first' | 'network-only'`

- [ ] **Step 1: เขียน test ที่ fail**
  - navigation → `network-first-shell`
  - `/assets/*` และ `/fonts/*` → `cache-first`
  - `/api/*`, `/sw.js` และ origin อื่น → `network-only`
- [ ] **Step 2: เขียน**
  - **`install`:** precache `index.html` และไฟล์ใน `/assets` ของ build นั้น
  - **navigation:** ลองเน็ตก่อน 3 วินาที ถ้าไม่ได้ใช้ `index.html` ที่ cache ไว้
  - **`activate`:** ลบ cache ของ version อื่น
  - **ไม่ cache:** `/api/*` และไฟล์ของผู้ใช้
  - **ตัวกัน chunk เก่าของแผน UI:** ต้องยังทำงานหลัง deploy
- [ ] **Step 3:** test ต้อง PASS แล้วรัน `npm run build`
  - controller ตรวจใน Browser pane: โหลดครั้งแรก → offline → รีโหลด แล้วต้องเห็นรายการแชทและข้อความจาก IDB พร้อมแถบออฟไลน์
- [ ] **Step 4: Commit** `feat: offline app shell`

### Task 25: ขนาด JS, re-render และของเล็กที่ยกมา

**Files:**
- Modify: `vite.config.ts` (`manualChunks` vendor = react, react-dom และส่วนของ `@ui-sdk/*` ที่หน้าเริ่มต้นโหลด (`$initial`) ตาม R89), `src/client/App.tsx` (lazy หน้าตอนยังไม่ login คือ Start, Created, HaveAccount, Waiting, Install และ AddLanding), `src/client/AppShell.tsx` + `src/client/rooms.tsx` (แยก context ข้อมูลกับ actions และ memo ราก tab), `src/client/lib/staleChunk.ts` (เช็ก origin), `scripts/check-dist.mjs` (งบ JS), `src/client/ui/` (`LoadError`, `MENU_SURFACE` ที่ใช้ร่วมกัน), `test/client/renders.test.ts`, `test/client/staleChunk.test.ts`

**Interfaces:**
- Produces: `check-dist` คำนวณขนาด gzip ของ JS เริ่มต้นตอน login อยู่ (entry และ static import ทั้งหมดจาก Vite manifest) ต้องต่ำกว่า **236 KB** และไม่มีคำเตือน chunk เกิน 500 kB

- [ ] **Step 1: เขียน test ที่ fail**
  - **`renders.test.ts`:** ใช้ React `<Profiler>` นับ render ของรากแท็บเพื่อน การแจ้งเตือน และเพิ่มเติม เมื่อมีข้อความใหม่ในห้องหนึ่ง ต้องได้ 0
  - **`staleChunk`:** script จาก origin อื่นที่โหลดไม่ได้ต้องไม่ทำให้รีโหลด
- [ ] **Step 2: เขียนจน test PASS**
  - วัดขนาดก่อนแก้และหลังแก้ แล้วเขียนตัวเลขลงข้อความ commit
- [ ] **Step 3:** `npm run build` ต้องผ่านงบ ถ้าไม่ถึงให้หยุดแล้วรายงานตัวเลขพร้อมสิ่งที่ใหญ่ที่สุด 5 อันดับ เพื่อให้ Jean ตัดสิน
- [ ] **Step 4: Commit** `perf: vendor chunk, lazy signed-out flow and fewer re-renders`

### Task 26: ตรวจรับรอบ 2, ขึ้น prod รอบ 2 และเก็บงาน — ต้องได้คำอนุมัติจาก Jean ก่อน deploy prod

**Files:**
- Modify: ท้ายไฟล์แผนนี้ ("ผลตรวจรับรอบ 2 (Task 26)"), `README.md`

- [ ] **Step 1: deploy dev แล้ว Jean ตรวจ**
  - [ ] link preview ของ YouTube, เว็บข่าวไทย และ GitHub ขึ้นการ์ด / ลิงก์ภายในไม่ขึ้น / ยกเลิกส่งแล้วการ์ดหาย
  - [ ] เปลี่ยนและลบรูปโปรไฟล์ได้ และอีกฝั่งเห็นในรายการแชท หน้าของเพื่อน และการแจ้งเตือน
  - [ ] พิมพ์ค้างไว้แล้วปิดแอปแล้วเปิดใหม่ แบบร่างยังอยู่และรายการแชทขึ้นป้าย "แบบร่าง"
  - [ ] โหมดเครื่องบินแล้วปัดปิดแอปแล้วเปิดใหม่: เห็นห้องและข้อความล่าสุดพร้อมรูปเล็ก ปิดโหมดเครื่องบินแล้ว sync ต่อได้ ไม่มีข้อความเบิ้ล
  - [ ] ออกจากระบบแล้วเข้าบัญชีทดสอบอีกบัญชี: ไม่เห็นอะไรของบัญชีเดิม
  - [ ] แอปเปิดเร็วเท่าเดิมหรือเร็วกว่า และผลตรวจรับรอบ 1 ไม่ถอยหลัง
- [ ] **Step 2: ขอ Jean อนุมัติ deploy prod**
  - **ถ้า Jean อนุมัติ:**
    - จด bookmark ของ D1 prod
    - รัน `npm run db:migrate:prod` (0005)
    - deploy
    - smoke test แบบ Task 19 Step 4
- [ ] **Step 3: อัปเดต `README.md`** หัวข้อ Production deploy, Files, Push และ Restore แล้ว commit `docs: plan 2 round 2 acceptance and prod deploy 2`
- [ ] **Step 4: อัปเดต hub** `SecondBrain/memory/projects/null-chat.md` ตาม "Session handoff" ใน `SecondBrain/AGENTS.md` (เขียนทับสถานะล่าสุดและงานที่ค้าง แล้วต่อ Changelog, index และ log)

---

## หมายเหตุสำหรับคนทำ

- **บันทึกการลงมือ:** ใช้รูปแบบ execution ledger เดียวกับแผน 1 และแผน UI ที่ `docs/superpowers/plans/2026-12-12-null-chat-plan-2-execution-ledger.md` (Rulings, Progress และ minor ที่เลื่อนไป)
- **ลำดับที่ทำคู่กันได้:**
  - Task 4 ทำคู่กับ Task 1–3 และ 5–11
  - Task 5–8 ไม่พึ่งกัน แต่ Task 7 แก้ `More.tsx` ต่อจาก Task 5
  - Task 9 → 10 → 11 → 12 ต้องทำตามลำดับ
  - Task 13 → 14 → 15 → 16 ต้องทำตามลำดับ
  - Task 17 ทำได้หลัง Task 13
- **อุปกรณ์จริง:** ข้อที่ต้องใช้เครื่องจริงรวมไว้ในการตรวจรับ (Task 18, 26) และในการตรวจของ Task 2 กับ 3 ตาม R9 ของแผน UI
- **ไม่อยู่ในแผนนี้:**
  - **แยก `purpose` ของไอคอนใน manifest:** รอ Jean ใส่ไอคอนจริงก่อน (อยู่ในงานค้างของ hub)
  - **ข้อความ "Close" / "Loading" ของ kit:** แก้ไม่ได้ เพราะห้ามแก้ไฟล์ kit
  - **ส่งข้อความตอนออฟไลน์แบบเข้าคิว:** อยู่ใน v1.x

---

## ผลออกแบบ (Task 4)

> Jean อนุมัติ 2026-12-12 (ผ่าน Remote Control) · task UI 12, 15, 16, 21, 22 และ 23 ใช้ frame ข้างล่างเป็นแบบ · ถ้อยคำไทยยังตรวจตอนตรวจรับได้ตามเดิม

- **Figma:** ไฟล์ Playground `x3dNZZSb9ytPylLnvnNRV9` หน้า "Chat App" section "แผน 2" (node `3438:1450`): https://www.figma.com/design/x3dNZZSb9ytPylLnvnNRV9/Playground?node-id=3438-1450
- **จำนวน:** 46 frame (23 สถานะ × Light/Dark) ขนาด 393×852 เท่าหน้าจอเดิม วาง Light ซ้าย Dark ขวา มีคำอธิบายภาษาไทยใต้แต่ละคู่
- **component ใหม่:** บอร์ด `3438:1451` มี `แผน 2 / Composer (แนบ + ช่องพิมพ์ + ส่ง)` `3438:1452` และ `แผน 2 / เวลาบนสื่อ` `3438:1463`
- **ฟอนต์ใน Figma:** Anuphan ชั่วคราว เพราะ Figma ยังไม่เห็น Ekkamai Vibe (ของจริงใช้ Ekkamai Vibe)
- **ข้อควรรู้ของคนทำ task UI:** frame Dark เป็นสำเนาของ Light ไม่ใช่ instance ถ้ามีการแก้ Light ต้องแก้ Dark ด้วย

### คำตัดสินของ Jean

| ข้อ | เรื่อง | Jean เลือก | กระทบ task |
|---|---|---|---|
| 1 | วิธีครอปรูปโปรไฟล์ | **B ลากและซูมในวงกลม (P11.2)** ไม่ใช่ตัดกลางอัตโนมัติ | Task 22: `squareCrop` รับตำแหน่งและระดับซูมจากหน้าครอป |
| 2 | ถาดก่อนส่ง (ข้อเสนอใหม่ P1.2) | **มีถาด** เอาออกได้ และพิมพ์ข้อความแนบไปกับไฟล์ได้ | Task 15: `AttachPicker` มีถาดก่อนส่ง |
| 3 | พื้น viewer | **มืดเสมอ** ด้วย token ใหม่ `media/bg` / `media/ink` | Task 16 (และแผ่นรองบนรูปใน Task 15) |
| 4 | ป้ายแบบร่าง | **ตัวหนา "แบบร่าง:"** นำหน้าข้อความ แบบเดียวกับ "คุณ: " | Task 23 |
| 5 | ลบรูปโปรไฟล์ | **ลบทันที** ไม่ถามยืนยัน | Task 22 |
| 6 | ตัวอย่างไฟล์ในรายการแชท | **"ไฟล์: <ชื่อไฟล์>"** | Task 15 (`roomPreview`) |
| 7 | switch | **ใช้แบบใหม่ทั้งแอป** (ตอนปิดมีขอบ `text/sub` ผ่าน 3:1) แทนแบบเดิมที่ได้ราว 1.2:1 | Task 12: แก้ `ui/Switch.tsx` และหน้าของเพื่อนด้วย |

### frame และ node id

| frame | Light | Dark | สถานะ |
|---|---|---|---|
| P1 | `3440:1529` | `3447:2270` | ช่องพิมพ์ + ปุ่มแนบ + เมนู (รูปและวิดีโอ / ไฟล์ / ส่งรูปเป็นไฟล์) |
| P1.2 | `3440:1665` | `3447:2362` | ถาดก่อนส่ง + toast ไฟล์ใหญ่เกิน 100 MB |
| P2 | `3438:1465` | `3438:1707` | ฟองรูปเดียวระหว่างโหลด (แนวตั้ง 262×349, แนวนอน 262×197) |
| P2.2 | `3438:1580` | `3447:2471` | ฟองเดียวกันหลังโหลดเสร็จ |
| P3 | `3441:1581` | `3447:2542` | อัลบั้ม 2 และ 3 รูป |
| P3.2 | `3441:1702` | `3447:2619` | อัลบั้ม 4 รูป และ 7 รูป ("+3") |
| P4 | `3441:1826` | `3447:2699` | วิดีโอแนวนอนและแนวตั้ง: ภาพปก ปุ่มเล่น ความยาว |
| P5 | `3442:1667` | `3447:2773` | ฟองไฟล์ PDF / ZIP / HEIC ที่ส่งเป็นไฟล์ · ไฟล์และรูปที่ถูกลบ |
| P6 | `3442:1836` | `3447:2898` | กำลังอัป (วงแหวน + ✕, แถบ %) · อัปไม่สำเร็จ (ทึบ 75% + บรรทัด danger แบบ D11) |
| P7 | `3443:1720` | `3447:2985` | viewer เต็มจอ: ปิด, "2 / 5", บันทึกหรือแชร์, ผู้ส่งและเวลา |
| P8 | `3443:1748` | `3447:3013` | link preview มีรูป ฝั่งเพื่อนและฝั่งเรา |
| P8.2 | `3443:1867` | `3447:3088` | link preview ไม่มีรูป |
| P9 | `3444:1782` | `3447:3166` | แท็บแชท + แถบชวนเปิดแจ้งเตือน |
| P9.2 | `3445:1942` | `3447:3276` | เพิ่มเติม › การแจ้งเตือน: เปิดอยู่ + ปุ่มทดสอบ |
| P9.3 | `3445:2020` | `3447:3327` | ปิดอยู่ |
| P9.4 | `3445:2092` | `3447:3372` | เครื่องบล็อกไว้ |
| P9.5 | `3445:2173` | `3447:3426` | ต้องติดตั้งก่อน + ปุ่ม "ดูวิธีติดตั้ง" |
| P10 | `3446:2006` | `3447:3482` | หน้า admin: แถบใช้พื้นที่ ขีด 8 และ 9.5 GB + แผ่นใกล้เต็ม |
| P10.2 | `3446:2093` | `3447:3542` | ห้องแชทตอนพื้นที่เต็ม: toast + ฟองรูปส่งไม่ได้ + ข้อความยังส่งได้ |
| P11 | `3447:2048` | `3447:3622` | โปรไฟล์ยังไม่มีรูป: "เพิ่มรูป" |
| P11.2 | `3447:2233` | `3447:3681` | หน้าครอป: ลากและซูมในวงกลม (ยกเลิก / ใช้รูปนี้) — **วิธีที่ Jean เลือก** |
| P11.3 | `3447:2134` | `3447:3706` | มีรูปแล้ว: "เปลี่ยนรูป" / "ลบรูป" |
| P12 | `3444:1832` | `3447:3773` | แถวที่มี "แบบร่าง:" + ตัวอย่างข้อความชนิดใหม่ |

### token ใหม่ (collection `Null[Chat] color`)

| token | Light | Dark | ใช้ที่ |
|---|---|---|---|
| `media/bg` | `#0E0C0A` | `#0E0C0A` | พื้น viewer และหน้าครอป · แผ่นรองบนรูป: เวลา/ความยาว 65%, "ไฟล์นี้ถูกลบแล้ว" 60%, "+N" และปุ่มเล่น 55% |
| `media/ink` | `#F5F2ED` | `#F5F2ED` | ตัวหนังสือและไอคอนบน `media/bg` |

- **ในโค้ด:** ค่าเท่ากันทั้งสองธีม จึงประกาศครั้งเดียว ไม่ต้องอยู่ใน media query ของ dark
- **contrast:** ทุกคู่สีใหม่ผ่าน AA ทั้งสองโหมด (คู่ที่ต่ำสุดคือ `media/ink` บนแผ่น `media/bg` 55% ทับรูปขาว = 3.87 ใช้กับ "+N" 28 Bold และปุ่มเล่น ซึ่งเกณฑ์คือ 3) ตารางเต็มอยู่ใน `.superpowers/sdd/2026-12-12-null-chat-plan-2/task-4-report.md` ของ worktree ที่ลงมือ

### ถ้อยคำใน Figma ที่ต่างจาก draft ของแผน (Jean ตรวจถ้อยคำตอนตรวจรับ)

- **เมนูแนบ:** "รูปและวิดีโอ" / "ไฟล์" / "ส่งรูปเป็นไฟล์" + บรรทัดรอง "ไม่ย่อรูป ได้ไฟล์ต้นฉบับ"
- **หน้าการแจ้งเตือน:**
  - switch "แจ้งเตือนบนเครื่องนี้"
  - หมายเหตุใต้กลุ่ม "ตั้งแยกกันในแต่ละเครื่อง · ปิดแจ้งเตือนรายห้องได้ที่หน้าของเพื่อน"
  - เครื่องบล็อกไว้: หัว "เครื่องนี้ปิดการแจ้งเตือนของแอปไว้" · เนื้อ "เปิดได้ที่การตั้งค่าของเครื่อง แล้วกลับมาที่หน้านี้"
  - ต้องติดตั้งก่อน: หัว "ติดตั้งแอปบนหน้าจอโฮมก่อน" · เนื้อ "iPhone รับแจ้งเตือนได้เฉพาะแอปที่เปิดจากหน้าจอโฮม" · ปุ่ม "ดูวิธีติดตั้ง"
- **แถบในแท็บแชท:** หัว "เปิดการแจ้งเตือน" · เนื้อ "รู้ทันทีเมื่อมีข้อความใหม่" · ปุ่ม "เปิด" · ✕ (aria "ไม่ต้องชวนอีก")
- **ไฟล์:**
  - "กำลังอัป 64%"
  - ไฟล์ใหญ่เกิน: หัว "ไฟล์ใหญ่เกิน 100 MB" + เนื้อ "<ชื่อไฟล์> (<ขนาด>) ไม่ได้แนบไป"
  - ฟองที่ส่งไม่ได้เพราะเต็ม: "ส่งไม่ได้ · พื้นที่เก็บไฟล์ของแอปเต็ม" (ไม่มีลองใหม่)
  - ฟองไฟล์: "2.4 MB · PDF" · "3.1 MB · HEIC · ส่งเป็นไฟล์"
  - ถาด: "แนบ 4 รายการ"
- **รายการแชท:** "ไฟล์: <ชื่อไฟล์>" · "คุณ: รูป 3 รูป" (เมื่อเราเป็นคนส่ง) · "แบบร่าง:" ตัวหนา `text/ink`
- **admin:** "8.3 GB จาก 10 GB ที่ใช้ฟรี" · "เตือนที่ 8 GB · หยุดรับไฟล์ใหม่ที่ 9.5 GB" · "ใกล้เต็มแล้ว เหลืออีก 1.2 GB แอปจะหยุดรับไฟล์ใหม่ ส่วนข้อความยังส่งได้ตามปกติ"
- **โปรไฟล์และหน้าครอป:** "เพิ่มรูป" · "เปลี่ยนรูป" · "ลบรูป" · toast "เปลี่ยนรูปโปรไฟล์แล้ว" · "จัดรูปโปรไฟล์" · "ลากเพื่อเลื่อน ใช้สองนิ้วเพื่อซูม" · "ยกเลิก" · "ใช้รูปนี้"
- **viewer:** "2 / 5" · aria "ปิด" / "บันทึกหรือแชร์"

## ผลตรวจรับรอบ 1 (Task 18)

- **วันที่:** 2026-12-12 บน dev
- **เครื่องที่ใช้:** iPhone (แอปบนหน้าจอโฮม) และ Mac (Chrome) ด้วยบัญชี `purin-bcvnxe` คู่กับบัญชีทดสอบ Ann และ Bo
- **dev ตอนปิดรอบ:** commit `22da7fd` (version `43de53df`)
- **รายละเอียด:** ผล คำสั่ง และ ruling ทุกข้ออยู่ใน ledger หัวข้อ "Task 18"

### ผลรายข้อ

| ข้อ | เรื่อง | ผล | หมายเหตุ |
|---|---|---|---|
| 1 | เปิดแจ้งเตือนและปุ่มทดสอบ | ผ่าน | บน Mac แจ้งเตือนจากปุ่มทดสอบไปอยู่ใน Notification Center โดยไม่เด้ง banner เพราะ macOS ไม่เด้ง banner ให้แอปที่อยู่หน้าสุด ส่วน push จริงตอน Chrome ไม่ได้อยู่หน้าสุดเด้งปกติ |
| 2 | ปิดแอปแล้วอีกบัญชีส่ง 3 ข้อความ | ผ่าน (iPhone) | ไม่ได้ตรวจแยกบน Mac |
| 3 | เปิดห้องค้างไว้บน Mac | ผ่าน | เปิดห้อง Bo บน Mac แล้ว iPhone ไม่ได้ push และเมื่ออยู่ห้อง Ann บน Mac ขึ้น toast ส่วน iPhone ได้ push โดย toast อยู่ราว 5 วินาที และไม่ขึ้นถ้าหน้าต่าง Chrome ถูกบังมิด ตามที่ออกแบบไว้ |
| 4 | ปิดแจ้งเตือนห้อง | ผ่าน | |
| 5 | คำขอเป็นเพื่อนและเครื่องใหม่ขอเข้า | ผ่านหลังแก้ A | ตรวจซ้ำใน headless Chrome และ Jean เลือกไม่ตรวจซ้ำบน Mac |
| 6 | ส่งรูป วิดีโอ PDF และ "ส่งรูปเป็นไฟล์" | ผ่านหลังแก้ B, C และ D | รูปเบลอจองพื้นที่ไว้ก่อน และหน้าไม่กระโดด (Slow 3G) |
| 7 | viewer | ผ่าน | |
| 8 | ยกเลิกส่งรูป | ผ่าน | |
| 9 | โหมดเครื่องบินระหว่างอัป | ผ่าน | |
| 10 | เพดานพื้นที่ | ผ่าน | ไม่ต้อง deploy ค่าต่ำชั่วคราว (R62) เพราะ dev เกินเส้นเตือนอยู่แล้ว |
| 11 | ผลตรวจรับเดิมไม่ถอยหลัง | ผ่าน (iPhone และ Mac) หลังแก้ E | ห้องกระโดดตอนคีย์บอร์ดเปิดมีมาตั้งแต่แผน UI (prod ก็เป็น) และ Jean ให้แก้ก่อนด่าน |

### ที่แก้ระหว่างตรวจรับ

ทุกข้อผ่าน task review และขึ้น dev แล้ว

- **A** `19c0583`: แตะแจ้งเตือนตอนเปิดหน้าอื่นค้างไว้ (เช่น ห้องแชทหรือหน้าตั้งค่า) แล้วแอปไม่ไปไหน ตอนนี้ไปหน้าปลายทางได้จากทุกหน้า
- **B** `e493bbf`: ภาพปกวิดีโอที่ส่งจาก iPhone เป็นสีขาวล้วน และเปิดไฟล์ในแอปบนหน้าจอโฮมแล้วกลับเข้าแอปไม่ได้
- **C** `74ba971..6b3f3a3`: ไฟล์ในแอปบนหน้าจอโฮมเปิดผ่าน share sheet ของ iOS (หน้าต่าง Safari ในแอปไม่มี cookie ของแอป จึงเปิดไฟล์ไม่ได้)
- **D** `af47ea2`: รูปที่ส่งเป็นไฟล์ (JPEG, PNG, GIF, WebP) เปิดใน viewer ตามที่ Jean เลือก
- **E** `9563853`, `959c7df`: ห้องไม่กระโดดตอนคีย์บอร์ดเปิด และการปัดบนช่องพิมพ์ไม่เปิดคีย์บอร์ด
- **ขอบเลื่อน (scroll edge)** `c9109e1`, `9545efd`: เปลี่ยนเป็นเบลอไล่ระดับแบบ iOS 26 ทั้งแถบบนและช่องพิมพ์ (R63) แบบแถบทึบที่ลองไว้ถูกถอยออกใน `d7a8d74`
- **ปุ่มเลื่อนลง** `869562f`, `22da7fd`: ปุ่มเคยจมใต้ขอบเบลอของช่องพิมพ์ ตอนนี้วาดทับขอบ และอยู่กลางจอเหนือช่องพิมพ์ตามที่ Jean ขอ

### ที่ Jean ตัดสิน

- **ขอบเลื่อน:** ใช้เบลอไล่ระดับทั้งแถบบนและช่องพิมพ์ ไม่ใช้แถบทึบ
- **ปุ่มเลื่อนลง:** อยู่กลางจอ
- **คีย์บอร์ด:** แก้ก่อนด่าน และยอมรับให้ช่องพิมพ์ค้างราว 0.5 วินาทีหลังปิดคีย์บอร์ด (iOS บอกขนาดจอใหม่หลังคีย์บอร์ดหายแล้วเท่านั้น)
- **ถ้อยคำที่เป็นแบบร่างใช้จริงทั้งหมด:**
  - เมนู "ไฟล์" ส่งไฟล์ต้นฉบับ (R44)
  - toast 6 ข้อความ: ไฟล์พร้อม เปิดไม่ได้ เครื่องเปิดไม่ได้ ย่อรูปไม่ได้ ไฟล์ว่างเปล่า และพื้นที่เต็ม
  - ข้อความ push ของไฟล์แนบ (R34)
  - คำอ่านของ viewer "รูปที่ / วิดีโอที่ N จาก M"
- **ข้อที่เหลือบน Mac:** ตรวจข้อ 3 และดูห้องในข้อ 11 ส่วนการแตะแจ้งเตือนบน Mac หลังแก้ A ไม่ตรวจซ้ำ

### ที่พบระหว่างตรวจรับและยังไม่ได้แก้

- **"อ่านแล้ว" ตอนเลื่อนขึ้นไปดูข้อความเก่า:** ห้องที่เปิดอยู่บนจอส่ง "อ่านแล้ว" ของข้อความล่าสุดทันที แม้คนอ่านจะเลื่อนขึ้นไปดูข้อความเก่าและยังไม่เห็นข้อความใหม่ (ปุ่มเลื่อนลงยังขึ้นตัวเลขข้อความใหม่ค้างอยู่) ซึ่งต่างจาก spec v1 ที่ให้นับว่าอ่านเมื่อข้อความเลื่อนเข้ามาให้เห็น เป็นมาตั้งแต่แผน UI (`01d069c`) ไม่ใช่ของแผน 2 และรอ Jean ตัดสินว่าจะแก้ก่อนหรือหลังด่าน
- **minor ที่เลื่อนไป final review:** อยู่ใน ledger หัวข้อ "Task 18"

## ผล prod รอบ 1 และซ้อมกู้ (Task 19)

- **คำอนุมัติของ Jean ในแชท:** ครั้งที่ 1 "อนุมัติ deploy" (Step 1–4) และครั้งที่ 2 "อนุมัติ เริ่มเลย" (Step 5–8)
- **prod:** https://chatbynull.site เวอร์ชัน `04f14317` (โค้ด `22da7fd` กับ config `e948af6`) เวอร์ชันก่อนหน้าคือ `caa4ce4a` (2026-12-11) ใช้ย้อนได้

### ขึ้น prod (Step 1–4)

- **secret:** prod มีกุญแจ VAPID ของตัวเอง กุญแจลับส่งเข้า `wrangler secret put` ทาง pipe โดยไม่พิมพ์ออกมา และกุญแจสาธารณะอยู่ใน `env.production.vars` ยังไม่ตั้ง `RESTORE_TOKEN`
- **migration:** จด bookmark ของ D1 ก่อน แล้วรัน 0003 และ 0004 ผ่านทั้งคู่ จากนั้น deploy ต่อทันที
- **smoke test:**
  - `/api/health` 200
  - `/sw.js` 200 และ `no-cache`
  - `/manifest.webmanifest` 200
  - เรียก API โดยไม่มี cookie ได้ 401 และ route กู้ได้ 404
- **Jean ตรวจบน iPhone และ Mac:** ยังอยู่ในระบบ แชทเดิมครบ และแจ้งเตือนใช้ได้ ("ปกติครบ")

### ซ้อมกู้ (Step 5–8)

- **ที่พบก่อนซ้อม:** prod มีผู้ใช้ 5 บัญชี ไม่ใช่บัญชีเดียวตามที่ hub จดไว้ เพื่อน 4 บัญชีสมัครวันนี้ และ Jean มีห้องกับหนึ่งในนั้น การย้อน D1 จะทำให้สิ่งที่คนอื่นเขียนลง D1 ระหว่างนั้นหายด้วย Jean จึงเลือกซ้อมตอนนั้นโดยย่นช่วงย้อนให้สั้นที่สุด
- **D1:** export ไว้ก่อน แล้วใช้สคริปต์ที่เทียบ fingerprint ของทุกตาราง ถ้ามีคนอื่นเขียนระหว่างนั้นจะไม่ย้อน ผล: ย้อนเสร็จใน 3.9 วินาทีนับจาก bookmark ข้อมูลกลับมาเท่าก่อนซ้อมทุกตาราง แถวทดสอบหาย และบัญชีของ Jean ครบ
- **Durable Object:** object ซ้อมย้อนจาก A, B กลับเป็น A, ย้อนการกู้กลับเป็น A, B แล้วล้างทิ้ง ห้องจริงของ Jean ขอ bookmark ของ 1 ชั่วโมงก่อนได้ โดยไม่ apply
- **token:** ตั้งเฉพาะตอนซ้อมและลบทิ้งทุกรอบ หลังซ้อม route กู้ได้ 404 และ secret ของ prod เหลือแค่ `VAPID_PRIVATE_JWK`
- **รายละเอียด:** อยู่ใน `docs/runbooks/restore.md` หัวข้อ "ผลซ้อมบน prod" รวมเรื่อง `bash` 3.2 ของ macOS ที่ทำให้สคริปต์รอบแรกส่ง JSON ผิด
- **ปิดการซ้อม:** Jean เปิดแอปหลังซ้อมแล้วปกติ และลบไฟล์ export ของ D1 แล้ว
- **Step 9 (ถึงด่าน):** แจ้ง Jean ว่าถึงด่านแล้ว ส่วนการแก้ "อ่านแล้ว" ตอนเลื่อนขึ้นเป็นงานแรกหลังด่านตามที่ Jean เลือก

## แก้ "อ่านแล้ว" ตอนเลื่อนขึ้น (หลังด่าน, 2026-12-12)

- **ปัญหา:** ห้องที่เปิดอยู่บนจอส่ง "อ่านแล้ว" ของข้อความล่าสุดทันที แม้คนอ่านจะเลื่อนขึ้นไปดูข้อความเก่าอยู่ (มีมาตั้งแต่แผน UI `01d069c`)
- **แก้แล้ว:** นับว่าอ่านเฉพาะข้อความที่เลื่อนขึ้นมาพ้นช่องพิมพ์แล้ว ตาม spec v1 ข้อ 7.2
  - ห้องจะดูใหม่ทุกครั้งที่เลื่อน มีข้อความเปลี่ยน กลับมาเปิดหน้าแอป หรือขนาดเปลี่ยน เช่น ปิดคีย์บอร์ด หรือช่องพิมพ์เตี้ยลง
  - **commit:** `1b8224b` และ `03a8e2a` ผ่าน review (Approved)
- **ผลลองบนเครื่อง (สองบัญชีทดสอบ):**
  - เปิดห้องที่มีข้อความใหม่ 40 ข้อความ นับอ่านแค่ 8 ข้อความที่เห็น แล้วค่อยเพิ่มตามที่เลื่อนลง
  - ข้อความใหม่ที่เข้ามาตอนเลื่อนขึ้นอยู่ได้แค่ "ถึงแล้ว"
- **ขึ้น prod แล้ว:** Jean อนุมัติในแชท ("อนุมัติ deploy prod")
  - version `92585313` บน https://chatbynull.site และไม่มี migration
  - ย้อนกลับได้ที่ version `e4de2825`
  - smoke test ผ่านเหมือน Task 19
- **ที่จดไว้ยังไม่แก้:** ถ้าเปิด viewer รูปทับห้องอยู่แล้วมีข้อความใหม่เข้ามา ห้องยังนับว่าอ่าน (เป็นแบบนี้มาก่อน) รายละเอียดอยู่ใน ledger หัวข้อ "Read-on-scroll fix"
- **Task 19 Step 9 (ชวนคนที่สอง):** ไม่ต้องรอการแก้นี้แล้ว


## ผลตรวจรับรอบ 2 (Task 26)

- **วันที่:** 2026-12-13
- **เครื่องที่ใช้:** iPhone (แอปบนหน้าจอโฮม) และ Mac (Chrome) ด้วยบัญชี `purin-bcvnxe` บน dev
  - **คู่ทดสอบ:** บัญชีทดสอบ Dan ที่ Claude สั่งด้วยสคริปต์
- **dev ตอนปิดรอบ:** commit `aab9d65` (version `c09f3ca2`)
- **รายละเอียด:** คำสั่ง ผล และ ruling ทุกข้ออยู่ใน ledger หัวข้อ "Task 26"

### Final review ก่อนตรวจรับ

- **ช่วงที่ review:** `40060c0..42ca419` (R91) ครอบคลุมการแก้ "อ่านแล้ว" กับ Task 20–25 ด้วยโมเดลที่เก่งที่สุด
- **ผล:** ต้องแก้ก่อน ไม่มีข้อ Critical แต่มีข้อ Important 2 ข้อที่เกิดจากรอยต่อระหว่าง task
  - **I-1:** ห้องที่เปิดจาก cache ตอนเพิ่งเปิดแอป เช่น แตะ push หลัง iPhone ปิดแอปไปแล้ว จะนับข้อความที่ค้างอยู่ว่าอ่านแล้วทันที และไม่มีเส้น "ข้อความใหม่"
  - **I-2:** การอ่านที่เกิดก่อน socket เปิดหายไปและไม่ถูกส่งซ้ำ
- **แก้รอบ 1:** `5d29597..49c27e0` แก้ I-1, I-2 และข้อเล็ก 6 ข้อ re-review แล้วแก้ครบ
- **แก้รอบ 2:** `1094fcd`, `aab9d65` ตามที่ Jean เลือก "แก้ก่อน" (R94)
  - ข้อความที่เข้ามาสดก่อนแอปดึงข้อความที่ค้างครบ จะไม่ทำให้ห้องเลิกรอ
  - ห้องไม่โหลดข้อความเก่าก่อนเลื่อนครั้งแรก
  - re-review แล้วแก้ครบ
- **เทสต์ตอนปิดรอบ:** typecheck ผ่าน, worker 400, client 882 และ build ผ่าน
  - **JS ตอนเปิดแอปเมื่อ login แล้ว:** 218.69 KB (prod ก่อนรอบนี้ 251.8 KB)

### ผลรายข้อ

| ข้อ | เรื่อง | ผล | หมายเหตุ |
|---|---|---|---|
| 1 | link preview (YouTube, ข่าวไทย, GitHub, ลิงก์ภายใน, ยกเลิกส่ง) | ผ่าน | YouTube ขึ้นแค่ "youtube.com" เพราะ YouTube ไม่ให้บอตอ่านหน้า ส่วน Claude ตรวจลิงก์ภายใน 4 แบบและการ์ดที่หายหลังยกเลิกส่งทั้งในจอและใน API |
| 2 | รูปโปรไฟล์ (เพิ่ม เปลี่ยน ลบ และอีกฝั่งเห็น) | ผ่าน | Claude ตรวจว่าอีกฝั่งเห็นใน 4 ที่ และไฟล์เดิมตอบ 404 หลังลบ |
| 3 | แบบร่างหลังปัดปิดแอป และป้าย "แบบร่าง:" | ผ่าน | |
| 4 | โหมดเครื่องบินแล้วเปิดแอป และ sync ต่อโดยไม่เบิ้ล | ผ่าน | ตรวจบน dev ก่อนรอบแก้ ส่วนหลังแก้ (M-3 แก้ header ของหน้าแอปที่ SW เก็บไว้) ตรวจใน headless Chrome บน prod ด้วยเบราว์เซอร์ใหม่ที่ยังไม่ login บน iPhone ยังไม่ได้ยืนยัน (ดูท้ายหัวข้อ prod รอบ 2) |
| 5 | ออกจากระบบแล้วเข้าบัญชีอื่น | ผ่าน | Claude ตรวจว่า IndexedDB ของบัญชีเดิมหาย และ Cache Storage มีแค่ไฟล์ของแอป |
| 6 | ความเร็วและผลรอบ 1 ไม่ถอยหลัง | ผ่าน | |
| 7 | หน้าครอปรูป: ซูมด้วยสองนิ้ว, EXIF, safe area | ผ่าน | |
| 8 | ตัวเลขบนไอคอนแอป | ผ่าน | |
| 9 | หน้าที่โหลดทีหลัง (รวมลำดับ vendor chunk บน Safari) | ผ่าน | |
| 10 | การโหลดล่วงหน้าแล้วเปิดตอนออฟไลน์ | ผ่าน | |
| 11 | อัปเดตโค้ดตอนเปิดจากหน้าจอโฮม | ผ่าน | ยืนยันจากข้อ I-1 หลังแก้ ซึ่งผ่านได้ด้วยโค้ดใหม่เท่านั้น |
| 12 | เปิดแจ้งเตือนครั้งแรกบนเน็ตช้า (`sw_not_ready`) | Jean ตอบรวมว่าผ่านครบ | ข้อนี้ไม่บังคับ |
| 13 | Android: กดค้างที่การ์ดลิงก์ | Jean ตอบรวมว่าผ่านครบ | |
| หลังแก้ 1 | iPhone: ปิดแอป, Dan ส่ง 30 ข้อความ, แตะ push | ผ่าน | ห้องเปิดที่เส้น "ข้อความใหม่" และนับอ่านตามที่ Jean เลื่อนลงเอง |
| หลังแก้ 2 | Mac: เปิดห้องอีกครั้งหลัง Dan ส่ง 3 ข้อความ | ผ่าน | Jean พิมพ์ตอบในห้องด้วย จึงแยกผลไม่ได้ แต่ headless Chrome ตรวจกรณีนี้โดยไม่พิมพ์แล้ว |

- **คำตอบของ Jean:** "ผ่านครบ" สำหรับข้อ 1–13 (ตอบรวม) ส่วนหลังแก้ตอบ "ปกติดี" และ "ใช่ เลื่อนลงเอง"
- **ที่ Claude สังเกต:** ห้องของ Jean กับ Dan บน dev ไม่มีข้อความจนถึงตอนตรวจหลังแก้ แปลว่าข้อ 1–13 Jean ตรวจกับคู่สนทนาอื่น

## ผล prod รอบ 2 (Task 26)

- **คำอนุมัติของ Jean ในแชท:** "อนุมัติ deploy prod"
- **prod:** https://chatbynull.site version `d2e10038` (โค้ด `aab9d65`)
  - **ย้อนกลับได้ที่:** version `92585313`
  - D1 เพิ่มอย่างเดียว จึงย้อน Worker ได้อย่างปลอดภัย
- **migration:** จด bookmark ของ D1 prod ก่อน (`0000001b-00000000-00005140-ba776a839289d17a0085870bb47168c3`, 03:28:49Z) แล้วรัน 0005 ผ่าน และ deploy ต่อทันทีภายในราว 1 นาที
- **smoke test (Claude ตรวจเอง อ่านอย่างเดียว ไม่ใช้บัญชีใด):**
  - `/api/health` 200
  - `/sw.js` 200 และ `no-cache` เป็นตัวใหม่
  - `/manifest.webmanifest` 200
  - request ที่ไม่มี cookie ได้ 401
  - route กู้ 404 และ workers.dev 404
  - bundle ใหม่ถูกเสิร์ฟ
  - secret มีแค่ `VAPID_PRIVATE_JWK`
- **service worker:**
  - เบราว์เซอร์ใหม่ได้ cache 39 ไฟล์ และรีโหลดตอนออฟไลน์ขึ้นหน้าของแอปเอง
  - เบราว์เซอร์ที่มี service worker ตัวเก่า (มีแค่ push) อัปเกรดเป็นตัวใหม่เองภายในราว 15 วินาที ระหว่างนั้นตัวเก่ายังทำงาน
- **Jean ตรวจบน iPhone และ Mac:** "ปกติครบ" ได้แก่ ยังอยู่ในระบบ แชทเดิมครบ แจ้งเตือนใช้ได้ และเป็นโค้ดใหม่
- **ยังไม่แน่ใจ:** โหมดเครื่องบินบน iPhone หลังรอบแก้ (การแก้ header ของหน้าแอปที่ service worker เก็บไว้ ยังไม่ได้ยืนยันบน WebKit)
  - ข้อนี้อยู่ในรายการแบบ "ถ้าสะดวก" ที่ Jean ตอบรวมว่า "ปกติครบ" แต่ไม่ได้บอกว่าทำข้อนี้หรือไม่
