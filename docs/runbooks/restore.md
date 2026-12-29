# Runbook: กู้ข้อมูล Null[Chat] (D1 Time Travel + Durable Object PITR)

**สถานะ:** ซ้อมบน dev ครบทุกขั้นแล้ว 2026-12-12 (Task 17 Step 4) ผลอยู่ท้ายไฟล์ หัวข้อ "ผลซ้อมบน dev" · ขั้นตอน prod ยังไม่เคยรันจริง (รอ Task 19)
**ใช้เมื่อ:** deploy พังหรือมี bug ที่ทำให้ข้อมูลเสีย แล้วต้องย้อนข้อมูลกลับไปก่อนเวลานั้น และตอนซ้อมกู้ (Task 17 บน dev, Task 19 บน prod)

## กฎ 5 ข้อ (อ่านก่อนลงมือทุกครั้ง)

1. **กู้ให้ตรงเวลาเดียวกัน:** D1 และ DO ต้องกู้ไปที่เวลาเดียวกัน (`T` เดียวกัน)
   - ถ้าไม่ตรง ห้องที่สร้างหลัง `T` จะมีอยู่ใน DO แต่ไม่มีใน D1 (หรือกลับกัน) และสมาชิกห้องใน D1 จะไม่ตรงกับ `members` ใน ChatRoom
2. **กู้ UserHub:** activity และ push subscription ของคนนั้นย้อนกลับไปที่ `T` ด้วย แต่การยกเลิก session ยึดตาม D1
   - หลังกู้ hub ระบบลบ push subscription ของ session ที่ D1 ไม่ถือว่ายังใช้อยู่ทิ้งเอง (เครื่องที่ถูกสั่งออกต้องไม่ได้ push อีก)
   - กลับกัน: **กู้ D1 ย้อนเวลา ทำให้ session ที่ถูกยกเลิกหลัง `T` กลับมาใช้ได้** และบัญชีที่ถูกปิดหลัง `T` กลับมาเปิด ต้องจดรายการไว้ก่อนกู้แล้วยกเลิกซ้ำ (ขั้นตอน prod ข้อ 6)
3. **R2 กู้ไม่ได้:** ไฟล์ที่ลบไปแล้ว (ยกเลิกส่ง ลบบัญชี หรือ cron ลบไฟล์ค้าง) หายถาวร
   - หลังกู้ ข้อความที่อ้างไฟล์ที่ไม่มีแล้วจะเปิดไฟล์ไม่ได้ (404) และแถว `attachments` ที่ไม่มี object ใน R2 ยังนับพื้นที่อยู่
   - กลับกัน: กู้แค่ DO ของห้อง ข้อความหลัง `T` หายไปจากห้อง แต่แถว `attachments` ของไฟล์ในข้อความเหล่านั้น (ยังเป็น `attached`) และ object ใน R2 ยังอยู่ cron ไม่ลบให้ และยังนับรวมในเพดานพื้นที่ ต้องลบเองถ้าต้องการพื้นที่คืน
4. **D1 Time Travel บน Workers Free ย้อนได้ 7 วัน**
5. **DO PITR ย้อนได้ 30 วัน** (route กู้ปฏิเสธ `at` ที่เก่ากว่านั้นหรืออยู่ในอนาคตด้วย 400)

## เวลาของ DO PITR: bookmark ตามเวลาไม่ตรงเวลาที่ขอ

**ข้อเท็จจริง (วัดบน dev 2026-12-12 วันเดียว ไม่ใช่ขีดที่ Cloudflare เขียนไว้):**
- DO ที่เพิ่งสร้างยังไม่มีประวัติ: `bookmark` ตอบ 500 `bookmark_failed` ("This database has no history.") อยู่ราว 1 นาทีหลังการเขียนครั้งแรก (จุดประวัติแรกเห็นหลังเขียน 62 วินาที)
- จุดประวัติตามการเขียนไม่ทัน: หลังเขียนแล้ว bookmark ของ "ตอนนี้" เพิ่งเลยการเขียนนั้นไปราว 51 วินาทีต่อมา
- bookmark ของเวลา X คือจุดประวัติสุดท้ายที่ไม่เกิน X ซึ่งอาจเก่ากว่า X ได้ถึงราว 1 นาที
  - เขียน m1 กับ m2 ห่างกันราว 170 วินาที: ขอเวลา m1 + 5 วินาที ได้สถานะก่อน m1; ขอ m2 + 5 วินาที (ถามหลัง m2 90 วินาที) ได้สถานะก่อน m2; ขอ m2 − 5 วินาที ได้สถานะหลัง m1
  - ห้องจริงบน dev: ขอเวลา 4 วินาทีหลังข้อความที่ 3 ได้สถานะก่อนข้อความที่ 1
  - `undo` คืนทุกอย่างครบทุกครั้ง (m0, m1, m2)

**กฎที่ตามมา:**
1. **เลือกเวลา:**
   - อยากเก็บการเขียนถึงเวลา X ไว้ ให้ขอเวลาที่ช้ากว่า X อย่างน้อยราว 2 นาที และทำได้เฉพาะเมื่อไม่มีเหตุเสียหายเกิดระหว่าง X กับเวลานั้น
   - อยากทิ้งการเขียนที่เสียหายตอนเวลา Y ให้ขอเวลาก่อน Y (ผลอาจเก่ากว่าที่ขอได้ถึงราว 1 นาที)
2. **ตรวจทุกครั้งหลัง `apply` ได้ 200:** ดูสถานะที่ได้ (ข้อความล่าสุด หรือ `drill read`) ถ้าย้อนไปไกลเกิน ให้ `apply` ด้วย `undo` ที่ได้ แล้วเลือกเวลาที่ช้ากว่าเดิม
   - ทำแบบนี้ได้เฉพาะหลัง `apply` ที่ได้ 200 ส่วน `apply` ที่พลาด ห้าม apply ทับ (ดู "ถ้า `apply` ไม่ได้ 200")
3. **D1 กับ DO ไม่ได้ลงที่เวลาเดียวกันเป๊ะ:** DO อาจเก่ากว่า D1 ได้ถึงราว 1 นาที
   - เลือก `T` ในช่วงที่เงียบ คือไม่มีห้อง ความเป็นเพื่อน หรือ session ใหม่ในนาทีก่อน `T`
   - หลังกู้ ตรวจว่าห้องทุกห้องที่ D1 มีอยู่ใน DO ของมันด้วย (ขั้นตอน prod ข้อ 8)
4. **เวลาในการซ้อม:**
   - object ซ้อมต้องมีอายุอย่างน้อยราว 2 นาที: เขียน A แล้วรออย่างน้อย 2 นาทีก่อนขอ bookmark
   - ซ้อมกับห้องจริงต้องมีช่วงเงียบอย่างน้อย 2.5 นาทีหลังข้อความที่ 3 ก่อนส่งข้อความที่ 4–5 และขอ bookmark ที่เวลา "ข้อความที่ 3 + 2 นาที" (ตามข้อ 1) ภายในช่วงเงียบนั้น

**ทำ `apply` ทีละครั้งต่อ object:** อย่าเรียก `apply` หรือ `finish` ของ object เดียวกันซ้อนกัน รอคำตอบก่อนเสมอ

## สิ่งที่ต้องรู้ก่อนใช้ route กู้ DO

- **Route:** `POST /api/restore/{bookmark,apply,finish,drill}` ไม่ใช้ session ของใคร ใช้ token อย่างเดียว
  - ไม่ได้ตั้ง secret `RESTORE_TOKEN` → ทุก route ตอบ 404 (เหมือน path ที่ไม่มี)
  - token ผิดหรือไม่ส่ง → 403 `{"error":"forbidden"}` (เทียบแบบ constant time)
  - ต้องมี header `Origin` เท่ากับ origin ของ host นั้นเอง ไม่อย่างนั้นได้ 403 `{"error":"forbidden_origin"}` จากตัวตรวจ Origin ของทั้งแอป ซึ่งตอบก่อนถึง route กู้
- **Log:** ทุกครั้งที่เรียกถึง route กู้ Worker พิมพ์หนึ่งบรรทัด `{"event":"restore","op":…,"cls":…,"name":…,"status":…}` ไม่มี token, bookmark หรือ `detail` ดูได้ด้วย `npx wrangler tail`
  - ครั้งที่ถูกตัวตรวจ Origin ปฏิเสธ (403 `forbidden_origin`) ไม่ถึง route กู้ จึง**ไม่มี** log บรรทัดนี้
- **ชื่อ object:** `cls: "room"` ใช้ room id (`rooms.id`) ส่วน `cls: "hub"` ใช้ user id (`users.id`)
  - `bookmark`, `apply` และ `finish` ตรวจก่อนว่า object เป็นของชื่อนั้นจริง: ห้องต้องมี `meta.room_id` เท่ากับชื่อ (หรือเป็น object ซ้อม `drill-…` ที่ไม่ใช่ห้อง) ส่วน hub ต้องเก็บ user id เท่ากับชื่อ (hub รู้ user id ตั้งแต่เครื่องแรกต่อ socket) ไม่ตรงได้ 404 `{"error":"not_found"}` และไม่มีอะไรถูกตั้งกู้
  - การถามทำให้ object ของชื่อที่พิมพ์ผิดถูกสร้างขึ้น (ทั้ง ChatRoom และ UserHub สร้างตารางว่างตอนเริ่ม) เป็น object ว่างที่ไม่มีข้อมูล ไม่ต้องทำอะไรกับมัน
- **กู้ห้อง (`apply` ของ room) ทำอะไร:**
  1. route ขอ `before` = bookmark ของสถานะตอนนี้ (ใช้ย้อนแทน `undo` ได้ถ้าพลาด) กับ id ของ session ปัจจุบันของห้อง
  2. ห้องหยุดรับการเขียนทันที:
     - ข้อความที่ส่งเข้ามาช่วงนี้ได้ nack เครื่องผู้ส่งแสดงข้อความนั้นเป็น "ส่งไม่สำเร็จ" ให้แตะส่งใหม่เอง (ไม่ส่งซ้ำให้อัตโนมัติ)
     - แก้ไขข้อความได้ nack และยกเลิกส่งได้ `not_allowed`
  3. ห้องตั้งการกู้ไว้ แล้วตอบ `undo` กับ cursor สูงสุดที่เคยแจก (`L_pre`) จากนั้นรีสตาร์ตตัวเอง (หน่วง 100 ms) ซึ่งทำให้การกู้มีผล ถ้าคำตอบหาย route ถามซ้ำ ห้องที่ตั้งไว้แล้วตอบผลเดิม
  4. route รอให้ instance ใหม่ตอบ (ลองได้ 10 ครั้ง ห่างกัน 200 ms) แล้วตั้ง reset floor เป็น cursor สูงสุดที่เคยแจก (`L_pre` หรือที่ session ใหม่แจกไปแล้วถ้าขั้นนี้มาช้า) และให้ cursor ถัดไปเริ่มที่ floor + 2
     - session ที่ถูกตั้งกู้ไว้ไม่รับขั้นนี้ ต้องรอ session ถัดไป
  5. route ส่ง `{ t: 'reset', roomId }` ไปทุกเครื่องของสมาชิกที่ต่ออยู่ (ตาม D1 `room_members`) เครื่องโหลดห้องใหม่
  - เครื่องที่ไม่ได้ต่ออยู่ตอนกู้จะถือ cursor ที่ไม่เกิน floor จึงได้ `reset` ตอน `hello` ครั้งถัดไป ไม่มีเครื่องไหนได้ cursor ซ้ำกับของเดิม
- **กู้ hub (`apply` ของ hub):** ขั้นตอนเดียวกัน แต่ hub ปิด socket ทุกตัวของคนนั้นด้วย code 1012 ก่อนรีสตาร์ต (เครื่องต่อใหม่เองและส่ง `hello`) และหลังรีสตาร์ตลบ push subscription ของ session ที่ D1 ไม่ถือว่ายังใช้อยู่
  - **ข้อความที่รอส่งหยุดรอให้เจ้าของยืนยันใหม่:** ข้อความที่กลับมาอาจถูกส่ง แก้ หรือยกเลิกไปแล้วหลัง `T` หลังรีสตาร์ต hub จึงถามห้องของแต่ละข้อความ ลบข้อความที่ห้องมีแล้ว และเปลี่ยนที่เหลือเป็น "ส่งไม่ได้" ทั้งหมด (รวมข้อความที่ถามห้องไม่ได้) ไม่มีแจ้งเตือน ต้องบอกเจ้าของบัญชีให้เปิดรายการรอส่งแล้วเลือกเวลาใหม่ ส่งเลย หรือยกเลิก ส่วนข้อความที่ตั้งเวลาไว้หลัง `T` หายไปจากรายการ ต้องตั้งใหม่
  - **เครื่องหมายใน D1:** route เขียนแถว `restoring:hub:<user id>` ใน `app_state` ก่อนตั้งกู้ และลบเมื่อ `apply` หรือ `finish` ได้ 200 หรือเมื่อไม่มีอะไรถูกตั้งกู้ ตราบใดที่แถวนี้ยังอยู่ ข้อความที่ตั้งเวลาของคนนั้นไม่ถูกส่งเมื่อถึงเวลา
  - **ระหว่างนั้นเจ้าของเห็นอะไร:** เปิดดูรายการรอส่งได้ แต่ตั้งเวลา แก้ เปลี่ยนเวลา ส่งเลย และยกเลิกไม่ได้ แอปบอกว่ายังทำไม่ได้ให้ลองอีกครั้ง (503 `unavailable`) ข้อความที่ส่งปกติในห้องไม่กระทบ
  - **ต้องสั่ง `finish` ให้สำเร็จ เมื่อ `apply` ของ hub ตอบ 502, ตอบ 409 `already_armed`, ไม่ตอบ หรือตอบอะไรก็ตามที่มี `"marked":true`** ไม่อย่างนั้นข้อความที่ตั้งเวลาของคนนั้นจะไม่ถูกส่งอีกเลย และไม่มีอะไรเตือน ดู "ตรวจว่า hub ไม่ค้าง"
    - คำตอบอื่นที่ไม่ใช่ 200 (400, 404, 500 และ 409 `restarted_before_arming` ที่ไม่มี `"marked":true`) ไม่มีอะไรถูกตั้งกู้ **ไม่ต้องเรียก `finish`** ทำตามตารางด้านล่าง

### ถ้า `apply` ไม่ได้ 200

**ห้ามเรียก `apply` ซ้ำเพื่อแก้คำตอบที่พลาดหรือสถานะที่ไม่รู้** `apply` ครั้งที่สองบน session ที่รีสตาร์ตแล้วจะตั้งการกู้อีกรอบ ซึ่งย้อนข้อความที่ส่งสำเร็จหลังรีสตาร์ตทิ้ง และได้ floor ต่ำเกินไป ให้ใช้ `finish` แทน (ทำแค่ขั้นที่ 4–5 ด้วยค่าที่ได้มา)

| คำตอบของ `apply` | ความหมาย | ทำอะไรต่อ |
|---|---|---|
| 404 `not_found` | ชื่อไม่ตรงกับ object (พิมพ์ผิด หรือส่ง user id เป็น room) | แก้ชื่อแล้วเรียก `apply` ใหม่ ไม่มีอะไรถูกตั้งกู้ |
| 500 `before_failed` / `target_check_failed` | ถาม object ไม่ได้ก่อนตั้งกู้ หรือเขียนเครื่องหมายของ hub ใน D1 ไม่ได้ (มี `before`) | ไม่มีอะไรถูกตั้งกู้ ดู `detail` แล้วเรียก `apply` ใหม่ได้ ถ้าเป็น hub และไม่กู้ต่อ ให้ตรวจว่า hub ไม่ค้าง |
| 500 `restore_failed` | object ปฏิเสธการตั้งกู้ (เช่น bookmark ผิด) | ไม่มีอะไรถูกตั้งกู้ ห้องเขียนได้ตามเดิม แก้ bookmark แล้วเรียก `apply` ใหม่ได้ |
| 409 `restarted_before_arming` | object รีสตาร์ตระหว่างขอ `before` กับตั้งกู้ | ไม่มีอะไรถูกตั้งกู้ เรียก `apply` ใหม่ได้ |
| 500 `restore_failed` หรือ 409 `restarted_before_arming` ที่มี `"marked":true` (เฉพาะ hub) | ครั้งนี้ไม่มีอะไรถูกตั้งกู้ แต่ยังมีเครื่องหมายอยู่: การกู้ครั้งก่อนยังไม่จบ หรือลบเครื่องหมายไม่สำเร็จ | ถ้าการกู้ครั้งก่อนยังไม่จบ เรียก `finish` ด้วย `instance` ของครั้งนั้นจนได้ 200 ก่อน แล้วค่อยเรียก `apply` ใหม่ ถ้าไม่ใช่ ทำตาม "ตรวจว่า hub ไม่ค้าง" |
| 409 `already_armed` | session นี้ถูกตั้งกู้ไว้แล้วด้วย bookmark อื่น (ได้ `undo`, `instance`, `lastCursor` ของครั้งนั้น) | อย่าตั้งซ้ำ เรียก `finish` ด้วย `instance` และ `lastCursor` ที่ได้ |
| 502 `after_restore_failed` | ตั้งกู้แล้ว แต่ session ใหม่ยังไม่ตอบ `afterRestore` ทันเวลา (ได้ `before`, `undo`, `instance`, `lastCursor`, `detail`) | เรียก `finish` ด้วย `instance` และ `lastCursor` ที่ได้ ซ้ำจนได้ 200 |
| 200 `"restored":"unknown"` | คำตอบของการตั้งกู้หาย route จึงทำขั้นที่ 4–5 เองด้วยค่าที่ปลอดภัยทั้งกรณีที่กู้แล้วและยังไม่กู้ (session ที่อ่านก่อนตั้งกู้ และ `lastCursor` = cursor ก่อนตั้งกู้ + 1000) ไม่มี `undo` | ตรวจว่าข้อมูลตรงกับ bookmark หรือยัง (ห้องซ้อม: `drill read`, ห้องจริง: ประวัติในแอป) ถ้ายังไม่ตรง (การกู้ไม่เกิด) ถึงจะเรียก `apply` ใหม่ได้ ถ้าต้องย้อนกลับใช้ `before` |
| 502 `restore_state_unknown` + `"finished":false` | เหมือนแถวบน แต่ทำขั้นที่ 4–5 ไม่สำเร็จ (ได้ `before`, `instance`, `lastCursor`, `detail`, `finishDetail`) | 1. เรียก `finish` ด้วยค่าที่ได้ ถ้าได้ 502 "the armed session still answers" ทุกครั้ง แปลว่า session เดิมยังอยู่และไม่ได้ตั้งกู้ ข้ามไปข้อ 2 2. ตรวจข้อมูลแบบแถวบน 3. ถ้ายังไม่ตรง ถึงจะเรียก `apply` ใหม่ได้ |
| ไม่มีคำตอบ (curl หมดเวลาหรือต่อไม่ได้) | ไม่รู้ว่าไปถึง object หรือไม่ | 1. เรียก `finish` ด้วย `instance` สมมุติ (`00000000-0000-0000-0000-000000000000`) และ `lastCursor` ของห้องที่สูงกว่า `lastCursor` สูงสุดที่ object นี้เคยตอบ (ดูไฟล์ `$UNDO` และคำตอบก่อนหน้า) อย่างน้อย `1000000` (ถ้าเคยใช้ค่านี้กับห้องนี้แล้ว ให้บวกเพิ่มอีก `1000000` ทุกครั้ง) ปลอดภัยเพราะ session ที่ถูกตั้งกู้ไม่รับ `finish` จนกว่าจะรีสตาร์ต และ floor ที่สูงเกินแค่ทำให้เครื่องโหลดห้องใหม่ **ถ้าเป็น hub ค่านี้มีผลกับข้อความที่รอส่ง** อ่านข้อ 2 ของ "ตรวจว่า hub ไม่ค้าง" ก่อนเรียก 2. ตรวจข้อมูลแบบแถว `"restored":"unknown"` 3. ถ้าต้องย้อนกลับ ใช้ bookmark ก่อน apply ที่จดไว้ (`pre` ในไฟล์ของขั้นตอน prod ข้อ 7) |

- ถ้าต้องการย้อนสถานะกลับไปก่อน `apply` แต่ไม่มี `undo` ให้ใช้ `before` (หรือ `pre`) เป็น bookmark ของ `apply` แทน

| คำตอบของ `finish` | ความหมาย | ทำอะไรต่อ |
|---|---|---|
| 200 | ตั้ง floor (และแจ้งเครื่อง) บน session ที่รีสตาร์ตแล้ว | จบ ตรวจข้อมูล |
| 502 `after_restore_failed` | session ที่ตั้งกู้ยังตอบอยู่ ("the armed session still answers"), ถาม object ไม่ได้ระหว่างรีสตาร์ต หรือ `detail` บอกสาเหตุอื่น | เรียก `finish` ซ้ำได้เรื่อย ๆ **ห้ามเปลี่ยนไปเรียก `apply`** ยกเว้นทางเดียว: แถว 502 `restore_state_unknown` ของตาราง `apply` ข้อ 2–3 (ตรวจข้อมูลแล้วพบว่าการกู้ไม่เกิด) |
| 404 `not_found` | หลังกู้ object ไม่ใช่ห้องหรือ hub ของชื่อนั้น: ห้องไม่มีอยู่ ณ bookmark นั้น (สร้างหลัง `T`) หรือ hub ยังไม่รู้จักผู้ใช้ ณ bookmark นั้น | ถ้ากู้ D1 ไปที่ `T` เดียวกันแล้ว ห้องนี้ก็ไม่มีใน D1 ไม่มีเครื่องไหนขอ event ของห้องนี้อีก ไม่ต้องทำอะไร ส่วน hub ไม่มีข้อความรอส่ง และ route ลบเครื่องหมายให้แล้ว |
| 400 `invalid_body` | `instance` หรือ `lastCursor` ไม่ถูกรูปแบบ | แก้ body แล้วเรียกใหม่ |

### ตรวจว่า hub ไม่ค้าง

ทำทุกครั้งหลังกู้ hub เสร็จ และทั้งก่อนและหลังกู้หรือย้อน D1 (D1 ที่ย้อนไปทำให้เครื่องหมายหายหรือกลับมาได้)

```sh
npx wrangler d1 execute "$DB" --remote "${ENVFLAG[@]}" --json \
  --command "SELECT key FROM app_state WHERE key LIKE 'restoring:hub:%'"   # ต้องว่าง
```

- **ถ้ามีแถวค้าง** ข้อความที่ตั้งเวลาของคนนั้น (`<user id>` ท้าย key) จะไม่ถูกส่งอีกเลยจนกว่าจะลบแถว
  1. เรียก `finish` ของ hub นั้นด้วย `instance` ที่ได้จาก `apply` จนได้ 200
  2. ถ้าไม่มี `instance` หรือได้ "the armed session still answers" ทุกครั้ง ให้ใช้ `instance` สมมุติ `00000000-0000-0000-0000-000000000000` ซึ่ง session ที่ถูกตั้งกู้ยังไม่รับจนกว่าจะรีสตาร์ต
     - **hub ที่ไม่ได้ถูกกู้ก็รับค่านี้** และข้อความที่รอส่งทั้งหมดของคนนั้นเปลี่ยนเป็น "ส่งไม่ได้" โดยไม่มีแจ้งเตือน จึงใช้เฉพาะเมื่อมีแถวค้างหรือ `apply` ไม่ตอบ และต้องบอกเจ้าของให้เปิดรายการรอส่งแล้วยืนยันใหม่ทุกครั้ง
- **ห้ามลบแถวเองด้วย SQL** เพราะ hub ที่กู้แล้วจะส่งข้อความที่เคยยกเลิกไป `finish` เปลี่ยนข้อความเหล่านั้นเป็น "ส่งไม่ได้" ก่อนลบแถวให้
- **ได้ 200 แล้วอย่าเรียก `finish` ซ้ำ** ข้อความที่เจ้าของเลือกเวลาใหม่ไปแล้วอาจกลับเป็น "ส่งไม่ได้" อีกครั้ง

### รูปแบบ HTTP

ทุกคำตอบที่พลาดหลังเรียก object แล้วมี `detail` (ข้อความ error ไม่เกิน 200 ตัวอักษร) ประกอบ

| Route | Body | ตอบเมื่อสำเร็จ | ตอบเมื่อพลาด |
|---|---|---|---|
| `bookmark` | `{"cls":"room"\|"hub","name":"…","at":<epoch ms>}` | 200 `{"bookmark":"…"}` | 400 `invalid_body` / `invalid_at`, 404 `not_found`, 500 `bookmark_failed` |
| `apply` | `{"cls":"room"\|"hub","name":"…","bookmark":"…"}` | room: 200 `{"before":"…","undo":"…","lastCursor":<n>,"announced":<hub ที่รับ reset หรือ null>}`; hub: 200 `{"before":"…","undo":"…"}`; คำตอบหาย: 200 `{"before":"…","restored":"unknown",…,"detail":"…"}` | ดูตาราง `apply` ด้านบน และ 400 `invalid_body` |
| `finish` | `{"cls":"room"\|"hub","name":"…","instance":"…","lastCursor":<n>}` (`lastCursor` เฉพาะ room) | room: 200 `{"lastCursor":<n>,"announced":…}`; hub: 200 `{}` | ดูตาราง `finish` ด้านบน |
| `drill` | `{"name":"drill-…","op":"write"\|"read"\|"wipe","marker":"…"}` (`marker` เฉพาะ write) | write/wipe: 200 `{"ok":true}`; read: 200 `{"markers":[…]}` | 400 `invalid_body` / `not_a_drill_name`, 409 `real_room` / `restoring` (ตั้งกู้ไว้อยู่ เขียนไม่ได้) |

- `at` ต้องไม่อยู่ในอนาคตตามนาฬิกาของ server ให้ใช้ "ตอนนี้ลบ 2 วินาที" เสมอ
- `drill` ใช้ได้เฉพาะชื่อที่ขึ้นต้นด้วย `drill-` และปฏิเสธ object ที่เป็นห้องจริง (มี `meta.room_id`) `bookmark`, `apply` และ `finish` ใช้กับ object ซ้อมได้ด้วย `cls: "room"`

## ตั้งค่า shell และ token

ทุกคำสั่งรันจาก root ของ repo ใน shell เดียวกันตั้งแต่ต้นจนจบ token อยู่แค่ในตัวแปรของ shell นี้ ห้าม `echo`, ห้ามเขียนลงไฟล์ และห้ามวางในแชท

```sh
# dev
HOST='<dev origin เช่น https://null-chat-dev.<subdomain>.workers.dev>'
ENVFLAG=()
DB=null-chat-dev
# prod (เฉพาะ Task 19 หรือเหตุจริงที่ Jean อนุมัติในแชทแล้ว)
# HOST='https://chatbynull.site'
# ENVFLAG=(--env production)
# DB=null-chat

TOKEN=$(openssl rand -hex 32)            # 32 ไบต์สุ่มใหม่ทุกครั้ง ไม่พิมพ์ออกจอ
printf %s "$TOKEN" | npx wrangler secret put RESTORE_TOKEN "${ENVFLAG[@]}"

# เรียก route กู้: restore <bookmark|apply|finish|drill> '<json>' (apply รอได้นานสุดราว 5 วินาที จึงให้เวลา 60)
restore() {
  curl -sS --max-time 60 -X POST "$HOST/api/restore/$1" \
    -H "Origin: $HOST" -H 'Content-Type: application/json' \
    -H "X-Restore-Token: $TOKEN" --data "$2"
  echo
}
```

- **shell บน Mac:** `bash` ของ macOS เป็นรุ่น 3.2 ซึ่งแตก `{…,…}` ใน JSON เป็นหลายคำเมื่ออยู่ใน `"$(… "{…}" …)"` ซ้อนกัน (เช่น `echo "ผล: $(restore drill "{\"name\":…,\"op\":…}")"`) ทำให้ได้ 400 `invalid_body` จึงให้สร้าง body ใส่ตัวแปรด้วย `printf` ก่อนแล้วส่ง `"$body"` (เจอตอนซ้อมบน prod 2026-12-12)
- `wrangler secret put` มีผลทันทีโดยไม่ต้อง deploy ใหม่ ตรวจว่าได้แล้วด้วย `restore drill '{"name":"drill-ping","op":"read"}'` → `{"markers":[]}`
- โค้ด route กู้ต้อง deploy อยู่แล้ว (dev: `npm run build && npx wrangler deploy`)

**ปิด token ทุกครั้งที่เสร็จ (รวมตอนที่ทำไม่สำเร็จ):**

```sh
npx wrangler secret delete RESTORE_TOKEN "${ENVFLAG[@]}"
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$HOST/api/restore/bookmark" -H "Origin: $HOST"   # ต้องได้ 404
unset TOKEN
```

## นับแถวใน D1

D1 ปฏิเสธ `UNION ALL` ของ COUNT หลายตัว ("too many terms in compound SELECT") จึงนับด้วย SELECT เดียวที่มี subquery ทีละตาราง

```sh
COUNTS="SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM sessions) AS sessions,
 (SELECT COUNT(*) FROM login_requests) AS login_requests, (SELECT COUNT(*) FROM login_codes) AS login_codes,
 (SELECT COUNT(*) FROM relationships) AS relationships, (SELECT COUNT(*) FROM rooms) AS rooms,
 (SELECT COUNT(*) FROM room_members) AS room_members, (SELECT COUNT(*) FROM rate_limits) AS rate_limits,
 (SELECT COUNT(*) FROM user_blocks) AS user_blocks, (SELECT COUNT(*) FROM attachments) AS attachments,
 (SELECT COUNT(*) FROM app_state) AS app_state"
npx wrangler d1 execute "$DB" --remote "${ENVFLAG[@]}" --command "$COUNTS" --json
```

## ซ้อมบน dev (Task 17 Step 4)

### 1. ตั้ง token และ deploy dev

ตั้งค่า shell แบบ dev ตามหัวข้อด้านบน แล้ว deploy โค้ดของ branch นี้

```sh
npm run build && npx wrangler deploy
curl -s "$HOST/api/health"      # {"ok":true}
```

### 2. D1 Time Travel

```sh
npx wrangler d1 time-travel info "$DB" --json          # จด bookmark ปัจจุบันเป็น <B0>
npx wrangler d1 execute "$DB" --remote --command "$COUNTS" --json   # จดจำนวนแถว
TS=$(date +%s)
npx wrangler d1 execute "$DB" --remote --command "INSERT INTO rate_limits (key, window_start, count) VALUES ('drill:$TS', $TS, 0)"
npx wrangler d1 time-travel restore "$DB" --bookmark=<B0> --json   # previous_bookmark = undo <U0>
npx wrangler d1 execute "$DB" --remote --command "SELECT key FROM rate_limits WHERE key LIKE 'drill:%'" --json   # ต้องว่าง
npx wrangler d1 execute "$DB" --remote --command "$COUNTS" --json   # ต้องเท่ากับที่จด
```

- `restore` ถามยืนยัน และตอบ "yes" ให้เองเมื่อรันแบบไม่โต้ตอบ
- ย้อนการกู้: `npx wrangler d1 time-travel restore "$DB" --bookmark=<U0>`

### 3. DO ทดสอบ (object ซ้อม)

```sh
NAME="drill-$(date +%s)"
restore drill "{\"name\":\"$NAME\",\"op\":\"write\",\"marker\":\"A\"}"      # {"ok":true}
sleep 150                                                                    # object อายุ ≥ 2 นาที และ A อยู่ในประวัติแล้ว
AT=$(( $(date +%s) * 1000 - 2000 ))                                          # หลัง A ราว 2.5 นาที
restore bookmark "{\"cls\":\"room\",\"name\":\"$NAME\",\"at\":$AT}"         # {"bookmark":"<B1>"} (ถ้าได้ "no history" รออีกแล้วขอใหม่)
sleep 3
restore drill "{\"name\":\"$NAME\",\"op\":\"write\",\"marker\":\"B\"}"
restore drill "{\"name\":\"$NAME\",\"op\":\"read\"}"                        # {"markers":["A","B"]}
restore apply "{\"cls\":\"room\",\"name\":\"$NAME\",\"bookmark\":\"<B1>\"}" # {"before":"<P1>","undo":"<U1>","lastCursor":1,"announced":0}
restore drill "{\"name\":\"$NAME\",\"op\":\"read\"}"                        # {"markers":["A"]} (ถ้าได้ [] แปลว่าย้อนไกลเกิน: apply <U1> แล้วขอ AT ที่ช้ากว่า)
# (เลือกทำ) ย้อนการกู้ แล้วต้องเห็น A, B อีกครั้ง
restore apply "{\"cls\":\"room\",\"name\":\"$NAME\",\"bookmark\":\"<U1>\"}"
restore drill "{\"name\":\"$NAME\",\"op\":\"read\"}"                        # {"markers":["A","B"]}
restore drill "{\"name\":\"$NAME\",\"op\":\"wipe\"}"                        # {"ok":true}
restore drill "{\"name\":\"$NAME\",\"op\":\"read\"}"                        # {"markers":[]}
```

### 4. ห้องจริงบน dev

ใช้บัญชีทดสอบของ dev สองบัญชี (ดู ledger) เปิดห้องค้างไว้บนสองเครื่อง

1. ส่ง 3 ข้อความ แล้วเงียบอย่างน้อย 2 นาที (ไม่มีใครส่งอะไรในห้อง):
   - จดเวลาข้อความที่ 3 เป็น `M3` (ms) แล้วรอ 2.5 นาที จากนั้นตั้ง `AT=$(( M3 + 120000 ))` และขอ bookmark ตามข้อ 2 ทันที
   - หลังขอ bookmark แล้วจึงส่งอีก 2 ข้อความ (รวม 5)
2. ขอ bookmark (ในช่วงเงียบ) และกู้ห้องหลังส่งข้อความที่ 4–5 แล้ว (`<ROOM_ID>` = `rooms.id` ของห้องนั้น)

   ```sh
   ROOM='<ROOM_ID>'
   restore bookmark "{\"cls\":\"room\",\"name\":\"$ROOM\",\"at\":$AT}"           # <B2>
   restore apply "{\"cls\":\"room\",\"name\":\"$ROOM\",\"bookmark\":\"<B2>\"}"   # {"before":"<P2>","undo":"<U2>","lastCursor":…,"announced":2}
   ```

3. ทั้งสองเครื่องต้องโหลดห้องใหม่เองและเห็น 3 ข้อความ (ถ้าน้อยกว่า 3 แปลว่าย้อนไกลเกิน: `apply` ด้วย `<U2>` แล้วซ้อมใหม่ด้วยช่วงเงียบที่ยาวขึ้น)
4. ส่งข้อความใหม่จากเครื่องหนึ่ง ทั้งสองเครื่องต้องเห็นตรงกัน
5. (ถ้าทำได้) เครื่องที่ปิดแอปไว้ระหว่างกู้ เปิดแล้วต้องโหลดห้องใหม่และเห็นข้อมูลเดียวกัน
6. `npx wrangler tail` ระหว่างทำ ต้องเห็นบรรทัด `"event":"restore"` และไม่มีค่า token หรือ bookmark ในนั้น (event ของ tail มีชื่อ header `x-restore-token` แต่ไม่มีค่า: ตรวจบน dev 2 รอบ)

ห้องนี้กู้แค่ DO เพราะการส่งข้อความไม่แตะ D1 (สมาชิกห้องไม่เปลี่ยนหลัง `AT`) ตอนกู้จริงที่ D1 เปลี่ยนด้วยให้ทำตามกฎข้อ 1

### 5. ปิด token

ทำตามหัวข้อ "ปิด token" แล้ว `/api/restore/bookmark` ต้องได้ 404

## กู้จริงบน prod

**ต้องมีก่อน:** Jean อนุมัติในแชท (การกู้คือการเขียนข้อมูลบน prod) และเลือกช่วงที่ Jean ไม่ได้ใช้แอป ตั้งค่า shell แบบ prod แล้วเก็บไฟล์ทุกไฟล์ที่ได้ไว้นอก repo, vault และ hub เพราะมีข้อมูลจริง

1. **เลือก `T`** (epoch ms) ตามหัวข้อ "เวลาของ DO PITR":
   - ก่อนเหตุที่ทำให้ข้อมูลเสีย (ผลของ DO อาจเก่ากว่า `T` ได้ถึงราว 1 นาที)
   - ถ้าจะเก็บการเขียนถึงเวลา X ไว้ `T` ต้องช้ากว่า X อย่างน้อยราว 2 นาที และไม่มีเหตุเสียหายระหว่างนั้น
   - อยู่ในช่วงเงียบ (ไม่มีห้อง ความเป็นเพื่อน หรือ session ใหม่ในนาทีก่อน `T`)
   - ไม่เก่ากว่า 7 วัน (ขีดของ D1)
2. **export D1 ก่อน:**

   ```sh
   npx wrangler d1 export "$DB" --remote "${ENVFLAG[@]}" --output="$HOME/null-chat-backup-$(date +%Y%m%d-%H%M).sql"
   ```

3. **จดสถานะก่อนกู้:** จำนวนแถว (`$COUNTS`) และรายการที่การกู้ D1 จะย้อนผิดทาง

   ```sh
   npx wrangler d1 execute "$DB" --remote "${ENVFLAG[@]}" --json \
     --command "SELECT id, user_id, revoked_at FROM sessions WHERE revoked_at >= <T>"     # session ที่ยกเลิกหลัง T
   npx wrangler d1 execute "$DB" --remote "${ENVFLAG[@]}" --json \
     --command "SELECT id, disabled_at FROM users WHERE disabled_at >= <T>"              # บัญชีที่ปิดหลัง T
   npx wrangler d1 execute "$DB" --remote "${ENVFLAG[@]}" --json --command "SELECT id FROM rooms"   # ห้องทั้งหมด
   npx wrangler d1 execute "$DB" --remote "${ENVFLAG[@]}" --json --command "SELECT id FROM users"   # hub ทั้งหมด
   ```

4. **ตั้ง token** (ไม่ต้อง deploy ถ้าโค้ดบน prod มี route กู้อยู่แล้ว)
5. **กู้ D1 ไปที่ `T`:** ก่อนสั่ง คำสั่งใน "ตรวจว่า hub ไม่ค้าง" ต้องได้ผลว่าง เพราะการย้อน D1 ลบเครื่องหมายของ hub ที่ยังกู้ไม่จบไปด้วย แล้ว hub นั้นจะส่งข้อความที่เจ้าของยกเลิกไปแล้ว

   ```sh
   npx wrangler d1 time-travel info "$DB" "${ENVFLAG[@]}" --timestamp=<T เป็นวินาที> --json   # bookmark <BD>
   npx wrangler d1 time-travel restore "$DB" "${ENVFLAG[@]}" --bookmark=<BD> --json           # จด previous_bookmark = <UD>
   ```

6. **ยกเลิกซ้ำสิ่งที่ D1 ย้อนกลับมา** จากรายการในข้อ 3 (ก่อนกู้ hub เพื่อให้ hub ลบ push subscription ของ session เหล่านั้นด้วย)

   ```sh
   npx wrangler d1 execute "$DB" --remote "${ENVFLAG[@]}" \
     --command "UPDATE sessions SET revoked_at = <now ms> WHERE id IN ('<id1>', '<id2>')"
   npx wrangler d1 execute "$DB" --remote "${ENVFLAG[@]}" \
     --command "UPDATE users SET disabled_at = <now ms> WHERE id IN ('<user1>')"
   ```

7. **กู้ DO ไปที่ `T` เดียวกัน** ทุกห้องและทุก hub ที่ได้รับผล (ถ้าไม่แน่ใจ ทำทั้งหมดจากรายการในข้อ 3) จดคำตอบทุกตัว (มี `before` และ `undo`) ลงไฟล์นอก repo

   ```sh
   UNDO="$HOME/null-chat-undo-$(date +%Y%m%d-%H%M).jsonl"
   # $1 = room|hub, $2 = id: ขอ bookmark ที่ T ถ้าไม่ได้ bookmark จริงก็ไม่ apply
   # จด pre = bookmark ของ "ตอนนี้" ก่อน apply ไว้ย้อนเมื่อ apply ไม่ตอบ (อาจเก่ากว่าตอนนี้ได้ถึงราว 1 นาที)
   restore_one() {
     local B PRE ANS
     B=$(restore bookmark "{\"cls\":\"$1\",\"name\":\"$2\",\"at\":<T>}" | jq -r '.bookmark // empty' 2>/dev/null)
     if [ -z "$B" ]; then
       printf '{"cls":"%s","name":"%s","result":"no bookmark, not applied"}\n' "$1" "$2" >> "$UNDO"
       return
     fi
     PRE=$(restore bookmark "{\"cls\":\"$1\",\"name\":\"$2\",\"at\":$(( $(date +%s) * 1000 - 2000 ))}" | jq -r '.bookmark // empty' 2>/dev/null)
     ANS=$(restore apply "{\"cls\":\"$1\",\"name\":\"$2\",\"bookmark\":\"$B\"}")
     [ -n "$ANS" ] || ANS='{"error":"no answer"}'
     printf '{"cls":"%s","name":"%s","pre":"%s","result":%s}\n' "$1" "$2" "$PRE" "$ANS" >> "$UNDO"
   }
   for ROOM_ID in <room ids>; do restore_one room "$ROOM_ID"; done
   for HUB_USER in <user ids>; do restore_one hub "$HUB_USER"; done   # ไม่ใช้ $USER เพราะทับตัวแปรของ shell
   grep '"error"' "$UNDO"    # ต้องว่าง
   grep -v '"undo"' "$UNDO" | grep -v 'not applied'  # ต้องว่าง (ทุกบรรทัดที่สำเร็จมี undo; บรรทัด not applied ดูด้านล่าง)
   ```

   - บรรทัดที่มี `"error"` (รวม `"no answer"`) หรือไม่มี `"undo"` (รวม `"restored":"unknown"`): ทำตามตาราง "ถ้า `apply` ไม่ได้ 200" (ห้าม apply ซ้ำ ยกเว้นแถว unknown ที่ตรวจแล้วว่าการกู้ไม่เกิด)
   - บรรทัด `not applied`: เรียก `restore bookmark` ของตัวนั้นเพื่อดูคำตอบ
     - 404 ของ hub = ผู้ใช้ไม่เคยต่อ socket hub จึงไม่ได้เก็บ user id และ route กู้ไม่ได้ แต่ hub อาจยังมีแถว activity ที่เขียนไว้ก่อนหน้า (เช่นคำขอเป็นเพื่อน) ซึ่งจะ**ไม่ถูกกู้** ให้จดไว้ในบันทึกการกู้
     - 500 "no history" = object ใหม่เกินไป (ดูหัวข้อเวลา)

8. **ตรวจ:**
   - จำนวนแถวสมเหตุสมผลกับ `T` และบัญชีของ Jean ครบ
   - ทุกห้องที่ D1 มี (หลังกู้) อยู่ใน DO ของมันด้วย: `restore bookmark` ของแต่ละห้องด้วย `at` = ตอนนี้ลบ 2 วินาที ต้องไม่ได้ 404 (404 = DO ย้อนไปก่อนห้องถูกสร้าง เพราะ DO อาจเก่ากว่า D1 ได้ราว 1 นาที) ถ้าได้ 404: ย้อนการกู้ทั้งหมดตามบรรทัด "ย้อนการกู้ทั้งหมด" ข้างล่าง แล้วเริ่มใหม่ด้วย `T` ที่ช้ากว่าเดิม (และยังอยู่ก่อนเหตุเสียหาย)
   - ไม่มี hub ค้าง: คำสั่งใน "ตรวจว่า hub ไม่ค้าง" ต้องได้ผลว่าง แล้วบอกทุกคนที่ hub ถูกกู้ให้เปิดรายการรอส่งของตัวเอง
   - เปิดแอปแล้วห้องโหลดใหม่และข้อความตรงกับ `T` (ถ้าย้อนไกลเกิน ทำตามกฎข้อ 2 ของหัวข้อเวลา) และส่งข้อความใหม่ได้ทั้งสองฝั่ง
9. **ปิด token** และตรวจ 404

**ย้อนการกู้ทั้งหมด:** ก่อนย้อน D1 คำสั่งใน "ตรวจว่า hub ไม่ค้าง" ต้องได้ผลว่างเหมือนข้อ 5 ถ้ามีแถวค้าง สั่ง `finish` ของ hub นั้นให้ได้ 200 ก่อน จากนั้น D1 ใช้ `time-travel restore --bookmark=<UD>` และ DO ใช้ `apply` ด้วย `undo` ของแต่ละตัวในไฟล์ `$UNDO` (ตัวที่ไม่มี `undo` ใช้ `before` หรือ `pre`) ต้องตั้ง token อีกครั้ง

## ซ้อมบน prod (Task 19)

- ทำตาม "ซ้อมบน dev" ข้อ 2 และ 3 ด้วยค่า shell แบบ prod หลัง Jean อนุมัติ (รวมเวลารอของ object ซ้อม)
- D1: export ก่อน (ข้อ 2 ของ "กู้จริงบน prod") แล้วใส่แถว `rate_limits('drill:<ts>')` กู้กลับไป `<B0>` และตรวจว่าบัญชีของ Jean ครบ
- DO: `apply` ได้เฉพาะ object ซ้อมชื่อ `drill-…` ที่สร้างใหม่ **ห้ามเรียก `apply` หรือ `finish` กับห้องหรือ hub ของ Jean**
- ขอ `bookmark` ของห้องจริงของ Jean ที่เวลา 1 ชั่วโมงก่อนได้ (อ่านอย่างเดียว ไม่ apply ตามแผน Task 19 Step 7) เพื่อยืนยันว่า PITR ใช้ได้กับ object จริง
- ปิด token ทันทีที่เสร็จ

## ผลซ้อมบน dev (Task 17 Step 4, 2026-12-12)

> controller ซ้อมด้วยสคริปต์ที่สร้าง token ในหน่วยความจำของ process เดียว ใช้ แล้วลบ secret ทิ้ง (ไม่เคยพิมพ์ค่าออกมา) · Worker dev เวอร์ชัน e5b7f933 (commit 16e2be0) · บัญชีทดสอบ `ann-826yz8` กับ `bo-r7edbe` (ห้อง `c0896a85…`)

**D1 Time Travel (`null-chat-dev`):**
- `time-travel info` → B0 `0000003e-00000000-0000513f-02ee7764…` · นับแถว users 3, sessions 3, login_requests 0, login_codes 0, relationships 1, rooms 1, room_members 2, rate_limits 2, user_blocks 0, attachments 12, app_state 0
- ใส่ `rate_limits('drill:1797050457')` → rate_limits 3
- `time-travel restore --bookmark=<B0> --json` → ได้ `previous_bookmark` (undo) `0000003e-ffffffff-0000513f-5937bc55…` · แถวทดสอบหายและจำนวนแถวทุกตารางเท่า B0 ✓
- ข้อสังเกต: D1 ไม่รับ `UNION ALL` ของ 11 ตาราง ("too many terms in compound SELECT") จึงนับด้วย SELECT เดียวแบบ subquery (หัวข้อ "นับแถวใน D1") · `restore` ถามยืนยันและใช้ค่า "yes" เองเมื่อไม่ได้รันแบบโต้ตอบ

**สิทธิ์ของ route (ตั้ง token แล้ว):** route ใช้ได้ภายใน 3 วินาทีหลัง `secret put` · token ผิด 403 · ไม่มี token 403 · Origin อื่น 403 · `drill` กับ id ของห้องจริง 400 `not_a_drill_name` · หลัง `secret delete` กลับเป็น 404 ภายใน 4 วินาที ✓

**DO ทดสอบ (`drill-1797054423547`):** เขียน A → รอ 150 วินาที → bookmark ตอนนั้น → เขียน B (`read` = A, B) → `apply` 200 ใน 1.0 วินาที (มี `before`, `undo`) → `read` = **A** ✓ → `apply` ด้วย `undo` → `read` = A, B ✓ → `wipe` → `read` = ว่าง ✓

**ห้องจริงบน dev:** ส่งข้อความ 1–3 (05:49:57–05:50:00Z) → เงียบ 150 วินาที → bookmark ที่ข้อความที่ 3 + 120 วินาที → ส่งข้อความ 4–5 → `apply` 200 ใน 0.8 วินาที (`lastCursor` 65, `announced` 2)
- หน้าแอปของ Ann ที่เปิดค้าง (Chrome) และ socket ของ Ann กับ Bo ได้ `reset` ทุกตัว ✓
- หลังกู้หน้าแอปเห็นข้อความ 1–3 และไม่เห็น 4–5 ✓
- ข้อความที่ 6 หลังกู้ ถึงทั้งสองฝั่ง และประวัติของทั้งสองบัญชีตรงกัน (1–3 และ 6) ✓ (cursor ต่อเนื่อง ไม่วน hello)

**UserHub (Bo):** bookmark 5 วินาทีก่อน → `apply` 200 ใน 1.0 วินาที (มี `undo`) → socket ของ Bo ถูกปิดด้วย 1012 → socket ใหม่ส่งข้อความได้ และ `/api/rooms` 200 ✓

**สิ่งที่รอบแรกสอน (ก่อนแก้ runbook ตามหัวข้อเวลา):** object ซ้อมที่เพิ่งสร้างตอบ "This database has no history." และการขอ bookmark 4 วินาทีหลังข้อความที่ 3 ทำให้ห้องย้อนไปก่อนข้อความที่ 1 (ตัวเลขเวลาอยู่ในหัวข้อ "เวลาของ DO PITR")

**tail:** ระหว่างซ้อมมี event ของ route กู้ 20 รายการ ไม่มีค่า token ปรากฏ (มีแค่ชื่อ header)

## ผลซ้อมบน prod (Task 19 Step 5–7, 2026-12-12)

> Jean อนุมัติในแชท ("อนุมัติ เริ่มเลย") และไม่ใช้แอประหว่างซ้อม · Worker prod เวอร์ชัน 04f14317 · บน prod มีผู้ใช้ 5 บัญชี (Jean และเพื่อน 4 บัญชี) จึงย่นช่วงย้อน D1 ให้สั้นที่สุด และ Jean เลือกซ้อมตอนนั้นเลย

**ก่อนซ้อม:** export D1 ไว้นอก repo (ลบทิ้งหลังซ้อมผ่าน) · นับแถว users 5, sessions 5, login_requests 0, login_codes 0, relationships 1, rooms 1, room_members 2, rate_limits 5, user_blocks 0, attachments 0, app_state 0

**D1 Time Travel (`null-chat`):** ใช้สคริปต์ที่เทียบ fingerprint (sha256 ของทุกแถวแยกตาราง) ก่อนจด B0 และหลังใส่แถวทดสอบ ถ้าไม่ตรง (มีคนอื่นเขียน) จะลบแถวทดสอบแล้วไม่ย้อน
- fingerprint ก่อนและหลังใส่แถว `rate_limits('drill:1797079355')` ตรงกัน → `time-travel restore --bookmark=<B0>` ได้ `previous_bookmark` (undo)
- จาก B0 ถึงย้อนเสร็จใช้ 3.9 วินาที
- หลังย้อน fingerprint เท่ากับก่อนซ้อมทุกตาราง แถวทดสอบหาย จำนวนแถวเท่าเดิม และบัญชีของ Jean ยังเป็น admin ✓

**route กู้ (ตั้ง token แล้ว):** ใช้ได้ทันทีหลัง `secret put` · token ผิด 403 · `drill` กับ id ห้องจริงของ Jean ได้ 400 `not_a_drill_name` ✓

**DO ทดสอบ (`drill-1797079681`):** เขียน A → รอ 150 วินาที → bookmark → เขียน B (`read` = A, B) → `apply` 200 ใน 1.1 วินาที (`lastCursor` 1, `announced` 0) → `read` = **A** ✓ → `apply` ด้วย `undo` → `read` = A, B ✓ → `wipe` → `read` = ว่าง ✓
- รอบแรกของสคริปต์ส่ง body ผิด (เรื่อง bash 3.2 ด้านบน) ทุกการเขียนได้ 400 จึงไม่มีอะไรถูกเขียน `apply` และ `undo` ของ object ซ้อมรอบนั้นตอบ 200 แล้วรันใหม่ด้วย token ใหม่จนผ่าน

**ห้องจริงของ Jean:** ขอ `bookmark` ของเวลา 1 ชั่วโมงก่อนได้ (อ่านอย่างเดียว ไม่ apply) → PITR ใช้กับ object จริงบน prod ได้ ✓

**ปิด token:** ลบ `RESTORE_TOKEN` ทุกรอบ แล้ว `/api/restore/bookmark` ได้ 404 · secret ที่เหลือบน prod มีแค่ `VAPID_PRIVATE_JWK`
