# SDD ledger — plan: docs/superpowers/plans/2026-12-15-null-chat-desktop-plan.md

> บันทึกการลงมือของแผน UX/UI บนคอม (รูปแบบเดียวกับ ledger ของแผน 2)
> - บรรทัด `Ruling` คือการตัดสินใจที่ Claude ทำแทน Jean ระหว่างลงมือ
> - บรรทัด `minor (deferred)` คือรายการที่เลื่อนไปเก็บใน final review หรือ task หลัง
> - ไฟล์นี้คือ ledger ตัวจริง (`.superpowers/sdd/2026-12-15-null-chat-desktop-plan/progress.md` เป็น symlink มาที่นี่)

Spec: docs/superpowers/specs/2026-12-15-null-chat-desktop-design.md (binding, Jean อนุมัติ 2026-12-15) + docs/superpowers/specs/2026-12-11-null-chat-ui-design.md (binding ทุกข้อที่ spec บนคอมไม่ได้แก้). Global Constraints ของแผนก็ bind ด้วย
Branch: `claude/desktop-ux-ui` (worktree `infallible-ardinghelli-08ff96`) ตัดจาก `claude/next-plan-95db75` @ c7aa3da แล้ว cherry-pick `8b945f1` (ขอบเบลอ 28 px ที่อยู่บน prod `14f9f8bc`) เป็น `8933aa9` ไม่ commit ลง main · ไม่ push จนกว่า Jean สั่ง · dev deploy โดย controller ได้ · prod เฉพาะเมื่อ Jean อนุมัติในแชท
Baseline (8933aa9): ดูหัวข้อ "Baseline" ด้านล่าง

## Baseline

8933aa9 (2026-12-15): typecheck OK · client 894/894 (62 ไฟล์) · worker ไม่ได้รัน (แผนนี้ไม่แตะ worker; รันใน Task 11)

## Pre-flight scan (2026-12-15)

| Pair / task | Produces → consumes | Finding |
|---|---|---|
| T1 → T4–T10 | ข้อความบนจอใน Global Constraints, ภาพ Figma ร่าง 3 | T4–T10 รอ Jean อนุมัติ Task 1 ส่วน T2–T3 ไม่มี UI → R1 |
| T2 → T3, T4, T5, T6, T7, T8, T9 | `Layout`, `layoutFor`, `useLayout` | OK |
| T3 → T4, T8, T9 | `NavProvider({ wide })`, `openWide`, `switchTabWide` | OK; T8 Alt+↑/↓ ใช้ `nav.push(room)` ซึ่งพาไปแท็บแชทเองตาม T3 |
| T3 self | "เทสต์เดิม 73 ข้อ" | จำนวนเป็นของตอนเขียนแผน ใช้ "เทสต์เดิมของ `nav.test.ts` ทุกข้อผ่านโดยไม่แก้" แทน |
| T4 ↔ T8 ↔ T9 | `src/client/shell/parts.tsx` (T4 สร้าง, T8 เพิ่ม `useShortcuts`, T9 เพิ่ม lazy `QuickSwitcher`) | ทำตามลำดับ ไม่ชนกัน |
| T4 self | "แถวที่เปิดอยู่" มีแค่ `Chats.tsx`, `Friends.tsx` | spec ข้อ 5.3 พูดถึงแถวในคอลัมน์กลางทุกแท็บ รวมเมนูเพิ่มเติม → R2 |
| T4 ↔ T6 | Esc ในห้อง | T4 ไม่ผูก Esc กับห้อง; T6 เทสต์ว่า Esc ไม่ปิดห้อง OK |
| T5 → T6 | `NavBar` `leading` / `trailing` | OK |
| T5, T6, T7, T10 | ทั้งหมดแก้ `Room.tsx` | ทำตามลำดับ |
| T6 self | `FriendProfile` แยกจาก `FriendPage` ก่อน แล้วเทสต์เดิมต้องผ่าน | OK |
| T6 ↔ spec 5.4 | คลิก "ชื่อหรือรูป" บนหัวห้อง | แผนพูดถึงการคลิกชื่อ ส่วน spec รวมรูป (`leading`) ด้วย → R3 |
| T6 ↔ spec 7.3 | Esc ปิดแถบ "ตอบกลับ"/"กำลังแก้ไข" | ทุกวันนี้ Composer ปิดแถบนี้ด้วย Escape เฉพาะตอนโฟกัสอยู่ในช่องพิมพ์ (`Composer.tsx:147`) → R4 |
| T7 → Room | `onReply` = ค่าเดียวกับ `onSwipeReply` | OK |
| T8 self | `sortRooms` ย้ายจาก `Chats.tsx` | เทสต์ `Chats` เดิมต้องผ่าน OK |
| T8 → T9 | `sortRooms`, `useShortcuts(onSwitcher)` | OK |
| T9 self | `GlassDialog` ของ kit (`src/components/liquid-glass/glass-dialog.tsx` มีอยู่แล้ว) | OK ไม่ต้องติดตั้งเพิ่ม |
| T9 self | lazy chunk + `check-dist` | จด start size ลง ledger |
| T10 → `useTray().add(files, asFile)` | `src/client/components/AttachPicker.tsx:30` (แผนเขียน path ว่า `AttachPicker.tsx` เฉย ๆ) | OK มีอยู่จริง async ไม่ต้องรอผล |
| T11 self | ตรวจในเบราว์เซอร์, dev, Jean, prod | prod เฉพาะเมื่อ Jean อนุมัติ |

## Rulings

- R1: Task 2–3 (ช่วงความกว้าง, navigator) ลงมือระหว่างรอ Jean ตรวจ Figma ของ Task 1 — แผนกั้นไว้แค่ Task 4–10 และสองงานนี้ไม่มีหน้าจอ — ถ้าผิด: Jean อาจเปลี่ยนพฤติกรรม navigator ตอนดู Figma แล้วต้องแก้ Task 3
- R2: แถวที่เปิดอยู่ (`aria-current="page"` + พื้น `chip`) ทำในเมนูเพิ่มเติมด้วย ไม่ใช่แค่ `Chats` กับ `Friends` — spec ข้อ 5.3 พูดถึง "แถวในคอลัมน์กลาง" ทุกแท็บ และ Task 1 วาดเมนูเพิ่มเติมที่เปิดหน้าย่อยไว้ — ถ้าผิด: เพิ่มโค้ดเล็กน้อยใน `More.tsx` ที่ถอดออกได้
- R3: คลิกรูป (`leading`) บนหัวห้องก็เปิด/ปิดแผงเหมือนคลิกชื่อ — spec ข้อ 5.4 เขียนว่า "ชื่อหรือรูป" spec ชนะแผน — ถ้าผิด: ถอด handler ที่รูปออก
- R4: Esc ปิดแถบ "ตอบกลับ"/"กำลังแก้ไข" ตามเดิม (เฉพาะตอนโฟกัสอยู่ในช่องพิมพ์) ไม่ขยายเป็นระดับหน้าต่าง — ตอนแถบนี้เปิด ช่องพิมพ์ได้โฟกัสอยู่แล้ว และ spec ข้อ 7.3 ต้องการแค่ว่าไม่ปิดห้อง — ถ้าผิด: Jean กด Esc หลังคลิกที่อื่นแล้วแถบไม่ปิด ต้องเพิ่ม listener ระดับห้อง
- R5: `wide` ส่งเข้า `NavProvider` ที่ `src/client/main.tsx` ไม่ใช่ `App.tsx` ตามแผน — `NavProvider` mount อยู่ที่ `main.tsx:22` จึงใช้ component เล็ก ๆ ที่เรียก `useLayout()` ครอบไว้ โดย provider ต้องไม่ mount ใหม่ตอน `wide` เปลี่ยน — ถ้าผิด: ย้ายจุดส่งค่า ไม่กระทบพฤติกรรม
- R6: บนคอม หน้าที่เปิดจาก "ในหน้า" ที่เปิดอยู่ในพื้นที่หลัก (ไม่ใช่ห้อง) ต้องซ้อน ไม่แทน — spec ข้อ 6 และ 5.3 (ปุ่มกลับของชั้นที่สอง) ชนะแผนที่เขียนว่า openWide แทนหน้าเดิมเสมอ วันนี้มีจริงหนึ่งที่: เพิ่มเติม › การแจ้งเตือน › "ดูวิธีติดตั้ง" (`more/Notifications.tsx:69`) ทำโดยให้ `openWide` รับที่มา (`'list' | 'page'`, ค่าเริ่มต้น `'list'`) และให้ nav module มี provider ที่ทำให้ `useNav().push` ใต้หน้านั้นส่ง `'page'` ซึ่ง Task 4 ครอบหน้าในพื้นที่หลัก — ถ้าผิด: ถอด provider ออก พฤติกรรมกลับเป็นแทนหน้าเดิม
- R7 (ถอน 2026-12-15 หลัง review Task 3): ~~Task 3 ตัดสินว่าจะ replace หรือเขียน history ใหม่ด้วยการเทียบ seed แทนกติกา "แท็บเดิมและ historyIndex เท่าเดิม" ในแผน — ผลใน history เหมือนกันทุกกรณีที่เทสต์ และกรณีข้ามแท็บ seed ต่างที่ฐานเสมอ — ถ้าผิด: แก้ 2 บรรทัดใน `wideHistoryOp`~~ — reviewer พบว่าการ replace ข้ามแท็บเก็บ forward entry ไว้ (เช่น `/r/a/v/x` หลัง back จาก viewer) ส่วนกติกาของแผนเขียน history ใหม่ จึงกลับไปใช้กติกาของแผนตรงตัว
- R8: ไม่มีแอนิเมชันเลื่อนตอนเปิดจากคอลัมน์กลาง (spec ข้อ 6) ไปทำใน Task 4 ตามแผน ไม่ใช่ Task 3
- R12: รูปโปรไฟล์ล่างแถบซ้ายพาไปแท็บเพิ่มเติมแล้วเปิดโปรไฟล์ (spec ข้อ 5.2 "เปิด เพิ่มเติม > โปรไฟล์") ไม่ใช่ `nav.push` ที่ค้างแท็บเดิมตามแผน — spec ชนะ — ถ้าผิด: เปลี่ยนกลับเป็น push บรรทัดเดียว
- R13: บนคอม "รายการยังเห็นอยู่" คือแท็บที่เลือกอยู่ ไม่ว่าจะมีหน้าเปิดในพื้นที่หลักหรือไม่ (เดิมเช็ก `depth === 0`) ใช้กับ: แท็บการแจ้งเตือนนับว่าเห็นแล้ว, ตัวเลขในเพิ่มเติมรีเฟรช และแถบชวนเปิดแจ้งเตือนของแชท ส่วน toast ของห้องอื่นคงขึ้นตอนเปิดห้องอยู่ (spec ข้อ 6 พูดถึงปุ่ม "เปิด" ใน toast บนคอม) — ถ้าผิด: ตัวเลขการแจ้งเตือนค้างจนกว่าจะปิดหน้าในพื้นที่หลัก
- R14: ข้ามเส้น 800 px แล้วตำแหน่งเลื่อนไม่คงอยู่ (shell สลับตัว) ส่วนห้อง แท็บ stack และแบบร่างอยู่ครบ — spec ข้อ 5.1 บอกให้ตำแหน่งเลื่อนอยู่ด้วย แต่การย่อหน้าต่างข้าม 800 เกิดไม่บ่อย และห้องเปิดใหม่ตรงที่อ่านล่าสุดอยู่แล้ว เลื่อนไปเก็บใน final review — ถ้าผิด: Jean เห็นรายการกระโดดตอนย่อขยายหน้าต่าง
- R15: เทสต์ client ตั้งความกว้างหน้าต่างเริ่มต้น 393 px ใน `vitest.config.client.ts` เพราะ happy-dom เริ่มที่ 1024 px ซึ่งจะได้โครงบนคอม — เทสต์เดิมจึงยังทดสอบหน้ามือถือตามเดิม ไม่ได้แก้ assertion
- R16: ค่าที่จำของแผงขวา (`nullchat:roomPanel`) เขียนทุกครั้งที่อยู่ในช่วง dock รวมตอนขยายหน้าต่างจาก wide เข้า dock ด้วย (สถานะที่เห็นตอนนั้นจึงถูกจำ) — ถ้าเขียนเฉพาะตอนกดใน dock แผงที่ปิดใน dock จะเปิดเองตอนสลับห้อง เพราะ Room อ่านค่าใหม่ทุกห้อง ซึ่งแย่กว่า — ถ้าผิด: เปิดแอปที่ 1200 px แล้วขยายจอ แผงที่เคยเปิดค้างจะถูกจำเป็นปิด
- R17 (แก้ด้วย R25): ปุ่มตอบกลับตอนชี้และพื้นแถวตอนชี้ขึ้นตามชนิด pointer (`pointer: fine`) ไม่ใช่ตามความกว้าง หน้าต่างแคบที่ใช้เมาส์จึงเห็นด้วย — spec ข้อ 7.1 ผูกกับ `hover`/`pointer` และปุ่ม "…" เดิมก็ทำแบบนี้อยู่แล้ว มือถือและ iPad ที่ใช้นิ้วไม่เปลี่ยน — ถ้าผิด: ผูกเพิ่มกับ `useLayout() !== 'narrow'`
- R18: Alt+↑/↓ เดินตามรายการแชทเต็มที่เรียงแล้ว ไม่ใช่ตามผลค้นหาในช่องค้นหาของแท็บแชท (คำค้นเป็น state ในหน้า Chats) — spec ข้อ 7.3 พูดถึง "ลำดับในรายการแชท" — ถ้าผิด: ตอนกรองรายการอยู่ Alt+↓ อาจไปห้องที่ไม่อยู่ในผลค้น
- R19: Task 9 แก้เทสต์ของ Task 8 ใน `shortcutsNav.test.tsx` (ครึ่งที่บอกว่า Cmd/Ctrl+K ปล่อยให้เบราว์เซอร์ "จนกว่าจะมีกล่องค้น") — เป็นพฤติกรรมชั่วคราวที่ Task 9 ตั้งใจแทน ไม่ใช่ assertion ของเทสต์เดิมก่อนแผนนี้ จึงไม่ขัด Global Constraints — ถ้าผิด: ไม่มี (พฤติกรรมใหม่มีเทสต์ใน `quickSwitcherShell.test.tsx`)
- R20 (ถอน ดู R23): ~~Cmd/Ctrl+K ไม่ทำงานตอนมี modal อื่นเปิดอยู่ (viewer, ครอปรูป, dialog ยืนยัน, แผงลอย) และไม่ preventDefault — กล่องค้นจะไม่ซ้อนบน modal อื่น — ถ้าผิด: ตอนแผงลอยเปิด (800–1279 px) ต้องปิดแผงก่อนจึงกด Cmd/Ctrl+K ได้~~
- R21: ห้องรับไฟล์ที่ลากมาวางเฉพาะตอนที่เมนูแนบใช้ได้ (มีช่องพิมพ์ ไม่ได้กำลังแก้ไขข้อความ และไม่อยู่ในสถานะที่ปุ่มแนบถูกปิด) ตอนแก้ไขข้อความกรอบไม่ขึ้นและไม่รับไฟล์ — spec ข้อ 7.4 ให้ทำ "แบบเดียวกับเลือกจากเมนูแนบ" — ถ้าผิด: Jean ลากไฟล์ตอนแก้ไขแล้วไม่มีอะไรเกิด ต้องจบการแก้ไขก่อน
- R22: กันเบราว์เซอร์เปิดไฟล์ที่ลากมาวางทั้งแอปตอน login แล้ว ไม่ใช่แค่ตอนเปิดห้อง (ถอนคำสั่งเดิมของ controller ใน dispatch ของ Task 10 ที่ยอมให้นอกห้องใช้ค่าเริ่มต้นของเบราว์เซอร์) — spec ข้อ 7.4 "เบราว์เซอร์ต้องไม่เปิดไฟล์แทนแอป" ไม่มีเงื่อนไขว่าต้องเปิดห้อง
- R23 (แทน R20 หลัง final review): แผงลอยไม่นับเป็น modal ของคีย์ลัด Cmd/Ctrl+K และ Alt+↑/↓ ยังใช้ได้ตอนแผงลอยเปิด (เปิดห้องอื่นแล้วแผงลอยปิดเองตาม spec ข้อ 5.4) ส่วนเมนู (`role="menu"`) นับเป็นชั้นบนสุดที่คีย์ลัดต้องเงียบ — spec ข้อ 7.3 วางลำดับ Esc ว่า "เมนู → กล่อง Cmd/Ctrl+K → แผงลอย" กล่องค้นจึงต้องขึ้นเหนือแผงลอยได้ — ถ้าผิด: ไม่มี (เป็นการทำตาม spec)
- R24: บน Mac ใช้ Cmd+K อย่างเดียว ส่วนเครื่องอื่นใช้ Ctrl+K — บน Mac Ctrl+K ในช่องพิมพ์คือ "ลบถึงท้ายบรรทัด" ของระบบ และ spec เขียนว่า "Cmd/Ctrl+K" หมายถึงคีย์ของแต่ละระบบ — ถ้าผิด: คนที่กด Ctrl+K บน Mac จะไม่ได้กล่องค้น
- R25 (แก้ R17): ปุ่มตอบกลับตอนชี้ render เฉพาะตอนไม่ใช่ `narrow` หน้ามือถือจึงไม่มีปุ่มเพิ่มใน accessibility tree (VoiceOver บน iPhone) ส่วนพื้นแถวตอนชี้ยังผูกกับ `pointer: fine` ตามเดิม — anti-goal ข้อแรก (หน้ามือถือต้องไม่เปลี่ยน) ชนะ — ถ้าผิด: หน้าต่างแคบที่ใช้เมาส์ไม่มีปุ่มตอบกลับตอนชี้ (ยังมี "…" เหมือนเดิม)
- R26: Alt+↑/↓ ไม่ทำงานเมื่อโฟกัสอยู่ในช่องกรอกอื่นที่ไม่ใช่ช่องพิมพ์ของห้อง (ช่องค้นหา, โปรไฟล์, รหัสผ่าน, เพิ่มเพื่อน) — บน Mac Option+↓ เป็นท่าเลื่อน caret และสิ่งที่พิมพ์ค้างจะหายเมื่อเปลี่ยนหน้า — ถ้าผิด: ไม่มี

## Task 1 — Figma

- 2026-12-15 controller วาด Section "v1.x · Desktop ร่าง 3 (หน้าที่เหลือ ตาม spec ข้อ 10)" node `3476:3570` https://www.figma.com/design/x3dNZZSb9ytPylLnvnNRV9/Playground?node-id=3476-3570 (13 ภาพ × Light/Dark = 26 frame, clone จากร่าง 2 และหน้ามือถือเดิม ใช้ตัวแปรสี `Null[Chat] color` สลับ Dark ด้วย variable mode)
  - spec ข้อ 10.1 → A1–A4 พื้นที่หลักว่างของสี่แท็บ · 10.2 → B1 หน้าของเพื่อน, B2 เพิ่มเพื่อน · 10.3 → A3 แท็บการแจ้งเตือน, B3 เพิ่มเติม › การแจ้งเตือน · 10.4 + 10.8 → C1 ฟองกว้างสุด 480 px + tooltip บนแถบซ้าย · 10.5 → C2 · 10.6 → C3, C4 · 10.7 → C5 · 10.9 → C6
  - ระหว่างวาด: ผูกสีที่ร่าง 2 ฮาร์ดโค้ดไว้ 86 จุดเข้ากับตัวแปรสีเดิม (หัวคอลัมน์, หัวห้อง ฯลฯ) ให้โหมดมืดถูก และช่องค้นหาของ iOS kit ใช้ mode Dark ของ collection "Colors"
- R9: หน้าของเพื่อน (B1) ไม่มีแถบหัวบนคอม เพราะบนมือถือ `FriendPage` ไม่มีชื่อหัว (`NavBar` ไม่มี title) แถบหัวว่าง ๆ ที่ไม่มีทั้งปุ่มกลับและชื่อจึงไม่มีประโยชน์ — ถ้าผิด: Task 5 แสดงแถบหัวว่างแทน
- R10: เมนูของข้อความอีกฝั่ง (C2) มีแค่ "ตอบกลับ" กับ "คัดลอก" ตามสิทธิ์เดิม (แก้ไขกับยกเลิกส่งเป็นของข้อความเรา) — ตามที่แอปทำอยู่แล้ว
- R11: แถวของเราในรายชื่อสมาชิก (C6) อยู่ต่อจากเจ้าของกลุ่ม ชื่อ "Jean Purin (คุณ)" — งานของ v2 ตัดสินจริงตอนนั้น
- ผล: **Jean อนุมัติร่าง 3 ในแชท 2026-12-15** ("Approve, continue") ไม่มีข้อความบนจอที่เปลี่ยน Global Constraints ของแผนจึงใช้ตามเดิม · R9–R11 อนุมัติไปพร้อมกัน

## Tasks

### Task 2 — ช่วงความกว้าง
- implementer: sonnet · review: sonnet · spec ✅ · quality Approved · client 897/897
- minor (deferred): M2-1 test ใช้ `Set` เก็บ listener ทำให้จับการถอด listener ไม่ครบทั้งสอง query ไม่ได้ · M2-2 `snapshot()` สร้าง `MediaQueryList` ใหม่ทุกครั้ง · M2-3 `useLayout` คำนวณซ้ำแทนการใช้ `layoutFor`
- Task 2: complete (commits b4bb90e..f1279fc, review clean)

### Task 3 — Navigator โหมดกว้าง
- implementer: opus · review: opus · commits 359dc7a, b0ba7e1 (R6) · client 917/917
- review รอบแรก: spec ❌ เฉพาะ R7 · Important 1 ข้อ (I3-1: cross-tab `replace` เก็บ forward entry ต่างจากกติกาของแผน happy-dom ซ่อนไว้เพราะ `replaceState` ตัด forward entry)
- minor (deferred): M3-1 เทสต์ R6 "จากรายการ" แยก replace กับ push ได้แค่จากการ back ท้ายสุด · M3-2 `isWide.current = wide` เขียน ref ระหว่าง render · M3-3 `replace` ในโหมดกว้างเริ่ม rewrite ได้ระหว่างที่ walk ก่อนหน้ายังไม่จบ (ไม่มีจุดเรียกตอนนี้) · M3-4 Task 4 ต้องครอบหน้าในพื้นที่หลักด้วย `NavFromPage` และ review ต้องเช็กการคลิกชื่อห้อง · M3-5 `LayoutNav` ใน `main.tsx` ไม่มีเทสต์
- Task 3: fix round 1/5 (1 addressed, 0 open — I3-1 tab change เขียน history ใหม่ตามกติกาของแผน; commits b0ba7e1..8a584c8) · re-review: sonnet · client 920/920
- minor (deferred): M3-6 การ replace ในแท็บเดิมยังเก็บ forward entry ในเบราว์เซอร์จริง (ตามกติกาของแผน) · M3-7 `wideHistoryOp` ดูแค่ index ไม่ดูหน้าข้างล่าง (ไม่มีทางเกิดกับ route ตอนนี้)
- Task 3: complete (commits f1279fc..8a584c8, review clean after 1 fix round)

### Task 4 — โครงบนคอม
- implementer: opus · review: opus · commits f5d30a5 (ย้ายชิ้นส่วน), a27ab20, 80ad8b3 (R12, R13) · client 933/933 · start JS 222.63 KB
- review รอบแรก: spec ✅ · Important 1 ข้อ (I4-1: ตัวเลขในเมนูเพิ่มเติมค้างบนคอมเมื่อหน้าข้าง ๆ เปลี่ยนค่า เช่นปลดบล็อกหรือออกจากระบบอุปกรณ์ ผลจาก R13)
- minor (deferred): M4-1 ไม่มีเทสต์รวมว่าเปิดจากรายการแล้วไม่เลื่อน (มีแค่ unit ของ `navDirectionWide`) · M4-2 เปิดหน้าจากแถวแล้วโฟกัสย้ายไปพื้นที่หลักทุกครั้ง ผู้ใช้คีย์บอร์ดหลุดจากรายการ (ดูต่อใน Task 8/9) · M4-3 `PageState` ตอนโหลดหรือโหลดไม่สำเร็จมีปุ่มกลับเสมอ (Task 5 ต้องครอบ) · M4-4 ลูกศรซ้ายขวาก็เลื่อนในแถบซ้ายได้ · M4-5 `shell/parts.tsx` ไม่มีบรรทัดว่างท้ายไฟล์
- Task 4: fix round 1/5 (2 addressed, 0 open — I4-1 ตัวเลขในเมนูเพิ่มเติมโหลดใหม่เมื่อหน้าข้าง ๆ เปลี่ยนหรือปิด, M4-5 บรรทัดว่างท้ายไฟล์; commits 80ad8b3..18faa35) · re-review: sonnet · client 934/934
- Task 4: complete (commits 3a4e717..18faa35, review clean after 1 fix round)

### Task 5 — หัวหน้าบนคอม
- implementer: sonnet · review: sonnet · commit 47901c7 · client 941/941
- review รอบแรก: spec ❌ (I5-1 บรรทัดรองบนคอม 13 px แทน 14 px) · ⚠️ ห้องวัดความสูงแถบหัวเพื่อเว้นที่ในรายการข้อความหรือไม่ → controller ยืนยันเป็นงานที่ต้องเช็ก (I5-2) รวมกับ minor ที่ว่าหัวห้องหายตอนโหลดแล้วโผล่มาทีหลัง (ห้องเปิดบ่อย จึงยกเป็น Important)
- minor (deferred): M5-1 `useNav()` ใน try/catch (ปลอดภัยแต่ `useOptionalNav()` สะอาดกว่า) · M5-3 เทสต์ยังไม่ครอบ wide ไม่มี NavProvider, `leading` ของ Room, `onTitleTap` และเครื่องหมายปิดแจ้งเตือนบนแถบกว้าง · M5-4 ลำดับ import ใน Room · M5-5 `below` บนคอมไม่มีเส้นคั่น
- Task 5: fix round 1/5 (3 addressed, 0 open — I5-1 บรรทัดรอง 14/18 px, I5-2a ห้องเว้นที่ตามแถบหัวผ่าน `--bar-top` อยู่แล้ว, I5-2b หัวห้องอยู่ตั้งแต่เฟรมแรก; commits 47901c7..b3ba323) · re-review: sonnet · client 942/942
- Task 5: complete (commits 39d398b..b3ba323, review clean after 1 fix round)

### Task 6 — แผงขวาของห้อง
- implementer: opus · review: opus · commits 7514f4c (แยก FriendProfile), 45ddbb9 · client 960/960 · start JS 222.86 KB
- review: spec ✅ · quality Approved · ไม่มี Important
- minor (deferred): M6-1 นโยบายค่าที่จำ → R16 · M6-2 ย่อจอจาก dock เป็น float ตอนโฟกัสอยู่ในห้อง แผงลอยไม่ดักโฟกัสและ Esc ไม่ปิด (เกิดเฉพาะตอนย่อหน้าต่าง) · M6-3 กดปุ่มแผงก่อน summary มาถึง แผงโผล่ทีหลังและดึงโฟกัส · M6-4 รูปบนหัวห้องเป็นปุ่มที่ `aria-hidden` · M6-5 เทสต์ยังไม่ครอบ Shift+Tab จากหัวแผง และโฟกัสกลับไปที่ชื่อเมื่อเปิดจากชื่อ
- Task 6: complete (commits 112bbd4..45ddbb9, review clean)

### Task 7 — ปุ่มตอบกลับตอนชี้ และความกว้างฟอง
- implementer: sonnet · review: sonnet · commit 7e44370 · client 964/964 · `onReply` ต่อใน `Timeline.tsx` (ไม่ใช่ `Room.tsx` ตามแผน เพราะ Timeline เป็นตัว render `MessageItem`)
- review: spec ✅ · quality Approved
- minor (deferred): M7-1 พื้นแถวตอนชี้ (`surface`) ใกล้สีฟองของอีกฝั่งมาก ฟองแทบกลืนไปกับแถว → เช็กในเบราว์เซอร์ Task 11 · M7-2 `flex-row` ซ้ำสองทาง และ wrapper ว่างได้ · M7-3 ไม่มีเทสต์ฝั่งข้อความเรา · M7-4 เทสต์เช็ก class ไม่ได้เช็ก hover จริง
- Task 7: complete (commits 515a889..7e44370, review clean)

### Task 8 — Alt+↑/↓
- implementer: sonnet · review: sonnet · commit 500662a · client 970/970
- review รอบแรก: Important 2 ข้อ — I8-1 Alt+↑/↓ ทำงานหลัง viewer และ modal (viewer เปิดอยู่แล้ว Alt+↓ ไปห้องแรก) · I8-2 ขาดเทสต์จากแท็บอื่น, Alt+↑ ตอนไม่มีห้องเปิด, Alt+↑ ที่ห้องแรก และลำดับที่มีห้องว่างผ่านรายการจริง
- minor (deferred): M8-1 `preventDefault` ที่ปลายรายการ (ไม่ได้บอกไว้) · M8-2 คอมเมนต์หัว `shortcutsNav.test.tsx` คัดมาจาก wideShell · M8-3 fixture ที่ไม่ได้ใช้ · M8-4 สร้าง `roomPreview` ทุกห้องทุกครั้งที่กด · M8-5 `latest.current` เขียนระหว่าง render
- Task 8: fix round 1/5 (3 addressed, 0 open — I8-1 ไม่ทำงานหลัง viewer และ dialog (`[aria-modal="true"], [role="dialog"], [role="alertdialog"]`) แผงข้างห้องใน dock ไม่มี role นี้จึงยังใช้ได้, I8-2 เทสต์ครบ, M8-2 คอมเมนต์; commits 500662a..3df4a48) · re-review: sonnet · client 974/974
- minor (deferred): M8-6 selector ของ modal เป็นแบบทั้งหน้า ถ้าวันหลังมี element `role="dialog"` ค้างใน DOM คีย์ลัดจะเงียบไป · ⚠️ Task 11 เช็กในเบราว์เซอร์จริงว่า dialog ของ kit ที่ปิดแล้วไม่ค้าง `role="alertdialog"` ใน DOM
- Task 8: complete (commits c832259..3df4a48, review clean after 1 fix round)

### Task 9 — Cmd/Ctrl+K
- implementer: opus · review: opus · commit 403a4ff · client 992/992 · start JS 223.63 KB · `QuickSwitcher-*.js` แยก chunk 1.82 KB gzip
- review: spec ✅ · quality Approved
- minor (deferred): M9-1 โหลด chunk ไม่สำเร็จแล้วกล่องปิดเงียบ ๆ และเสียจนรีโหลดหน้า (ควรมี toast) · M9-2 ช่องค้นไม่มีวงโฟกัสให้เห็น · M9-3 `aria-expanded` ตายตัว และข้อความ "ไม่พบ…" ไม่อยู่ใน live region · M9-4 กล่องว่างตอน rooms ยังเป็น null · M9-5 NFC ไม่รวม ำ กับ ํ+า · M9-6 ⚠️ Task 11 เช็กโฟกัสหลังเปิดห้องจากกล่องค้น · M9-7 harness ของ `quickSwitcherShell.test.tsx` คัดมาทั้งก้อน · M9-8 → R19 · M9-9 ชื่อ `QuickSwitch` กับ `QuickSwitcher` ใกล้กัน · M9-10 มือถือโหลด chunk กล่องค้นล่วงหน้าตอนว่าง (1.8 KB)
- Task 9: complete (commits 294658e..403a4ff, review clean)

### Task 10 — ลากไฟล์มาวาง
- implementer: sonnet · review: sonnet · commit c2ade98 · client 1000/1000 · start JS 223.62 KB · tray ต่อผ่าน prop `addFiles` (ref) ของ Composer ใช้ tray ตัวเดียวกัน
- review รอบแรก: spec ❌ — I10-1 ไม่มีตัวกันตอนไม่มีห้องเปิด เบราว์เซอร์จึงเปิดไฟล์และออกจากแอป (→ R22) · I10-2 ไฟล์ที่วางตอนแก้ไขข้อความเข้า tray ที่ซ่อนอยู่ (→ R21)
- minor (deferred): M10-1 กรอบอาจค้างถ้ายกเลิกลากด้วย Escape (ไฟล์จาก Finder ไม่มี `dragend` ในหน้า) · M10-2 `depth` ไม่ reset ตอน `enabled` เปลี่ยนกลางการลาก · M10-3 เทสต์ยังไม่ครอบกรอบค้างและ `enabled` เปลี่ยนกลางทาง และคอมเมนต์หัวไฟล์เทสต์คัดมาจากเทสต์แผง · M10-4 ลำดับ import ใน Room
- Task 10: fix round 1/5 (4 addressed, 0 open — I10-1 `useBlockFileDrop()` ใน `Frame` เป็นเจ้าของ preventDefault ตัวเดียว, I10-2 รับไฟล์เฉพาะตอนมีช่องพิมพ์ ไม่ waiting ไม่แก้ไข, M10-2, M10-3; commits c2ade98..0d02708) · re-review: sonnet · client 1003/1003
- minor (deferred): M10-5 ตัว getter/setter ของ `depth` ใช้ `depthRef.current` ตรง ๆ ได้ · M10-6 ไม่มีเทสต์แยกของสถานะ waiting
- Task 10: complete (commits 1e2a8cc..0d02708, review clean after 1 fix round)

## Task 11 — ตรวจรับ

- Step 1 (33e1391): typecheck OK · worker 400/400 · client 1003/1003 (73 ไฟล์) · build OK · start JS 224.03 KB gzip (งบ 236.00) · `QuickSwitcher` เป็น chunk แยก
- Step 2 controller ตรวจในเบราว์เซอร์ (local `npm run dev` + local D1 ของ worktree นี้ ไม่ใช่ dev หรือ prod) ด้วย Playwright + Chrome แบบ headless (ตาม R45 ของแผน 2: สองบัญชีต้องใช้สอง cookie jar) บัญชีทดสอบ local เท่านั้น: `jean-bcfjza` ("Jean Local") เป็นเพื่อนกับ `mint-squjxy`, `pim-xhr8qz`, `ton-s77zsf` (สมัครผ่าน API โดยใส่ `CF-Connecting-IP` ต่างกันเพื่อผ่าน rate limit ของ local) cookie และ screenshot อยู่ใน scratchpad ของ session
  - ผ่าน 27/27: โครงที่ 1440, 1280, 1279, 1024, 800 (แถบซ้ายขึ้น) และ 799, 393 (หน้ามือถือ) · ย่อขยาย 1440→1024→700→1024→1440 ตอนพิมพ์ค้างและเปิดแผง: ห้องและแบบร่างอยู่ครบ (แผงปิดเมื่อข้ามลงต่ำกว่า 800) · ลิงก์ลึก `/r/:id`, `/u/:userId`, `/more/devices` ทั้ง 1280 และ 393 แล้ว back ได้หน้าแรกของแท็บ · สลับห้องแล้ว `history.length` ไม่เพิ่ม · back จากห้องได้รายการกับ "เลือกแชทเพื่อเริ่มคุย" · กดแท็บบนแถบซ้ายตอนเปิดห้องแล้วห้องปิด · Alt+↓ เปิดห้องแรกแล้วห้องถัดไป · Esc ตอนไม่มีอะไรเปิดไม่ปิดห้อง · Cmd+K → "mint" → Enter เปิดห้อง Mint (โฟกัสไปที่หัวห้อง h1) · ปิดกล่องค้นแล้วไม่มี `role="dialog"` ค้าง (ปิด ⚠️ ของ M8-6/M9) · วางไฟล์นอกห้องที่ 1280 และบนแท็บเพื่อนที่ 393 ถูก preventDefault · ลด motion เปิดหน้าย่อยได้
  - ภาพ (สว่างและมืด): แผงข้างห้องที่ 1440, แผงลอยที่ 1024, กล่องค้น, ค้นไม่เจอ, กรอบวางไฟล์, ชี้ที่ข้อความ (แถบตอบกลับ + … ขึ้นถูกที่) และ tooltip บนแถบซ้ายตอนโฟกัส
  - พบ: BR-1 หัวห้องบนคอมยังมีลูกศร ">" หลังชื่อแบบมือถือ ทั้งที่คลิกแล้วเปิดแผง (Figma ไม่มี) → เข้า fix wave · M7-1 ยืนยันในเบราว์เซอร์ว่าฟองของอีกฝั่งแทบกลืนกับพื้นแถวตอนชี้ทั้งสองโหมด (ตรงกับ Figma C2 ที่ Jean อนุมัติ) → ให้ Jean ดูบนเครื่องจริง

## Final review (whole branch 8933aa9..33e1391, opus)

- ผล: **With fixes** · Critical 1 · Important 3 · Minor 5 · triage minor ที่เลื่อนไว้: ต้องแก้ก่อน prod คือ M10-1 และ M3-3
  - F-C1: กติกา navigator โหมดกว้างรั่วไปหน้าก่อน login (`main.tsx` `LayoutNav` ส่ง `wide` ทั้งแอป) บนจอ ≥ 800 px `/signin` → รออนุมัติ → back ได้หน้า Start แทนฟอร์ม, คู่มือติดตั้งจากหน้า sign-in ได้ข้อความผิดชุด, หน้า `/add/:username` หายหลังเปิดคู่มือ — ขัด spec ข้อ 8 และ anti-goal เรื่อง back
  - F-I2: `useShortcuts` ใน `Frame` subscribe `useRoomsList()`/`useRoomsData()` ทำให้ทั้ง shell render ใหม่ทุกข้อความ รวมบนมือถือ
  - F-I3: R20 ขัด spec ข้อ 7.3 → R23
  - F-I4: Alt+↑/↓ ทำงานในช่องกรอกอื่น → R26
  - F-M5 (= M3-3): `reset` ไม่กันตอน walk ก่อนหน้ายังไม่จบ ตอนนี้มีจุดเรียกจริงแล้ว (รูปบนแถบซ้าย, แตะ push)
  - F-M6: Esc ของแผงลอยใช้ได้เฉพาะตอนโฟกัสอยู่ในแผง (รวม M6-2)
  - F-M7: ปุ่มตอบกลับเพิ่มปุ่มใน accessibility tree บนมือถือ → R25
  - F-M8: Ctrl+K บน Mac → R24
  - F-M9: Alt+↑/↓ ทำงานตอนเมนูของข้อความเปิด → R23
  - M10-1: กรอบวางไฟล์ค้างได้ (ยกเลิกลากด้วย Esc หรือ element ใต้เมาส์ถูกลบกลางการลาก) ซึ่งบังห้องทั้งห้อง
  - BR-1 (จากการตรวจในเบราว์เซอร์): ลูกศร ">" หลังชื่อห้องบนคอม
- Fix wave: ส่งทุกข้อข้างบนให้ implementer ตัวเดียว (opus)
- Fix wave (opus): 8 commits f608593..f7c5bc6 — 90147dd F-C1 (`wide` เฉพาะตอน shell ที่ login แล้วอยู่บนจอ ผ่าน `useSignedInShell` + `Nav.wide` ให้ NavBar ใช้แถบบนคอมเฉพาะใน shell นั้น: หน้า `/signin` ที่ ≥ 800 px เดิมไม่มีปุ่มกลับด้วย) · 4a0aea2 F-I2 (leaf `Shortcuts`) · 4b1b047 F-I3/F-M9/F-I4/F-M8 · 9e1fb37 F-M6 · c31ebfe F-M5 · 7badfe9 F-M7 · 8a1cdfd M10-1 · f7c5bc6 BR-1 · client 1035/1035 · worker 400/400 · start JS 224.44 KB
- Re-review (opus): All findings addressed, no new Critical/Important breakage · เทสต์ที่แก้ assertion อยู่ในไฟล์ของแผนนี้เท่านั้น (Task 7–9 ตาม R24/R25) ไฟล์ก่อนแผนได้แค่เทสต์หรือ setup เพิ่ม
- minor (deferred): MF-1 ตอนแผงลอยเปิด Esc ในช่องค้นหารายการแชทปิดแผงแทนการล้างคำค้น (800–1279 px) · MF-2 watchdog ของกรอบวางไฟล์ 250 ms ต่ำกว่าจังหวะ dragover ตาม spec HTML (350±200 ms) อาจกะพริบใน Safari → ให้ Jean ลองบน Mac Safari · MF-3 `reset` ระหว่าง back ธรรมดายังไม่ประสานกัน (มีมาก่อนแผนนี้) · MF-4 effect ตอน mount ครั้งแรกของ shell ยังวิ่งด้วยกติกามือถือหนึ่ง commit (ไม่มีผลตอนนี้)
- Controller ตรวจซ้ำในเบราว์เซอร์หลัง fix wave (local): 33/33 ผ่าน รวม 6 ข้อใหม่ — `/signin` ที่ 1024 ยังมีปุ่มกลับ, หัวห้องบนคอมไม่มีลูกศร, แผงลอยเปิดอยู่แล้ว Cmd+K เปิดกล่องค้นได้, Esc ปิดกล่องค้นก่อนแล้วจึงปิดแผง ห้องยังอยู่, Alt+↓ ตอนแผงลอยเปิดไปห้องถัดไปและแผงปิด, Alt+↓ ในช่องค้นหาไม่ทำอะไร
- Final review: clean
- Step 3 dev deploy (2026-12-15, commit ของ ledger ล่าสุดบน f7c5bc6): `npm run db:migrate:dev` (ไม่มี migration ใหม่) → `npm run build` → `npx wrangler deploy` · **dev version `5c07e9c9`** https://null-chat-dev.purin-tae1997.workers.dev · หน้าแรกตอบ 200 และเสิร์ฟ entry ของ build นี้
- Step 4: ส่งรายการตรวจบนเครื่องจริงให้ Jean (Mac Safari/Chrome, iPad สองแนว, iPhone, push) → **Jean ตอบในแชท 2026-12-15: "All pass"** ไม่มีข้อแก้
- Step 6 (ส่วน spec): spec UI ข้อ 2 และข้อ 5.3 ชี้มาที่ spec บนคอมแล้ว
- Step 5 prod (Jean อนุมัติในแชท 2026-12-15: "Deploy to prod"): D1 bookmark ก่อน deploy `0000002d-00000000-00005142-14155d7d4ef867b2c7bb3ce0e11302af` · `npm run db:migrate:prod` (ไม่มี migration ใหม่) · `CLOUDFLARE_ENV=production npm run build` (start JS 224.44 KB) · `npx wrangler deploy` → **prod version `e32b94b4`** ที่ chatbynull.site ตอบ 200 และเสิร์ฟ entry เดียวกับ dev · ย้อนได้ที่ `14f9f8bc` · build dev ใหม่หลัง deploy ตาม README
- Step 6: README เพิ่มแถวประวัติ deploy และเป้าย้อน
- Task 11: complete
