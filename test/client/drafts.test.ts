import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { act, createElement as h, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Message, RoomSummary } from '@/shared/protocol';
import type { Peer } from '@/shared/types';
import { Composer } from '@/client/components/Composer';
import * as account from '@/client/local/account';
import type { LocalAccount } from '@/client/local/account';
import { LocalContext } from '@/client/local/context';
import { loadDrafts } from '@/client/local/drafts';
import { Chats } from '@/client/screens/Chats';

const NOW = new Date(2026, 11, 12, 13, 26).getTime();
const view = vi.hoisted(() => ({ rooms: [] as RoomSummary[] }));
vi.mock('@/client/rooms', () => ({
  useRoomsList: () => ({ rooms: view.rooms, roomsError: false, isOnline: () => false }),
  useRoomsData: () => ({ states: {} }),
  useRoomActions: () => ({ refreshRooms: async () => {} }),
}));
vi.mock('@/client/session', () => ({
  useSession: () => ({ me: { id: 'me', username: 'jean-aaaaaa', profileName: 'Jean' }, status: 'open', connectionFailed: false, reconnect: () => {} }),
}));
vi.mock('@/client/nav/NavProvider', () => ({ useNav: () => ({ tab: 'chats', depth: 0, push: () => {} }) }));
vi.mock('@/client/push/push', () => ({ pushSupport: () => 'unsupported', isPushOn: async () => false, enablePush: async () => 'failed' }));

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

const peer = (name: string): Peer => ({ userId: `u-${name}`, username: `${name.toLowerCase()}-aaaaaa`, profileName: name, avatarId: null, online: false, roomId: null });
const message = (over: Partial<Message>): Message => ({
  id: 'last', roomId: 'r1', seq: 9, senderId: 'me', type: 'text', text: 'ข้อความล่าสุด', entities: [], attachmentIds: [], attachments: [],
  replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: NOW, editedAt: null, deletedAt: null,
  ...over,
});
const summary = (id: string, name: string, over: Partial<RoomSummary> = {}): RoomSummary => ({
  id, kind: 'direct', peer: peer(name), lastCursor: 9, lastMessage: message({ roomId: id }), unread: 0, canSend: true, notify: 'all', blockedByMe: false, members: [],
  ...over,
});

/** Every account a test opens is closed after it (its pagehide listener goes with it). */
const live = new Set<LocalAccount>();
const openLocalAccount = async (userId: string) => {
  const local = await account.openLocalAccount(userId);
  live.add(local);
  return local;
};

const onSend = vi.fn((_text: string) => true);
const onEdit = vi.fn((_id: string, _text: string) => true);
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: NOW });
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  view.rooms = [summary('r1', 'Mint Chanida', { unread: 2 }), summary('r2', 'Pim Narin', { lastMessage: message({ id: 'p', roomId: 'r2', createdAt: NOW - 60_000 }) })];
  onSend.mockClear();
  onEdit.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  for (const local of live) local.close();
  live.clear();
  host.remove();
  vi.useRealTimers();
});

/** IndexedDB requests run on real ticks (Node's setImmediate, not faked): let them finish without moving the fake clock. */
const nextTick = (globalThis as unknown as { setImmediate(fn: () => void): void }).setImmediate;
const idle = async () => {
  for (let i = 0; i < 30; i++) await new Promise<void>((r) => nextTick(r));
};
const stored = async (local: LocalAccount) => {
  await idle();
  return loadDrafts(local.db!);
};

/** The room's composer beside the chats list, as on a phone going back and forth. */
async function show(local: LocalAccount, roomId: string, editing: { id: string; text: string } | null = null) {
  const composer = h(Composer, {
    key: 'composer',
    roomId,
    disabledReason: null,
    waiting: false,
    replyTo: null,
    editing,
    onSend,
    onSendFiles: () => ({ refused: [] }),
    onSchedule: () => {},
    onEmptied: () => {},
    onSettled: () => {},
    onEdit,
    onCancel: () => {},
    onTyping: () => {},
  });
  await act(async () => root.render(h(LocalContext.Provider, { value: local, children: h(Fragment, null, composer, h(Chats, { key: 'chats' })) })));
  return host.querySelector('textarea') as HTMLTextAreaElement;
}
const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
async function type(text: string) {
  const area = host.querySelector('textarea') as HTMLTextAreaElement;
  await act(async () => {
    setValue.call(area, text);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function submit() {
  await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
}
const row = (name: string) => Array.from(host.querySelectorAll<HTMLButtonElement>('li button')).find((b) => b.textContent?.includes(name))!;
const previewOf = (name: string) => row(name).querySelector('.line-clamp-2')!;

it('draft survives a reload, shows on the room row, and is removed on send or when emptied', async () => {
  let local = await openLocalAccount('A');
  await show(local, 'r1');
  await type('ได้เลย เดี๋ยวเอาไฟล์ deck\n  ไปด้วย ');
  // Kept in the field at once; stored (and on the row) after the debounce.
  expect(previewOf('Mint').textContent).toBe('คุณ: ข้อความล่าสุด');
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(await stored(local)).toEqual({ r1: 'ได้เลย เดี๋ยวเอาไฟล์ deck\n  ไปด้วย ' });

  // The page goes and comes back.
  await act(async () => root.render(null));
  local.close();
  local = await openLocalAccount('A');
  const area = await show(local, 'r1');
  expect(area.value).toBe('ได้เลย เดี๋ยวเอาไฟล์ deck\n  ไปด้วย ');
  expect(previewOf('Mint').textContent).toBe('แบบร่าง: ได้เลย เดี๋ยวเอาไฟล์ deck ไปด้วย');
  expect(previewOf('Pim').textContent).toBe('คุณ: ข้อความล่าสุด');

  // Sent: gone at once, from the field, the row and the device.
  await submit();
  expect(onSend).toHaveBeenCalledWith('ได้เลย เดี๋ยวเอาไฟล์ deck\n  ไปด้วย ');
  expect(area.value).toBe('');
  expect(previewOf('Mint').textContent).toBe('คุณ: ข้อความล่าสุด');
  expect(await stored(local)).toEqual({});

  // Typed again, then deleted until empty (spaces only count as empty).
  await type('อีกเรื่อง');
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(await stored(local)).toEqual({ r1: 'อีกเรื่อง' });
  await type(' \n ');
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(await stored(local)).toEqual({});
  expect(previewOf('Mint').textContent).toBe('คุณ: ข้อความล่าสุด');
});

it('the row (Figma P12): bold "แบบร่าง:" in ink, then the draft on one line, in place of the last message; time and unread stay', async () => {
  const local = await openLocalAccount('A');
  await show(local, 'r1');
  await type('ได้เลย\nเดี๋ยวเอาไฟล์ไปด้วย');
  // Leaving the room (the composer goes) shows it on the list at once.
  await act(async () => root.render(h(LocalContext.Provider, { value: local, children: h(Chats) })));
  const preview = previewOf('Mint');
  const label = preview.querySelector('span')!;
  expect(label.textContent).toBe('แบบร่าง:');
  expect(label.className).toContain('font-bold');
  expect(label.className).toContain('text-ink');
  expect(preview.className).toContain('text-sub');
  expect(preview.className).toContain('line-clamp-2');
  expect(preview.textContent).toBe('แบบร่าง: ได้เลย เดี๋ยวเอาไฟล์ไปด้วย');
  const mint = row('Mint');
  expect(mint.textContent).toContain('13:26');
  expect(mint.textContent).toContain('2');
  expect(mint.getAttribute('aria-label')).toBe('Mint Chanida, ยังไม่อ่าน 2 ข้อความ, แบบร่าง: ได้เลย เดี๋ยวเอาไฟล์ไปด้วย, 13:26');
  expect(mint.getAttribute('aria-label')).not.toContain('ข้อความล่าสุด');
});

it('while editing, the field is never saved: the draft stays what was typed before the edit', async () => {
  const local = await openLocalAccount('A');
  await show(local, 'r1');
  await type('ร่างก่อนแก้');
  const area = await show(local, 'r1', { id: 'm1', text: 'ข้อความเดิม' });
  expect(area.value).toBe('ข้อความเดิม');
  await type('ข้อความที่แก้แล้ว');
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(await stored(local)).toEqual({ r1: 'ร่างก่อนแก้' });
  expect(previewOf('Mint').textContent).toBe('แบบร่าง: ร่างก่อนแก้');
  // Saved: the edit goes out and the draft is back, still stored.
  await submit();
  expect(onEdit).toHaveBeenCalledWith('m1', 'ข้อความที่แก้แล้ว');
  expect((await show(local, 'r1')).value).toBe('ร่างก่อนแก้');
  expect(await stored(local)).toEqual({ r1: 'ร่างก่อนแก้' });
});

it("switching rooms shows that room's draft, and each room's row shows its own", async () => {
  const local = await openLocalAccount('A');
  await show(local, 'r1');
  await type('ร่างห้องหนึ่ง');
  let area = await show(local, 'r2');
  expect(area.value).toBe('');
  await type('ร่างห้องสอง');
  area = await show(local, 'r1');
  expect(area.value).toBe('ร่างห้องหนึ่ง');
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(previewOf('Mint').textContent).toBe('แบบร่าง: ร่างห้องหนึ่ง');
  expect(previewOf('Pim').textContent).toBe('แบบร่าง: ร่างห้องสอง');
  expect(await stored(local)).toEqual({ r1: 'ร่างห้องหนึ่ง', r2: 'ร่างห้องสอง' });
});
