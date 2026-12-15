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

## Task 1 — Figma

(รอ)

## Tasks
