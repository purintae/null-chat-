# Runbook: กู้ข้อมูล Null[Chat] (D1 Time Travel + Durable Object PITR)

**สถานะ:** ร่างแรกจาก Task 17 คำสั่งยังไม่ได้รันจริงทุกบรรทัด controller จะเติมผลซ้อมบน dev (Task 17 Step 4) และแก้คำสั่งที่ไม่ตรง
**ใช้เมื่อ:** deploy พังหรือมี bug ที่ทำให้ข้อมูลเสีย แล้วต้องย้อนข้อมูลกลับไปก่อนเวลานั้น และตอนซ้อมกู้ (Task 17 บน dev, Task 19 บน prod)

## กฎ 5 ข้อ (อ่านก่อนลงมือทุกครั้ง)

1. **กู้ให้ตรงเวลาเดียวกัน:** D1 และ DO ต้องกู้ไปที่เวลาเดียวกัน (`T` เดียวกัน)
   - ถ้าไม่ตรง ห้องที่สร้างหลัง `T` จะมีอยู่ใน DO แต่ไม่มีใน D1 (หรือกลับกัน) และสมาชิกห้องใน D1 จะไม่ตรงกับ `members` ใน ChatRoom
2. **กู้ UserHub:** activity และ push subscription ของคนนั้นย้อนกลับไปที่ `T` ด้วย แต่การยกเลิก session ยึดตาม D1
   - หลังกู้ hub ระบบลบ push subscription ของ session ที่ D1 ไม่ถือว่ายังใช้อยู่ทิ้งเอง (เครื่องที่ถูกสั่งออกต้องไม่ได้ push อีก)
   - กลับกัน: **กู้ D1 ย้อนเวลา ทำให้ session ที่ถูกยกเลิกหลัง `T` กลับมาใช้ได้** และบัญชีที่ถูกปิดหลัง `T` กลับมาเปิด ต้องจดรายการไว้ก่อนกู้แล้วยกเลิกซ้ำ (ขั้นตอน prod ข้อ 6)
3. **R2 กู้ไม่ได้:** ไฟล์ที่ลบไปแล้ว (ยกเลิกส่ง ลบบัญชี หรือ cron ลบไฟล์ค้าง) หายถาวร
   - หลังกู้ ข้อความที่อ้างไฟล์ที่ไม่มีแล้วจะเปิดไฟล์ไม่ได้ (404) และแถว `attachments` ที่ไม่มี object ใน R2 ยังนับพื้นที่อยู่
4. **D1 Time Travel บน Workers Free ย้อนได้ 7 วัน**
5. **DO PITR ย้อนได้ 30 วัน** (route กู้ปฏิเสธ `at` ที่เก่ากว่านั้นหรืออยู่ในอนาคตด้วย 400)

## สิ่งที่ต้องรู้ก่อนใช้ route กู้ DO

- **Route:** `POST /api/restore/{bookmark,apply,drill}` ไม่ใช้ session ของใคร ใช้ token อย่างเดียว
  - ไม่ได้ตั้ง secret `RESTORE_TOKEN` → ทุก route ตอบ 404 (เหมือน path ที่ไม่มี)
  - token ผิดหรือไม่ส่ง → 403 `{"error":"forbidden"}` (เทียบแบบ constant time)
  - ต้องมี header `Origin` เท่ากับ origin ของ host นั้นเอง ไม่อย่างนั้นได้ 403 `{"error":"forbidden_origin"}` ก่อนถึง route กู้
- **Log:** ทุกครั้งที่เรียกถึง route กู้ Worker พิมพ์หนึ่งบรรทัด `{"event":"restore","op":…,"cls":…,"name":…,"status":…}` ไม่มี token และไม่มี bookmark ดูได้ด้วย `npx wrangler tail`
- **ชื่อ object:** `cls: "room"` ใช้ room id (`rooms.id`) ส่วน `cls: "hub"` ใช้ user id (`users.id`)
- **กู้ห้อง (`apply` ของ room) ทำอะไร:**
  1. ห้องหยุดรับการเขียนทันที ข้อความที่ส่งเข้ามาช่วงนี้ได้ nack และ outbox ของเครื่องส่งซ้ำเอง
  2. ห้องตั้งการกู้ไว้ แล้วตอบ undo bookmark กับ cursor สูงสุดที่เคยแจก (`L_pre`) จากนั้นรีสตาร์ตตัวเอง (หน่วง 100 ms) ซึ่งทำให้การกู้มีผล
  3. route รอให้ instance ใหม่ตอบ (ลองได้ 10 ครั้ง ห่างกัน 200 ms) แล้วตั้ง reset floor = `L_pre` และให้ cursor ถัดไปเริ่มที่ `L_pre + 2`
  4. route ส่ง `{ t: 'reset', roomId }` ไปทุกเครื่องของสมาชิกที่ต่ออยู่ (ตาม D1 `room_members`) เครื่องโหลดห้องใหม่
  - เครื่องที่ไม่ได้ต่ออยู่ตอนกู้จะถือ cursor ที่ไม่เกิน floor จึงได้ `reset` ตอน `hello` ครั้งถัดไป ไม่มีเครื่องไหนได้ cursor ซ้ำกับของเดิม
- **กู้ hub (`apply` ของ hub):** ปิด socket ทุกตัวของคนนั้นด้วย code 1012 ก่อนรีสตาร์ต เครื่องต่อใหม่เองและส่ง `hello`
- **ถ้ารอ instance ใหม่ไม่ทัน:** ได้ 502 `{"error":"after_restore_failed","undo":"…"}`
  - การกู้ถูกตั้งไว้แล้วและมีผลเมื่อ object รีสตาร์ต แต่ห้องยังไม่ได้ตั้ง reset floor (hub: ยังไม่ได้ลบ push subscription ของ session ที่ยกเลิกแล้ว)
  - ให้เรียก `apply` ซ้ำทันทีด้วย bookmark เดิม: กู้ไปจุดเดิมอีกครั้งและตั้ง floor
  - เก็บ `undo` ของครั้งแรกไว้ ตัวนั้นคือตัวที่ย้อนกลับไปก่อนกู้ ส่วน undo ของครั้งที่สองชี้สถานะหลังกู้ครั้งแรก

### รูปแบบ HTTP

| Route | Body | ตอบเมื่อสำเร็จ | ตอบเมื่อพลาด |
|---|---|---|---|
| `bookmark` | `{"cls":"room"\|"hub","name":"…","at":<epoch ms>}` | 200 `{"bookmark":"…"}` | 400 `invalid_body` / `invalid_at`, 500 `bookmark_failed` |
| `apply` | `{"cls":"room"\|"hub","name":"…","bookmark":"…"}` | room: 200 `{"undo":"…","lastCursor":<n>,"announced":<hub ที่รับ reset หรือ null>}`; hub: 200 `{"undo":"…"}` | 400 `invalid_body`, 500 `restore_failed` (ตั้งการกู้ไม่ได้ เช่น bookmark ผิด ห้องยังเขียนได้ตามเดิม), 502 `after_restore_failed` + `undo` |
| `drill` | `{"name":"drill-…","op":"write"\|"read"\|"wipe","marker":"…"}` (`marker` เฉพาะ write) | write/wipe: 200 `{"ok":true}`; read: 200 `{"markers":[…]}` | 400 `invalid_body` / `not_a_drill_name`, 409 `real_room` |

- `at` ต้องไม่อยู่ในอนาคตตามนาฬิกาของ server ให้ใช้ "ตอนนี้ลบ 2 วินาที" เสมอ
- `drill` ใช้ได้เฉพาะชื่อที่ขึ้นต้นด้วย `drill-` และปฏิเสธ object ที่เป็นห้องจริง (มี `meta.room_id`) `bookmark` กับ `apply` ใช้กับ object ซ้อมได้ด้วย `cls: "room"`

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

# เรียก route กู้: restore <bookmark|apply|drill> '<json>'
restore() {
  curl -sS -X POST "$HOST/api/restore/$1" \
    -H "Origin: $HOST" -H 'Content-Type: application/json' \
    -H "X-Restore-Token: $TOKEN" --data "$2"
  echo
}
```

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
sleep 5
AT=$(( $(date +%s) * 1000 - 2000 ))                                          # หลัง A ไม่กี่วินาที
restore bookmark "{\"cls\":\"room\",\"name\":\"$NAME\",\"at\":$AT}"         # {"bookmark":"<B1>"}
sleep 3
restore drill "{\"name\":\"$NAME\",\"op\":\"write\",\"marker\":\"B\"}"
restore drill "{\"name\":\"$NAME\",\"op\":\"read\"}"                        # {"markers":["A","B"]}
restore apply "{\"cls\":\"room\",\"name\":\"$NAME\",\"bookmark\":\"<B1>\"}" # {"undo":"<U1>","lastCursor":1,"announced":0}
restore drill "{\"name\":\"$NAME\",\"op\":\"read\"}"                        # {"markers":["A"]}
# (เลือกทำ) ย้อนการกู้ แล้วต้องเห็น A, B อีกครั้ง
restore apply "{\"cls\":\"room\",\"name\":\"$NAME\",\"bookmark\":\"<U1>\"}"
restore drill "{\"name\":\"$NAME\",\"op\":\"read\"}"                        # {"markers":["A","B"]}
restore drill "{\"name\":\"$NAME\",\"op\":\"wipe\"}"                        # {"ok":true}
restore drill "{\"name\":\"$NAME\",\"op\":\"read\"}"                        # {"markers":[]}
```

### 4. ห้องจริงบน dev

ใช้บัญชีทดสอบของ dev สองบัญชี (ดู ledger) เปิดห้องค้างไว้บนสองเครื่อง

1. ส่ง 3 ข้อความ รอ 5 วินาที แล้วจด `AT=$(( $(date +%s) * 1000 - 2000 ))` รออีก 3 วินาที แล้วส่งอีก 2 ข้อความ (รวม 5)
2. ขอ bookmark และกู้ห้อง (`<ROOM_ID>` = `rooms.id` ของห้องนั้น)

   ```sh
   ROOM='<ROOM_ID>'
   restore bookmark "{\"cls\":\"room\",\"name\":\"$ROOM\",\"at\":$AT}"           # <B2>
   restore apply "{\"cls\":\"room\",\"name\":\"$ROOM\",\"bookmark\":\"<B2>\"}"   # {"undo":"<U2>","lastCursor":…,"announced":2}
   ```

3. ทั้งสองเครื่องต้องโหลดห้องใหม่เองและเห็น 3 ข้อความ
4. ส่งข้อความใหม่จากเครื่องหนึ่ง ทั้งสองเครื่องต้องเห็นตรงกัน
5. (ถ้าทำได้) เครื่องที่ปิดแอปไว้ระหว่างกู้ เปิดแล้วต้องโหลดห้องใหม่และเห็นข้อมูลเดียวกัน
6. `npx wrangler tail` ระหว่างทำ ต้องเห็นบรรทัด `"event":"restore"` และไม่มี token หรือ bookmark ในนั้น

ห้องนี้กู้แค่ DO เพราะการส่งข้อความไม่แตะ D1 (สมาชิกห้องไม่เปลี่ยนหลัง `AT`) ตอนกู้จริงที่ D1 เปลี่ยนด้วยให้ทำตามกฎข้อ 1

### 5. ปิด token

ทำตามหัวข้อ "ปิด token" แล้ว `/api/restore/bookmark` ต้องได้ 404

## กู้จริงบน prod

**ต้องมีก่อน:** Jean อนุมัติในแชท (การกู้คือการเขียนข้อมูลบน prod) และเลือกช่วงที่ Jean ไม่ได้ใช้แอป ตั้งค่า shell แบบ prod แล้วเก็บไฟล์ทุกไฟล์ที่ได้ไว้นอก repo, vault และ hub เพราะมีข้อมูลจริง

1. **เลือก `T`** (epoch ms) ก่อนเหตุที่ทำให้ข้อมูลเสีย และไม่เก่ากว่า 7 วัน (ขีดของ D1)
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
5. **กู้ D1 ไปที่ `T`:**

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

7. **กู้ DO ไปที่ `T` เดียวกัน** ทุกห้องและทุก hub ที่ได้รับผล (ถ้าไม่แน่ใจ ทำทั้งหมดจากรายการในข้อ 3) จด undo ทุกตัวลงไฟล์นอก repo

   ```sh
   UNDO="$HOME/null-chat-undo-$(date +%Y%m%d-%H%M).jsonl"
   for ROOM in <room ids>; do
     B=$(restore bookmark "{\"cls\":\"room\",\"name\":\"$ROOM\",\"at\":<T>}" | jq -r .bookmark)
     printf '{"cls":"room","name":"%s","result":%s}\n' "$ROOM" \
       "$(restore apply "{\"cls\":\"room\",\"name\":\"$ROOM\",\"bookmark\":\"$B\"}")" >> "$UNDO"
   done
   for USER in <user ids>; do
     B=$(restore bookmark "{\"cls\":\"hub\",\"name\":\"$USER\",\"at\":<T>}" | jq -r .bookmark)
     printf '{"cls":"hub","name":"%s","result":%s}\n' "$USER" \
       "$(restore apply "{\"cls\":\"hub\",\"name\":\"$USER\",\"bookmark\":\"$B\"}")" >> "$UNDO"
   done
   grep -c after_restore_failed "$UNDO"   # ต้องได้ 0 ถ้าไม่ใช่ ทำ apply ของตัวนั้นซ้ำ
   ```

8. **ตรวจ:** จำนวนแถวสมเหตุสมผลกับ `T`, บัญชีของ Jean ครบ, เปิดแอปแล้วห้องโหลดใหม่และข้อความตรงกับ `T`, ส่งข้อความใหม่ได้ทั้งสองฝั่ง
9. **ปิด token** และตรวจ 404

**ย้อนการกู้ทั้งหมด:** D1 ใช้ `time-travel restore --bookmark=<UD>` และ DO ใช้ `apply` ด้วย `undo` ของแต่ละตัวในไฟล์ `$UNDO` (ต้องตั้ง token อีกครั้ง)

## ซ้อมบน prod (Task 19)

- ทำตาม "ซ้อมบน dev" ข้อ 2 และ 3 ด้วยค่า shell แบบ prod หลัง Jean อนุมัติ
- D1: export ก่อน (ข้อ 2 ของ "กู้จริงบน prod") แล้วใส่แถว `rate_limits('drill:<ts>')` กู้กลับไป `<B0>` และตรวจว่าบัญชีของ Jean ครบ
- DO: ใช้เฉพาะ object ซ้อมชื่อ `drill-…` ที่สร้างใหม่ **ห้ามเรียก `bookmark` หรือ `apply` กับห้องหรือ hub ของ Jean**
- ปิด token ทันทีที่เสร็จ
