import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { apiMock, FakeWS, held, list, mint, msg, nav, openRoom, receive, settle, summary, click, byRole, toasts } from './roomHarness';
import type { PreparedFile } from '@/client/files/resize';
import type { PendingText } from '@/client/local/db';
import { otherRoomToast } from '@/client/lib/otherRoomToast';
import type { RoomActions } from '@/client/rooms';
import { DraftStore } from '@/client/local/drafts';
import { SILENT, type ClientMsg, type RoomEvent } from '@/shared/protocol';

/** The room's commands as the shell has them (the button for a silent send: sendOptions.test.tsx). */
const probe = vi.hoisted(() => ({ actions: null as unknown }));
vi.mock('@/client/rooms', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/client/rooms')>();
  return { ...real, useRoomActions: () => (probe.actions = real.useRoomActions()) as RoomActions };
});
vi.mock('@/client/files/upload', async (importOriginal) => {
  let n = 0;
  return { ...(await importOriginal<typeof import('@/client/files/upload')>()), uploadOne: async () => `att-${++n}` };
});

type SendFrame = Extract<ClientMsg, { t: 'send' }>;
const actions = () => probe.actions as RoomActions;
const sends = () =>
  FakeWS.all
    .flatMap((ws) => ws.sent)
    .filter((s) => s !== 'ping')
    .map((s) => JSON.parse(s) as SendFrame)
    .filter((f) => f.t === 'send');
const bubble = (id: string) => document.querySelector<HTMLElement>(`[data-msg-id="${id}"]`)!;
const marked = (el: Element) => el.querySelector('svg.lucide-bell-off') !== null;
const srWords = (el: Element) => [...el.querySelectorAll('.sr-only')].map((s) => s.textContent);
const nack = async (id: string) => {
  await receive({ t: 'nack', id, reason: 'invalid' });
  await settle(100);
};
const retryOn = async (id: string) => {
  const button = byRole('button', /ส่งอีกครั้ง|ลองใหม่/).find((b) => document.getElementById(`msg-${id}`)!.contains(b))!;
  await click(button);
  await settle(100);
};
const pf = (name: string): PreparedFile => ({
  kind: 'file', blob: new Blob([new Uint8Array(4)]), thumb: null, placeholder: null, width: null, height: null, durationMs: null, name, mime: 'application/octet-stream',
});

beforeEach(() => {
  apiMock.sentTexts.mockReset().mockResolvedValue([]);
  list.heightOf = () => 50;
});

it('a silent send says so on the wire and shows the mark at once', async () => {
  const stage = vi.spyOn(DraftStore.prototype, 'stage');
  await openRoom(held([msg(1)]));
  await act(async () => void actions().send('r1', 'ไว้ค่อยอ่าน', undefined, { silent: true }));
  const [frame] = sends();
  expect(frame).toMatchObject({ text: 'ไว้ค่อยอ่าน', silent: true });
  // What a reload would find.
  expect(stage).toHaveBeenCalledWith(expect.objectContaining({ id: frame!.id, silent: true }));
  expect(marked(bubble(frame!.id))).toBe(true);
  expect(srWords(bubble(frame!.id))).toContain('ส่งแบบเงียบ');
  stage.mockRestore();
});

it('an ordinary send has neither', async () => {
  const stage = vi.spyOn(DraftStore.prototype, 'stage');
  await openRoom(held([msg(1)]));
  await act(async () => void actions().send('r1', 'ปกติ'));
  const [frame] = sends();
  expect(frame).not.toHaveProperty('silent');
  expect(stage.mock.calls[0]![0]).not.toHaveProperty('silent');
  expect(marked(bubble(frame!.id))).toBe(false);
  stage.mockRestore();
});

it('the friend sees nothing special', async () => {
  await openRoom(held([msg(1, { senderId: 'me', flags: SILENT }), msg(2, { flags: SILENT })]));
  // My own, from the server, keeps its mark.
  expect(marked(bubble('r1-m1'))).toBe(true);
  expect(marked(bubble('r1-m2'))).toBe(false);
  expect(srWords(bubble('r1-m2'))).not.toContain('ส่งแบบเงียบ');
});

it('an unsent silent message loses its mark', async () => {
  await openRoom(held([msg(1, { senderId: 'me', flags: SILENT })]));
  expect(marked(bubble('r1-m1'))).toBe(true);
  await receive({ t: 'events', roomId: 'r1', events: [{ cursor: 2, kind: 'message.deleted', id: 'r1-m1', deletedAt: Date.now() }] });
  await settle(100);
  const row = document.getElementById('msg-r1-m1')!;
  expect(marked(row)).toBe(false);
  expect(srWords(row)).not.toContain('ส่งแบบเงียบ');
});

it('retry after a nack is silent again', async () => {
  await openRoom(held([msg(1)]));
  await act(async () => void actions().send('r1', 'ลองอีกที', undefined, { silent: true }));
  const id = sends()[0]!.id;
  await nack(id);
  await retryOn(id);
  expect(sends()).toHaveLength(2);
  expect(sends()[1]).toMatchObject({ id, silent: true });
});

it('a text recovered after a reload is silent again', async () => {
  const pending: PendingText = { id: 'p1', roomId: 'r1', text: 'ค้างไว้', createdAt: Date.now(), silent: true };
  await openRoom(held([msg(1)]), { pendingTexts: [pending] });
  // The server does not have it, so it can be sent again.
  expect(apiMock.sentTexts).toHaveBeenCalledWith('r1', ['p1']);
  expect(sends()).toHaveLength(0);
  await retryOn('p1');
  expect(sends()).toEqual([{ t: 'send', roomId: 'r1', id: 'p1', text: 'ค้างไว้', silent: true }]);
});

it('files: every message of one pick is silent, and so is a retry', async () => {
  await openRoom(held([msg(1)]));
  const files = Array.from({ length: 11 }, (_, i) => pf(`f${i}`));
  await act(async () => void actions().sendFiles('r1', files, 'รูปทริป', undefined, { silent: true }));
  await settle(100);
  const first = sends()[0]!;
  expect(first).toMatchObject({ silent: true, text: 'รูปทริป' });
  expect(marked(bubble(first.id))).toBe(true);
  await nack(first.id);
  const second = sends()[1]!;
  expect(second.id).not.toBe(first.id);
  expect(second.silent).toBe(true);
  await receive({ t: 'ack', id: second.id, seq: 3, createdAt: Date.now() });
  await retryOn(first.id);
  expect(sends()).toHaveLength(3);
  expect(sends()[2]).toMatchObject({ id: first.id, silent: true });
});

it('no banner for a silent message from another room', async () => {
  const created = (seq: number, flags: number): RoomEvent => ({ cursor: seq, kind: 'message.created', message: msg(seq, { flags }, 'r2') });
  const banner = (flags: number) =>
    otherRoomToast({ events: [created(2, flags)], roomId: 'r2', meId: 'me', openRoomId: 'r1', chatsRootShowing: false, room: { notify: 'all' }, visible: true });
  expect(banner(SILENT)).toBeNull();
  expect(banner(0)).not.toBeNull();

  const r2 = summary('r2', 1, { peer: { ...mint, userId: 'u3', profileName: 'Bo', roomId: 'r2' } });
  await openRoom(held([msg(1)]), { summaries: [summary('r1', 1), r2], states: { r2: held([msg(1, {}, 'r2')]) } });
  await receive({ t: 'events', roomId: 'r2', events: [created(2, SILENT)] });
  await settle(100);
  expect(toasts()).toEqual([]);
  // It counts as unread like any other.
  await act(async () => nav.back());
  await settle(700);
  expect(byRole('button', /Bo.*ยังไม่อ่าน 1 ข้อความ/)).toHaveLength(1);
});
