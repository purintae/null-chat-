# Null[Chat] เติมรายการให้เอง Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**สถานะ:** Jean อนุมัติ Spec และสั่งเริ่ม 23 ธ.ค. 2026 ทำใน session เดียว แล้วตรวจทั้ง branch หนึ่งรอบ

**Goal:** ขึ้นบรรทัดใหม่ในช่องพิมพ์ของห้องแล้วได้ `- ` หรือเลขถัดไป ข้อความที่ส่งยังเป็นตัวอักษรธรรมดา

**Architecture:** กฎเป็นฟังก์ชันล้วนใน `src/client/lib/listLines.ts` ส่วน `Composer.tsx` ฟัง `beforeinput` ของเบราว์เซอร์แล้วแทรกด้วย `execCommand` เพื่อให้ Undo ยังใช้ได้

**Tech Stack:** React 19, TypeScript, Vitest (happy-dom)

**Spec:** [2026-12-23-list-continuation-design.md](../specs/2026-12-23-list-continuation-design.md)

## Global Constraints

- ไม่แก้ `src/worker/`, `src/shared/protocol.ts`, D1 และ IndexedDB ไม่เพิ่ม Library
- รับแค่ `-` และเลข 1–3 หลักตามด้วย `.`
- JS ตอนเปิดแอปไม่เกิน 236 kB gzip (`npm run build`)
- เทสต์เดิมผ่านโดยไม่แก้ assertion ห้าม push, เปิด PR หรือ Deploy จนกว่า Jean สั่ง

## Review Focus

1. **ข้อความขึ้นต้นด้วยบรรทัดว่างและเคอร์เซอร์อยู่ตำแหน่ง 0:** ขึ้นบรรทัดธรรมดา (Task 1)
2. **เลือกข้อความข้ามหลายบรรทัดแล้วขึ้นบรรทัด:** ส่วนที่เลือกหายไปและได้เครื่องหมายครั้งเดียว (Task 1)
3. **`- นม| ไข่` เคอร์เซอร์อยู่หน้าช่องว่าง:** ข้อใหม่ไม่มีช่องว่างซ้อน (Task 1)
4. **แก้ข้อความแล้วเพิ่มแค่ข้อว่างท้ายสุด:** บันทึกได้ข้อความเดิม (Task 2)
5. **เบราว์เซอร์ไม่มี `execCommand`:** ยังเติมได้และแบบร่างบันทึกค่าใหม่ (Task 2)

### Task 1: กฎรายการ

**Files:** Create `src/client/lib/listLines.ts` · Test `test/client/listLines.test.ts`

**Interfaces — Produces:**
- `interface ListBreak { start: number; end: number; insert: string }` แทนที่ช่วง `[start, end)` ด้วย `insert` แล้วเคอร์เซอร์อยู่ท้าย `insert`
- `listBreak(text: string, start: number, end: number): ListBreak | null` คืน null เมื่อเป็นการขึ้นบรรทัดธรรมดา
- `dropEmptyItem(text: string): string` ตัดข้อว่างท้ายข้อความที่ต่อจากข้อก่อนหน้า

- [ ] เขียนเทสต์ทุกแถวในตารางพฤติกรรมของ Spec และ Review Focus 1–3 รันให้เห็นว่าไม่ผ่าน แล้วเขียนโค้ดจนผ่าน

### Task 2: ช่องพิมพ์

**Files:** Modify `src/client/components/Composer.tsx` · Test `test/client/composerList.test.tsx`

**Interfaces — Consumes:** `listBreak`, `dropEmptyItem` จาก Task 1

- [ ] เขียนเทสต์: `insertLineBreak` เติมเครื่องหมาย, เหตุการณ์ซ้อนของ iOS เติมครั้งเดียว, ระหว่าง composition ไม่ทำอะไร, ไม่มี `execCommand` ยังเติมได้, ข้อว่างไม่ถูกส่งใน `onSend`, `onSendFiles`, `onEdit` และข้อความ `-` ตัวเดียวยังส่งได้
- [ ] รันให้เห็นว่าไม่ผ่าน แล้วเขียนโค้ดจนผ่าน

### Task 3: ตรวจทั้งชุด

- [ ] `npm test`, `npm run typecheck`, `npm run build`
- [ ] ลองใน Chrome และ iOS Simulator ด้วยบัญชีจำลอง แล้วบันทึกผลใน Spec
