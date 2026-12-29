import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attachment } from '@/shared/files';
import { LOCAL_MESSAGES_PER_ROOM, THUMB_MAX_BYTES } from '@/shared/limits';
import type { Message, RoomSummary, ServerMsg } from '@/shared/protocol';
import type { Me, Peer } from '@/shared/types';
import { ApiError } from '@/client/api';
import { AttachmentBody } from '@/client/components/AttachmentBubble';
import type { ViewAttachment } from '@/client/lib/media';
import * as account from '@/client/local/account';
import { accountWithoutCache, signOutLocal, type LocalAccount } from '@/client/local/account';
import { LocalContext } from '@/client/local/context';
import * as accountDb from '@/client/local/db';
import { wipeAccount, wipeOtherAccounts } from '@/client/local/db';
import { DraftStore, loadDrafts } from '@/client/local/drafts';
import * as persist from '@/client/local/persist';
import { createSnapshotSaver, loadMe, loadRoomList, loadRoomSnapshots, saveMe, saveRoomList, saveRoomSnapshot } from '@/client/local/persist';
import { getThumb, putThumb } from '@/client/local/thumbs';
import { RoomsProvider, useRoomActions, useRoomsData, useRoomsList, type RoomActions, type RoomsData, type RoomsList } from '@/client/rooms';
import { SessionProvider, useSession, type Session } from '@/client/session';
import { openRange, takeQuotes } from '@/client/oldRange';
import { addPending, emptyRoom, loadInitial, markAcked, markFailed, type RoomState } from '@/client/store';
import { Avatar } from '@/client/ui/Avatar';

const push = vi.hoisted(() => ({
  disablePush: vi.fn(async () => {}),
  resyncPush: vi.fn(async () => {}),
  setBadge: vi.fn<(n: number) => void>(),
  closeRoomNotifications: vi.fn(async () => {}),
}));
vi.mock('@/client/push/push', () => push);
const apiMock = vi.hoisted(() => ({
  me: vi.fn<() => Promise<{ user: Me }>>(),
  rooms: vi.fn<() => Promise<(RoomSummary | { id: string; unavailable: true })[]>>(),
  sentTexts: vi.fn<(roomId: string, ids: string[]) => Promise<Message[]>>(),
  history: vi.fn<(roomId: string, q: unknown) => Promise<Message[]>>(),
  logout: vi.fn<() => Promise<unknown>>(),
}));
vi.mock('@/client/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/client/api')>()), api: apiMock }));

/** A WebSocket the test drives: open it, feed it frames, close it with a code. */
class FakeWS {
  static all: FakeWS[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  constructor(public url: string) {
    FakeWS.all.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(m: ServerMsg) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  drop(code: number) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  frames(): { t: string; [k: string]: unknown }[] {
    return this.sent.filter((s) => s !== 'ping').map((s) => JSON.parse(s) as { t: string });
  }
  static get last(): FakeWS {
    return FakeWS.all[FakeWS.all.length - 1]!;
  }
}

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

const me = (id: string, over: Partial<Me> = {}): Me => ({ id, username: `${id.toLowerCase()}-aaaaaa`, profileName: id, isAdmin: false, hasPassword: false, avatarId: null, ...over });
const msg = (seq: number, over: Partial<Message> = {}): Message => ({
  id: `m${seq}`, roomId: 'r1', seq, senderId: 'u2', type: 'text', text: `ข้อความ ${seq}`, entities: [], attachmentIds: [], attachments: [],
  replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: seq, editedAt: null, deletedAt: null,
  ...over,
});
const summary = (id: string, over: Partial<RoomSummary> = {}): RoomSummary => ({
  id, kind: 'direct', peer: null, lastCursor: 0, lastMessage: null, unread: 0, canSend: true, notify: 'all', blockedByMe: false, members: [],
  ...over,
});
const file = (id: string): Attachment => ({
  id, kind: 'image', mime: 'image/jpeg', size: 1000, name: null, width: 100, height: 100, durationMs: null, placeholder: null, hasThumb: true,
});
const roomWith = (messages: Message[], cursor: number): RoomState => loadInitial(emptyRoom(), { cursor, messages });
const jpeg = (bytes = 3) => new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' });
const dbNames = async () => (await indexedDB.databases()).map((d) => d.name).sort();
const storedDrafts = (local: LocalAccount) => loadDrafts(local.db!);

/** Every account and handle a test opens is closed after it (their pagehide listeners go with them). */
const live = new Set<{ close(): void }>();
const track = <T extends { close(): void }>(x: T): T => {
  live.add(x);
  return x;
};
const openLocalAccount = async (userId: string) => track(await account.openLocalAccount(userId));
const enterAccount = async (user: Me) => track(await account.enterAccount(user));
const openAccountDb = async (userId: string) => track(await accountDb.openAccountDb(userId));
const bootAccount = async (fetchMe: () => Promise<Me>) => {
  const boot = await account.bootAccount(fetchMe);
  if (boot.state === 'in') track(boot.local);
  return boot;
};
/** Real ticks (Node's setImmediate is not faked): IndexedDB work and Node's unhandled-rejection check get to run. */
const nextTick = (globalThis as unknown as { setImmediate(fn: () => void): void }).setImmediate;
const ticks = async (n = 20) => {
  for (let i = 0; i < n; i++) await new Promise<void>((r) => nextTick(r));
};

let host: HTMLDivElement;
let root: Root;
let rooms: RoomActions & RoomsList & RoomsData;
let session: Session;
const onSignedOut = vi.fn();
function Probe() {
  rooms = { ...useRoomActions(), ...useRoomsList(), ...useRoomsData() };
  session = useSession();
  return null;
}
/** The signed-in tree as App renders it: the account's cache, the session (with the real socket) and the rooms. */
async function mount(local: LocalAccount, user: Me, opts: { offline?: boolean; extra?: ReactNode } = {}): Promise<FakeWS> {
  const before = FakeWS.all.length;
  await act(async () =>
    root.render(
      h(LocalContext.Provider, {
        value: local,
        children: h(SessionProvider, {
          me: user,
          offline: opts.offline ?? false,
          pendingAdd: null,
          clearPendingAdd: () => {},
          onSignedOut,
          children: h(RoomsProvider, { children: [h(Probe, { key: 'p' }), opts.extra ?? null] }),
        }),
      }),
    ),
  );
  expect(FakeWS.all.length).toBe(before + 1);
  return FakeWS.last;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  FakeWS.all = [];
  vi.stubGlobal('WebSocket', FakeWS);
  onSignedOut.mockReset();
  apiMock.me.mockReset();
  apiMock.sentTexts.mockReset().mockResolvedValue([]);
  apiMock.rooms.mockReset().mockResolvedValue([summary('r1')]);
  apiMock.history.mockReset().mockResolvedValue([]);
  apiMock.logout.mockReset().mockResolvedValue({});
  push.setBadge.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  for (const x of live) x.close();
  live.clear();
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('snapshots', () => {
  it('snapshot keeps the newest 200 messages and the cursor they were applied up to', async () => {
    const db = await openAccountDb('A');
    const many = Array.from({ length: 250 }, (_, i) => msg(i + 1));
    let s = roomWith(many, 260);
    s = { ...s, seen: 270, stale: true, pendingOps: { old: { deletedAt: 5 } }, members: { u2: { lastReadSeq: 240, lastDeliveredSeq: 250 } } };
    // Mine, not confirmed (sending, failed) or confirmed by its ack but still holding its local files: none is kept.
    s = addPending(s, { id: 'p1', roomId: 'r1', senderId: 'A', text: 'กำลังส่ง' });
    s = markFailed(addPending(s, { id: 'p2', roomId: 'r1', senderId: 'A', text: 'ส่งไม่สำเร็จ' }), 'p2');
    const local = { localId: 'l1', kind: 'image' as const, mime: 'image/jpeg', size: 1, name: null, width: 1, height: 1, durationMs: null, placeholder: null, previewUrl: 'blob:x' };
    s = markAcked(addPending(s, { id: 'p3', roomId: 'r1', senderId: 'A', text: '', attachments: [local] }), 'p3', { seq: 251, createdAt: 251 });

    await saveRoomSnapshot(db, 'r1', s);
    const back = (await loadRoomSnapshots(db)).r1!;
    expect(back.order).toHaveLength(LOCAL_MESSAGES_PER_ROOM);
    expect(back.order[0]).toBe('m51');
    expect(back.order[back.order.length - 1]).toBe('m250');
    expect(back.messages.get('m250')).toEqual({ ...many[249], status: 'sent' });
    expect([...back.messages.values()].every((m) => m.status === 'sent' && m.localAttachments === undefined)).toBe(true);
    expect(back.cursor).toBe(260);
    // Hydrated: seen is the cursor, nothing is waiting, and the room is not stale.
    expect(back.seen).toBe(260);
    expect(back.stale).toBe(false);
    expect(back.pendingOps).toEqual({});
    expect(back.members).toEqual({ u2: { lastReadSeq: 240, lastDeliveredSeq: 250 } });

    // A later save replaces the room's earlier rows.
    await saveRoomSnapshot(db, 'r1', roomWith([msg(1), msg(2)], 3));
    const again = (await loadRoomSnapshots(db)).r1!;
    expect(again.order).toEqual(['m1', 'm2']);
    expect(again.cursor).toBe(3);
    db.close();
  });

  it('a snapshot keeps pins and their copies, without who changed them last', async () => {
    const db = await openAccountDb('A');
    const old = msg(2, { text: 'ข้อความเก่า' });
    const pins = { version: 9, items: [{ messageId: old.id, seq: 2, by: 'u2', at: 5 }], copies: { [old.id]: { ...old, status: 'sent' as const } } };
    await saveRoomSnapshot(db, 'r1', { ...roomWith([msg(300)], 300), pins: { ...pins, change: { cursor: 9, actor: 'u2', kind: 'pin' } } });
    expect((await loadRoomSnapshots(db)).r1!.pins).toEqual(pins);
    // A room saved before pins existed, or whose pins are not known: they are asked for.
    await saveRoomSnapshot(db, 'r1', roomWith([msg(300)], 300));
    expect((await loadRoomSnapshots(db)).r1!.pins).toBeUndefined();
    db.close();
  });

  it("a snapshot leaves out the older stretch that is open and the quotes' originals", async () => {
    const db = await openAccountDb('A');
    const latest = roomWith([msg(300)], 300);
    await saveRoomSnapshot(db, 'r1', takeQuotes(openRange(latest, 'm2', [msg(1), msg(2)], false), ['m9'], [msg(9)]));
    expect((await loadRoomSnapshots(db)).r1).toEqual(latest);
    db.close();
  });

  it('saves a changed loaded room 500 ms after its last change, at once when the page hides, and never a room that is not loaded', async () => {
    const db = await openAccountDb('A');
    const states: Record<string, RoomState> = { r1: roomWith([msg(1)], 1), r2: roomWith([msg(1, { roomId: 'r2' })], 1) };
    const loaded = new Set(['r1']);
    const saver = createSnapshotSaver(db, (id) => (loaded.has(id) ? states[id] : undefined));
    saver.mark('r1');
    saver.mark('r2');
    await vi.advanceTimersByTimeAsync(400);
    saver.mark('r1');
    await vi.advanceTimersByTimeAsync(400);
    expect(await loadRoomSnapshots(db)).toEqual({});
    await vi.advanceTimersByTimeAsync(100);
    await vi.waitFor(async () => expect(Object.keys(await loadRoomSnapshots(db))).toEqual(['r1']));

    states.r1 = roomWith([msg(1), msg(2)], 2);
    saver.mark('r1');
    window.dispatchEvent(new Event('pagehide'));
    await vi.waitFor(async () => expect((await loadRoomSnapshots(db)).r1!.cursor).toBe(2));

    states.r1 = roomWith([msg(1), msg(2), msg(3)], 3);
    saver.mark('r1');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
    } finally {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    }
    await vi.waitFor(async () => expect((await loadRoomSnapshots(db)).r1!.cursor).toBe(3));
    saver.dispose();
    db.close();
  });

  it('hydrate then hello with the snapshot cursor; events since apply on top without duplicates', async () => {
    const seed = await enterAccount(me('A'));
    await saveRoomSnapshot(seed.db!, 'r1', { ...roomWith([msg(1), msg(2), msg(3)], 5), members: { u2: { lastReadSeq: 3, lastDeliveredSeq: 3 } } });
    await saveRoomSnapshot(seed.db!, 'r2', roomWith([msg(41, { roomId: 'r2' }), msg(42, { roomId: 'r2' })], 50));
    seed.close();

    const local = await openLocalAccount('A');
    apiMock.rooms.mockResolvedValue([summary('r1', { lastCursor: 7 }), summary('r2', { lastCursor: 50 })]);
    const ws = await mount(local, me('A'));
    // Hydrated before the socket's first hello: both rooms are loaded (and catching up) and their cursors go in it.
    expect(rooms.states.r1!.order).toEqual(['m1', 'm2', 'm3']);
    expect(rooms.meta.r1).toEqual({ status: 'ready', hasMore: false, catchingUp: true });
    expect(rooms.meta.r2).toEqual({ status: 'ready', hasMore: true, catchingUp: true });
    await act(async () => ws.open());
    expect(ws.frames()[0]).toEqual({ t: 'hello', cursors: { r1: 5, r2: 50 } });

    // Opening a hydrated room does not fetch its history again.
    await act(async () => rooms.openRoom('r1'));
    expect(apiMock.history).not.toHaveBeenCalled();

    // The replay overlaps what the snapshot holds: nothing is shown twice.
    await act(async () =>
      ws.receive({
        t: 'events',
        roomId: 'r1',
        events: [
          { cursor: 5, kind: 'message.created', message: msg(3) },
          { cursor: 6, kind: 'message.created', message: msg(4) },
          { cursor: 7, kind: 'message.created', message: msg(5) },
          { cursor: 7, kind: 'message.created', message: msg(5) },
        ],
      }),
    );
    expect(rooms.states.r1!.order).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
    expect(rooms.states.r1!.cursor).toBe(7);
    // Its reply ends r1's catch-up; r2, which got none, starts from its cache 3 s after the socket opened.
    expect(rooms.meta.r1!.catchingUp).toBe(false);
    expect(rooms.meta.r2!.catchingUp).toBe(true);

    // ...and the change is saved after the debounce.
    await vi.advanceTimersByTimeAsync(500);
    await vi.waitFor(async () => expect((await loadRoomSnapshots(local.db!)).r1!.cursor).toBe(7));
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_500)));
    expect(rooms.meta.r2!.catchingUp).toBe(false);

    // A reset reloads the room as before.
    apiMock.history.mockResolvedValue([msg(1), msg(2)]);
    await act(async () => ws.receive({ t: 'reset', roomId: 'r1' }));
    await vi.waitFor(() => expect(rooms.states.r1!.order).toEqual(['m1', 'm2']));
    expect(apiMock.history).toHaveBeenCalledTimes(1);
  });
});

describe('before the socket first opens', () => {
  it('a read or delivered mark made before the first open goes out on that open', async () => {
    const seed = await enterAccount(me('A'));
    await saveRoomSnapshot(seed.db!, 'r1', { ...roomWith([msg(1), msg(2), msg(3)], 3), members: { A: { lastReadSeq: 1, lastDeliveredSeq: 3 } } });
    seed.close();
    const local = await openLocalAccount('A');
    apiMock.rooms.mockResolvedValue([summary('r1', { lastCursor: 3 }), summary('r2', { lastCursor: 2 })]);
    apiMock.history.mockResolvedValue([msg(1, { roomId: 'r2' }), msg(2, { roomId: 'r2' })]);
    const ws = await mount(local, me('A'));
    // A cached room read while the socket is still connecting, and a room loaded over HTTP meanwhile.
    act(() => {
      rooms.setViewing('r1');
      rooms.markRead('r1', 3);
    });
    await act(async () => rooms.openRoom('r2'));
    expect(ws.frames()).toEqual([]);
    await act(async () => ws.open());
    expect(ws.frames()).toContainEqual({ t: 'read', roomId: 'r1', seq: 3 });
    expect(ws.frames()).toContainEqual({ t: 'delivered', roomId: 'r2', seq: 2 });
  });
});

describe('network back', () => {
  it('a profile photo that failed before the socket opened tries again on the open', async () => {
    const ws = await mount(accountWithoutCache('A'), me('A'), { extra: h(Avatar, { key: 'a', name: 'Mint', size: 48, avatarId: 'p1' }) });
    await act(async () => void host.querySelector('img')!.dispatchEvent(new Event('error')));
    expect(host.querySelector('img')).toBeNull();
    await act(async () => ws.open());
    expect(host.querySelector('img')?.getAttribute('src')).toBe('/api/files/p1');
  });
});

describe('rooms list', () => {
  it('the last good rooms list shows when /api/rooms fails; a fresh one replaces it and drops the rooms that left it', async () => {
    const seed = await enterAccount(me('A'));
    await saveRoomList(seed.db!, [summary('r1'), summary('r2')]);
    await saveRoomSnapshot(seed.db!, 'r2', roomWith([msg(1, { roomId: 'r2', attachments: [file('f2')] })], 1));
    await putThumb(seed.db!, 'f2', 'r2', jpeg());
    seed.drafts.set('r2', 'ร่างในห้องที่หายไป');
    seed.drafts.flush();
    await vi.waitFor(async () => expect(await storedDrafts(seed)).toEqual({ r2: 'ร่างในห้องที่หายไป' }));
    seed.close();

    const local = await openLocalAccount('A');
    apiMock.rooms.mockRejectedValue(new TypeError('Failed to fetch'));
    const ws = await mount(local, me('A'), { offline: true });
    // Offline: the cached list, not "โหลดรายการแชทไม่สำเร็จ".
    expect(rooms.rooms!.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(rooms.roomsError).toBe(true);

    // The socket opens: the list is asked again and the fresh one wins.
    apiMock.rooms.mockResolvedValue([summary('r1')]);
    apiMock.me.mockResolvedValue({ user: me('A') });
    await act(async () => ws.open());
    await vi.waitFor(() => expect(rooms.rooms!.map((r) => r.id)).toEqual(['r1']));
    await vi.waitFor(async () => expect((await loadRoomList(local.db!))!.map((r) => r.id)).toEqual(['r1']));
    expect(Object.keys(await loadRoomSnapshots(local.db!))).toEqual([]);
    expect(await storedDrafts(local)).toEqual({});
    expect(local.drafts.get('r2')).toBe('');
    expect(await getThumb(local.db!, 'f2')).toBeNull();
  });
});

describe('thumbs', () => {
  it('thumbs are kept only for the messages a snapshot keeps, capped in size, and go with the account', async () => {
    const db = await openAccountDb('A');
    await putThumb(db, 'f1', 'r1', jpeg());
    await putThumb(db, 'f2', 'r1', jpeg());
    await putThumb(db, 'f3', 'r2', jpeg());
    await putThumb(db, 'big', 'r1', jpeg(THUMB_MAX_BYTES + 1));
    expect(await getThumb(db, 'big')).toBeNull();

    await saveRoomSnapshot(db, 'r1', roomWith([msg(1, { type: 'attachment', attachments: [file('f1')] })], 1));
    expect(await getThumb(db, 'f1')).not.toBeNull();
    expect(await getThumb(db, 'f2')).toBeNull();
    // Another room's thumbs are not this snapshot's business.
    expect(await getThumb(db, 'f3')).not.toBeNull();
    const back = await getThumb(db, 'f1');
    expect(back!.type).toBe('image/jpeg');
    expect(back!.size).toBe(3);

    await wipeAccount('A');
    expect(db.closed).toBe(true);
    expect(await dbNames()).toEqual([]);
  });

  const view = (id: string): ViewAttachment => ({
    key: id, kind: 'image', mime: 'image/jpeg', size: 1000, name: null, width: 100, height: 100, durationMs: null, placeholder: null,
    thumbUrl: `/api/files/${id}/thumb`, fullUrl: `/api/files/${id}`, id,
  });
  const showBubble = async (local: LocalAccount, files: ViewAttachment[]) =>
    act(async () =>
      root.render(
        h(LocalContext.Provider, {
          value: local,
          children: h(AttachmentBody, { roomId: 'r1', messageId: 'm1', mine: false, files, tabStop: true, overlayTime: null, upload: undefined, onOpenMedia: () => {}, onCancel: () => {} }),
        }),
      ),
    );
  const pictures = () => Array.from(host.querySelectorAll<HTMLImageElement>('img:not([aria-hidden])'));

  it('the bubble shows a stored thumb from IndexedDB, else the network one, which it stores once loaded', async () => {
    const local = await openLocalAccount('A');
    await putThumb(local.db!, 'a1', 'r1', jpeg());
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(new Uint8Array([9, 9]), { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': '2' } }));
    vi.stubGlobal('fetch', fetchMock);
    await showBubble(local, [view('a1'), view('a2')]);
    await vi.waitFor(() => expect(pictures()).toHaveLength(2));
    const [stored, network] = pictures();
    expect(stored!.getAttribute('src')).toMatch(/^blob:/);
    expect(network!.getAttribute('src')).toBe('/api/files/a2/thumb');
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => network!.dispatchEvent(new Event('load')));
    await vi.waitFor(async () => expect(await getThumb(local.db!, 'a2')).not.toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/files/a2/thumb');
  });

  it('offline with no stored thumb: the placeholder and "load failed", never "ไฟล์นี้ถูกลบแล้ว"', async () => {
    const local = await openLocalAccount('A');
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    await showBubble(local, [view('a3')]);
    await vi.waitFor(() => expect(pictures()).toHaveLength(1));
    await act(async () => pictures()[0]!.dispatchEvent(new Event('error')));
    await vi.waitFor(() => expect(host.textContent).toContain('โหลดไม่ได้'));
    expect(host.textContent).not.toContain('ไฟล์นี้ถูกลบแล้ว');
  });
});

describe('wiping', () => {
  it('wipeAccount removes messages, drafts and thumbs; signing in as B after A never reads A', async () => {
    const a = await enterAccount(me('A'));
    await saveRoomSnapshot(a.db!, 'r1', roomWith([msg(1, { attachments: [file('f1')] })], 1));
    await saveRoomList(a.db!, [summary('r1')]);
    await putThumb(a.db!, 'f1', 'r1', jpeg());
    a.drafts.set('r1', 'ความลับของ A');
    a.drafts.flush();
    await vi.waitFor(async () => expect(await storedDrafts(a)).toEqual({ r1: 'ความลับของ A' }));
    localStorage.setItem('nc.A.something', '1');
    localStorage.setItem('nc.installSkipped', '1');
    expect(localStorage.getItem('nc.current')).toBe('A');

    await signOutLocal(a);
    expect(await dbNames()).toEqual([]);
    expect(localStorage.getItem('nc.A.something')).toBeNull();
    expect(localStorage.getItem('nc.current')).toBeNull();
    expect(JSON.parse(localStorage.getItem('nc.accounts') ?? '[]')).toEqual([]);
    // A device-level key is not the account's.
    expect(localStorage.getItem('nc.installSkipped')).toBe('1');

    const b = await enterAccount(me('B'));
    expect(b.hydrated.states).toEqual({});
    expect(b.hydrated.rooms).toBeNull();
    expect(b.drafts.get('r1')).toBe('');
    expect(await getThumb(b.db!, 'f1')).toBeNull();
    expect((await loadMe(b.db!))!.id).toBe('B');
    expect(await dbNames()).toEqual(['nullchat:B']);
  });

  it("an account left behind (its sign-out never ran) is wiped when another signs in, before that one's data is read", async () => {
    const a = await enterAccount(me('A'));
    await saveRoomSnapshot(a.db!, 'r1', roomWith([msg(1)], 1));
    a.close();
    const b = await enterAccount(me('B'));
    expect(b.hydrated.states).toEqual({});
    await vi.waitFor(async () => expect(await dbNames()).toEqual(['nullchat:B']));
    expect(JSON.parse(localStorage.getItem('nc.accounts')!)).toEqual(['B']);
  });

  it('wipeOtherAccounts reads nc.accounts where indexedDB.databases is missing', async () => {
    for (const id of ['A', 'B', 'C']) (await openAccountDb(id)).close();
    Object.defineProperty(indexedDB, 'databases', { value: undefined, configurable: true });
    try {
      await wipeOtherAccounts('B');
    } finally {
      delete (indexedDB as { databases?: unknown }).databases;
    }
    expect(await dbNames()).toEqual(['nullchat:B']);
    expect(JSON.parse(localStorage.getItem('nc.accounts')!)).toEqual(['B']);
  });

  it('sign-out closes the handle and cancels pending writes first; nothing written afterwards reopens the wiped DB', async () => {
    const local = await enterAccount(me('A'));
    const db = local.db!;
    const saver = createSnapshotSaver(db, () => roomWith([msg(1)], 1));
    saver.mark('r1');
    local.drafts.set('r1', 'ยังพิมพ์อยู่');

    const wiped = signOutLocal(local);
    expect(db.closed).toBe(true);
    // Late writers: the debounces' time passing, a flush on unmount, a pagehide flush, a thumb store resolving, a direct save.
    await vi.advanceTimersByTimeAsync(1000);
    local.drafts.flush();
    saver.flush();
    window.dispatchEvent(new Event('pagehide'));
    await putThumb(db, 'f1', 'r1', jpeg());
    await saveRoomSnapshot(db, 'r1', roomWith([msg(1)], 1));
    await saveRoomList(db, [summary('r1')]);
    await wiped;
    await vi.advanceTimersByTimeAsync(1000);
    expect(await dbNames()).toEqual([]);
    saver.dispose();
  });

  it('an aborted transaction (quota, I/O) leaves no unhandled rejection; the failure is told once, by name only', async () => {
    const db = await openAccountDb('A');
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    const proc = (globalThis as unknown as { process: { on(e: string, f: (r: unknown) => void): void; off(e: string, f: (r: unknown) => void): void } }).process;
    proc.on('unhandledRejection', onUnhandled);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Every transaction aborts before its requests run, as a full disk or an I/O error would.
    const proto = IDBDatabase.prototype as unknown as { transaction(this: IDBDatabase, ...a: unknown[]): IDBTransaction };
    const real = proto.transaction;
    proto.transaction = function (this: IDBDatabase, ...a: unknown[]) {
      const tx = real.apply(this, a);
      queueMicrotask(() => tx.abort());
      return tx;
    };
    try {
      await saveRoomSnapshot(db, 'r1', roomWith([msg(1, { attachments: [file('f1')] })], 1));
      await saveRoomList(db, [summary('r1')]);
      expect(await loadRoomSnapshots(db)).toEqual({});
      expect(await loadRoomList(db)).toBeNull();
      await saveMe(db, me('A'));
      expect(await loadMe(db)).toBeNull();
      expect(await loadDrafts(db)).toEqual({});
      await putThumb(db, 'f1', 'r1', jpeg());
      expect(await getThumb(db, 'f1')).toBeNull();
      const drafts = new DraftStore(db);
      drafts.set('r1', 'ร่าง');
      drafts.flush();
      drafts.clear('r1');
      drafts.close();
      await ticks();
    } finally {
      proto.transaction = real;
      proc.off('unhandledRejection', onUnhandled);
    }
    expect(unhandled).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]).toEqual(['[local cache] IndexedDB failed:', 'snapshot.save', 'AbortError']);
    warn.mockRestore();
    // The handle still works once the disk does.
    await saveRoomSnapshot(db, 'r1', roomWith([msg(1)], 1));
    expect(Object.keys(await loadRoomSnapshots(db))).toEqual(['r1']);
  });

  it("another tab wiping this account closes this tab's handle, which stops writing", async () => {
    const db = await openAccountDb('A');
    const onClosed = vi.fn();
    db.onClose(onClosed);
    await wipeAccount('A');
    expect(db.closed).toBe(true);
    expect(onClosed).toHaveBeenCalledTimes(1);
    await saveRoomSnapshot(db, 'r1', roomWith([msg(1)], 1));
    expect(await dbNames()).toEqual([]);
  });

  it.each([
    ['the server revokes the session (close 4001)', async (ws: FakeWS) => act(async () => ws.drop(4001))],
    [
      '/api/me answers 401 while the socket cannot open',
      async (ws: FakeWS) => {
        apiMock.me.mockRejectedValue(new ApiError(401, 'unauthorized'));
        await act(async () => ws.drop(1006));
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        await act(async () => FakeWS.last.drop(1006));
      },
    ],
    [
      'logout',
      async () => {
        await act(async () => void (await session.logout()));
      },
    ],
    [
      '/api/me answers 401 to a refresh',
      async () => {
        apiMock.me.mockRejectedValue(new ApiError(401, 'unauthorized'));
        await act(async () => session.refreshMe());
      },
    ],
  ])('%s: the account is wiped and the icon badge cleared before the signed-out screen, and nothing reopens it', async (_name, end) => {
    const local = await enterAccount(me('A'));
    await saveRoomSnapshot(local.db!, 'r1', roomWith([msg(1)], 1));
    apiMock.rooms.mockResolvedValue([summary('r1', { unread: 1 })]);
    const ws = await mount(local, me('A'));
    // A's unread count is on the app icon.
    await vi.waitFor(() => expect(push.setBadge).toHaveBeenLastCalledWith(1));
    push.setBadge.mockClear();
    local.drafts.set('r1', 'ร่างค้าง');
    await end(ws);
    await vi.waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
    expect(local.db!.closed).toBe(true);
    expect(localStorage.getItem('nc.current')).toBeNull();
    expect(push.setBadge).toHaveBeenLastCalledWith(0);
    // The signed-out screen replaces the tree: its unmount flushes are no-ops.
    await act(async () => root.render(null));
    await vi.advanceTimersByTimeAsync(2000);
    await vi.waitFor(async () => expect(await dbNames()).toEqual([]));
  });
});

describe('boot', () => {
  it('401 from /api/me wipes the signed-in account; a network error boots offline from the cached Me', async () => {
    const a = await enterAccount(me('A'));
    await saveRoomSnapshot(a.db!, 'r1', roomWith([msg(1), msg(2)], 2));
    a.close();

    // Offline (or a server error): signed in from the cache.
    const offline = await bootAccount(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(offline.state).toBe('in');
    if (offline.state !== 'in') return;
    expect(offline.offline).toBe(true);
    expect(offline.me.id).toBe('A');
    expect(offline.local.hydrated.states.r1!.cursor).toBe(2);
    offline.local.close();
    const failed = await bootAccount(() => Promise.reject(new ApiError(503)));
    expect(failed.state === 'in' && failed.offline).toBe(true);
    if (failed.state === 'in') failed.local.close();

    // 401: nobody is signed in, so nothing may stay.
    expect(await bootAccount(() => Promise.reject(new ApiError(401, 'unauthorized')))).toEqual({ state: 'out' });
    expect(localStorage.getItem('nc.current')).toBeNull();
    await vi.waitFor(async () => expect(await dbNames()).toEqual([]));

    // No cached Me: "เชื่อมต่อไม่ได้" as before.
    expect(await bootAccount(() => Promise.reject(new TypeError('Failed to fetch')))).toEqual({ state: 'error' });
  });

  it('signed in: the other accounts go, the cache is hydrated and Me is kept for offline', async () => {
    (await openAccountDb('A')).close();
    const seed = await enterAccount(me('B'));
    await saveRoomSnapshot(seed.db!, 'r1', roomWith([msg(1)], 1));
    seed.close();
    const boot = await bootAccount(async () => me('B', { profileName: 'Bee' }));
    expect(boot.state === 'in' && !boot.offline).toBe(true);
    if (boot.state !== 'in') return;
    expect(Object.keys(boot.local.hydrated.states)).toEqual(['r1']);
    expect(localStorage.getItem('nc.current')).toBe('B');
    await vi.waitFor(async () => expect((await loadMe(boot.local.db!))!.profileName).toBe('Bee'));
    await vi.waitFor(async () => expect(await dbNames()).toEqual(['nullchat:B']));
    boot.local.close();
  });

  it('booted offline: the first socket open refreshes Me and its cache; another account answering signs this one out', async () => {
    const a = await enterAccount(me('A'));
    a.close();
    const boot = await bootAccount(() => Promise.reject(new TypeError('Failed to fetch')));
    if (boot.state !== 'in') throw new Error('expected an offline boot');
    apiMock.me.mockResolvedValue({ user: me('A', { profileName: 'A two' }) });
    const ws = await mount(boot.local, boot.me, { offline: true });
    expect(apiMock.me).not.toHaveBeenCalled();
    await act(async () => ws.open());
    await vi.waitFor(() => expect(session.me.profileName).toBe('A two'));
    await vi.waitFor(async () => expect((await loadMe(boot.local.db!))!.profileName).toBe('A two'));

    // Another account's cookie (signed in elsewhere meanwhile): this one is over here.
    apiMock.me.mockResolvedValue({ user: me('B') });
    push.setBadge.mockClear();
    await act(async () => session.refreshMe());
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    expect(boot.local.db!.closed).toBe(true);
    expect(push.setBadge).toHaveBeenLastCalledWith(0);
  });

  it('a cache read that never settles (WebKit after a resume) does not hold the start: the handle closes and the app runs without the cache', async () => {
    const seed = await enterAccount(me('A'));
    await saveRoomSnapshot(seed.db!, 'r1', roomWith([msg(1)], 1));
    seed.close();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const closed = vi.spyOn(accountDb.AccountDb.prototype, 'close');
    /** Real ticks until `spy` has been called `n` times: the open is done and the read is waiting. */
    const until = async (spy: { mock: { calls: unknown[] } }, n: number) => {
      for (let i = 0; i < 500 && spy.mock.calls.length < n; i++) await ticks(1);
      expect(spy.mock.calls.length).toBe(n);
    };
    const hang = vi.spyOn(persist, 'loadRoomSnapshots').mockReturnValue(new Promise(() => {}));
    try {
      let boot: Awaited<ReturnType<typeof bootAccount>> | undefined;
      void bootAccount(async () => me('A')).then((b) => (boot = b));
      await until(hang, 1);
      await vi.advanceTimersByTimeAsync(account.HYDRATE_TIMEOUT_MS - 1);
      expect(boot).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      await vi.waitFor(() => expect(boot?.state).toBe('in'));
      if (boot?.state !== 'in') return;
      expect(boot.local.db).toBeNull();
      expect(boot.local.hydrated).toEqual({ states: {}, rooms: null });
      expect(closed).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls).toEqual([['[local cache] IndexedDB failed:', 'hydrate', 'ReadTimeout']]);
      hang.mockRestore();

      // Offline, the cached Me is one more read: hanging, the start says "เชื่อมต่อไม่ได้" rather than wait for good.
      const meHangs = vi.spyOn(persist, 'loadMe').mockReturnValue(new Promise(() => {}));
      let offline: Awaited<ReturnType<typeof bootAccount>> | undefined;
      void bootAccount(() => Promise.reject(new TypeError('Failed to fetch'))).then((b) => (offline = b));
      await until(meHangs, 1);
      await vi.advanceTimersByTimeAsync(account.HYDRATE_TIMEOUT_MS);
      await vi.waitFor(() => expect(offline).toEqual({ state: 'error' }));
      expect(closed).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenLastCalledWith('[local cache] IndexedDB failed:', 'me.load', 'ReadTimeout');
      meHangs.mockRestore();
    } finally {
      hang.mockRestore();
      closed.mockRestore();
      warn.mockRestore();
    }
  });

  it('without IndexedDB, or with its open blocked, the app signs in and runs without the cache (and says why once)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // A tab that holds the DB and never lets go blocks a delete, and an open queued behind it.
    const holder = await new Promise<IDBDatabase>((resolve) => {
      const req = indexedDB.open('nullchat:A', 1);
      req.onsuccess = () => resolve(req.result);
    });
    void wipeAccount('A');
    const opening = bootAccount(async () => me('A'));
    await vi.advanceTimersByTimeAsync(5000);
    const blocked = await opening;
    expect(blocked.state === 'in' && blocked.local.db === null).toBe(true);
    if (blocked.state !== 'in') return;
    blocked.local.drafts.set('r1', 'ยังใช้ได้');
    expect(blocked.local.drafts.get('r1')).toBe('ยังใช้ได้');
    holder.close();

    vi.stubGlobal('indexedDB', undefined);
    const none = await bootAccount(async () => me('A'));
    expect(none.state === 'in' && none.local.db === null).toBe(true);
    if (none.state === 'in') expect(none.local.hydrated).toEqual({ states: {}, rooms: null });
    expect(await bootAccount(() => Promise.reject(new TypeError('Failed to fetch')))).toEqual({ state: 'error' });
    // One line per failed open, with the operation and the error's name only (Web Inspector on an iPhone).
    expect(warn.mock.calls).toEqual([
      ['[local cache] IndexedDB failed:', 'open', 'OpenTimeout'],
      ['[local cache] IndexedDB failed:', 'open', 'IndexedDBMissing'],
      ['[local cache] IndexedDB failed:', 'open', 'IndexedDBMissing'],
    ]);
    warn.mockRestore();
  });
});

describe('partial room refresh', () => {
  it('keeps a member’s draft and snapshot, retries silently, surfaces continued failure and clears it on success', async () => {
    const seed = await enterAccount(me('A'));
    await saveRoomList(seed.db!, [summary('r1'), summary('r2')]);
    await saveRoomSnapshot(seed.db!, 'r2', roomWith([msg(1, { roomId: 'r2' })], 1));
    seed.drafts.set('r2', 'keep me');
    seed.drafts.flush();
    await ticks();
    seed.close();
    const local = await openLocalAccount('A');
    apiMock.rooms.mockResolvedValue([summary('r1', { unread: 4 }), { id: 'r2', unavailable: true }]);
    await mount(local, me('A'));
    expect(local.drafts.get('r2')).toBe('keep me');
    expect(rooms.rooms?.map(r => r.id)).toEqual(['r1', 'r2']);
    expect(rooms.rooms?.[0]?.unread).toBe(4);
    expect(rooms.staleRooms).toEqual([]);
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(apiMock.rooms).toHaveBeenCalledTimes(2);
    expect(rooms.staleRooms).toEqual(['r2']);
    apiMock.rooms.mockResolvedValue([summary('r1'), summary('r2')]);
    await act(async () => rooms.refreshRooms());
    expect(rooms.staleRooms).toEqual([]);
    const reopened = await openLocalAccount('A');
    expect(reopened.drafts.get('r2')).toBe('keep me');
    expect(reopened.hydrated.states.r2?.order).toEqual(['m1']);
  });
});

describe('text recovery', () => {
  it('reopens with no auto-send, reconciles lost acks and retries only a missing message with the original id and reply', async () => {
    const local = await enterAccount(me('A'));
    const ws = await mount(local, me('A'));
    await act(async () => ws.open());
    await act(async () => rooms.openRoom('r1'));
    await act(async () => {
      rooms.send('r1', 'accepted');
      rooms.send('r1', 'lost', 'parent');
      await ticks();
    });
    const [a, b] = rooms.states.r1!.order;
    expect(ws.frames().filter(f => f.t === 'send')).toHaveLength(1);
    local.drafts.set('r1', 'a newer draft');
    local.drafts.flush();
    await act(async () => root.render(null));
    local.close();
    const reopened = await openLocalAccount('A');
    expect(reopened.drafts.get('r1')).toBe('a newer draft');
    apiMock.sentTexts.mockResolvedValue([msg(2, { id: a!, senderId: 'A', text: 'accepted' })]);
    const next = await mount(reopened, me('A'));
    await act(async () => { next.open(); await ticks(); });
    expect(apiMock.sentTexts).toHaveBeenCalledWith('r1', [a, b]);
    expect(next.frames().filter(f => f.t === 'send')).toEqual([]);
    expect(rooms.states.r1!.messages.get(a!)?.status).toBe('sent');
    expect(rooms.states.r1!.messages.get(b!)?.status).toBe('failed');
    await act(async () => rooms.retry('r1', b!));
    expect(next.frames().filter(f => f.t === 'send')).toEqual([{ t: 'send', roomId: 'r1', id: b, text: 'lost', replyToId: 'parent' }]);
    await act(async () => next.receive({ t: 'ack', id: b!, seq: 3, createdAt: 123 }));
    expect(await reopened.db!.run('verify', d => d.getAll('outbox'))).toEqual([]);
    expect(await storedDrafts(reopened)).toEqual({ r1: 'a newer draft' });
  });

  /** The room on the server: 120 messages, their seqs with gaps (other events take seqs too), `mine` far above the latest page. */
  const history = Array.from({ length: 120 }, (_, i) => msg(3 * i + 3, i === 40 ? { id: 'mine', senderId: 'A' } : {}));
  const ids = history.map((m) => m.id);
  const mine = history[40]!;
  /** A promise the test answers. */
  const held = <T>() => {
    let answer!: (value: T) => void;
    const promise = new Promise<T>((resolve) => (answer = resolve));
    return { promise, answer };
  };
  /** A start with `mine` still in the outbox, the room cached as `snapshot` (or not at all); its lookup is the test's to answer. */
  async function startWithPending(snapshot?: RoomState) {
    const seed = await enterAccount(me('A'));
    await saveRoomList(seed.db!, [summary('r1')]);
    if (snapshot) await saveRoomSnapshot(seed.db!, 'r1', snapshot);
    await seed.drafts.stage({ id: 'mine', roomId: 'r1', text: mine.text!, createdAt: 100 });
    seed.close();
    const local = await openLocalAccount('A');
    apiMock.rooms.mockResolvedValue([summary('r1', { lastCursor: history.at(-1)!.seq })]);
    const lookup = held<Message[]>();
    apiMock.sentTexts.mockReturnValue(lookup.promise);
    const ws = await mount(local, me('A'));
    await act(async () => ws.open());
    expect(rooms.states.r1!.messages.get('mine')?.status).toBe('checking');
    return { local, ws, answer: () => act(async () => { lookup.answer([mine]); await ticks(); }) };
  }

  it.each([
    { when: 'after the latest page', cached: false, pageFirst: true },
    { when: 'before the latest page', cached: false, pageFirst: false },
    { when: 'before the latest page that a reset asked for', cached: true, pageFirst: false },
  ])('a text confirmed $when, and older than it, leaves no gap that paging back skips', async ({ cached, pageFirst }) => {
    const { local, ws, answer } = await startWithPending(cached ? roomWith(history.slice(0, 3), 9) : undefined);
    const page = held<void>();
    apiMock.history.mockImplementation(async (_roomId, q) => {
      const { before = Infinity, limit } = q as { before?: number; limit: number };
      await page.promise;
      return history.filter((m) => m.seq < before).slice(-limit);
    });
    await act(async () => {
      if (cached) ws.receive({ t: 'reset', roomId: 'r1' });
      else void rooms.openRoom('r1');
      await ticks();
    });
    const load = () => act(async () => { page.answer(); await ticks(); });
    if (pageFirst) await load();
    await answer();
    if (!pageFirst) await load();

    // Not on the list, and not left as unsent either: it is confirmed, so nothing offers to send it again.
    expect(rooms.states.r1!.order).toEqual(ids.slice(-50));
    expect(await local.db!.run('check', (d) => d.getAll('outbox'))).toEqual([]);
    expect(ws.frames().some((f) => f.t === 'send')).toBe(false);

    // It comes with its own page, and so does everything between.
    await act(async () => rooms.loadOlder('r1'));
    await act(async () => rooms.loadOlder('r1'));
    expect(rooms.states.r1!.order).toEqual(ids);
    expect(rooms.states.r1!.messages.get('mine')?.status).toBe('sent');
  });

  it('a confirmed text the loaded list already reaches back to shows as sent at once', async () => {
    const { local, answer } = await startWithPending(roomWith(history.slice(30, 40), 120));
    await answer();
    expect(rooms.states.r1!.order).toEqual(ids.slice(30, 41));
    expect(rooms.states.r1!.messages.get('mine')?.status).toBe('sent');
    expect(await local.db!.run('check', (d) => d.getAll('outbox'))).toEqual([]);
  });
});

it('does not offer retry on an unknown send result, reconciles on reconnect, and does not check again on every list refresh', async () => {
  const seed = await enterAccount(me('A'));
  await saveRoomList(seed.db!, [summary('r1')]);
  seed.drafts.set('r1', 'pending');
  seed.drafts.flush();
  await seed.drafts.stage({ id: 'pending', roomId: 'r1', text: 'pending', createdAt: 100 });
  expect(await storedDrafts(seed)).toEqual({});
  seed.close();
  const local = await openLocalAccount('A');
  apiMock.sentTexts.mockRejectedValue(new TypeError('network'));
  const ws = await mount(local, me('A'));
  await act(async () => ws.open());
  expect(rooms.states.r1!.messages.get('pending')?.status).toBe('checking');
  await act(async () => rooms.retry('r1', 'pending'));
  expect(ws.frames().some(f => f.t === 'send')).toBe(false);
  await act(async () => ws.drop(1006));
  apiMock.sentTexts.mockResolvedValue([]);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  const next = FakeWS.last;
  await act(async () => next.open());
  expect(rooms.states.r1!.messages.get('pending')?.status).toBe('failed');
  expect(next.frames().some(f => f.t === 'send')).toBe(false);
  const calls = apiMock.sentTexts.mock.calls.length;
  await act(async () => rooms.refreshRooms());
  expect(apiMock.sentTexts).toHaveBeenCalledTimes(calls);
  apiMock.rooms.mockResolvedValue([]);
  await act(async () => rooms.refreshRooms());
  expect(rooms.states.r1).toBeUndefined();
  expect(await local.db!.run('check', d => d.getAll('outbox'))).toEqual([]);
});

it('upgrades a v1 account without discarding drafts and isolates pending texts across accounts and logout', async () => {
  const { openDB } = await import('idb');
  const legacy = await openDB('nullchat:A', 1, {
    upgrade(db) {
      db.createObjectStore('drafts');
      db.createObjectStore('rooms', { keyPath: 'roomId' });
      db.createObjectStore('messages', { keyPath: ['roomId', 'seq'] });
      db.createObjectStore('meta');
      db.createObjectStore('thumbs', { keyPath: 'id' }).createIndex('roomId', 'roomId');
    },
  });
  await legacy.put('drafts', 'keep', 'r1');
  legacy.close();
  const upgraded = await openLocalAccount('A');
  expect(upgraded.drafts.get('r1')).toBe('keep');
  await upgraded.drafts.stage({ roomId: 'r1', id: 'test', text: 'keep', createdAt: 1 });
  expect((await openLocalAccount('B')).pendingTexts).toEqual([]);
  await signOutLocal(upgraded);
  expect((await openLocalAccount('A')).pendingTexts).toEqual([]);
});

it('keeps outbox and draft for a room with no cached summary, then recovers silently', async () => {
  const local = await enterAccount(me('A'));
  await local.drafts.stage({ roomId: 'r1', id: 'test', text: 'pending', createdAt: 1 });
  local.drafts.set('r1', 'draft');
  local.drafts.flush();
  apiMock.rooms.mockResolvedValueOnce([{ id: 'r1', unavailable: true }]);
  await mount(local, me('A'));
  expect(rooms.rooms).toBeNull();
  expect(rooms.staleRooms).toEqual([]);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(rooms.staleRooms).toEqual([]);
  expect(rooms.rooms?.[0]?.id).toBe('r1');
  const restored = await openLocalAccount('A');
  expect(restored.pendingTexts).toHaveLength(1);
  expect(restored.drafts.get('r1')).toBe('draft');
});

it('treats membership as authoritative even with missing or stale summaries, never a legacy array', async () => {
  const { api } = await vi.importActual<typeof import('@/client/api')>('@/client/api');
  const fetchRooms = vi.fn()
    .mockResolvedValueOnce(Response.json({ memberRoomIds: ['r1', 'r2'], rooms: [summary('r1'), summary('removed')] }))
    .mockResolvedValueOnce(Response.json([summary('r1')]));
  vi.stubGlobal('fetch', fetchRooms);
  expect(await api.rooms()).toEqual([summary('r1'), { id: 'r2', unavailable: true }]);
  await expect(api.rooms()).rejects.toThrow('missing_membership');
});

describe('files of a deleted account', () => {
  const peer = (over: Partial<Peer> = {}): Peer => ({ userId: 'u2', username: 'bob-aaaaaa', profileName: 'Bob', avatarId: null, online: false, roomId: 'r1', ...over });
  const deleted = summary('r1', { peer: peer({ username: '', profileName: '' }), canSend: false });
  /** Bob's photo and my own, both opened here before: thumbs kept, a blurred placeholder in the message. */
  const photo = (id: string) => ({ ...file(id), placeholder: 'data:image/png;base64,AA' });
  const theirs = msg(1, { type: 'attachment', attachments: [photo('bob')] });
  const mine = msg(2, { type: 'attachment', senderId: 'A', attachments: [photo('mine')] });
  const requests = () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{"error":"not_found"}', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  it('leave the device once the rooms list says the account is gone, and mine stay', async () => {
    const seed = await enterAccount(me('A'));
    await saveRoomList(seed.db!, [summary('r1', { peer: peer() })]);
    await saveRoomSnapshot(seed.db!, 'r1', roomWith([theirs, mine], 2));
    await putThumb(seed.db!, 'bob', 'r1', jpeg());
    await putThumb(seed.db!, 'mine', 'r1', jpeg());
    seed.close();

    const fetchMock = requests();
    apiMock.rooms.mockResolvedValue([deleted]);
    const local = await openLocalAccount('A');
    await mount(local, me('A'));

    // In the room: Bob's photo is marked gone, mine is as it was.
    await vi.waitFor(() => expect(rooms.states.r1!.messages.get('m1')!.filesGone).toBe(true));
    expect(rooms.states.r1!.messages.get('m2')!.filesGone).toBeUndefined();
    // The browser's own copies are replaced by the server's answer.
    await vi.waitFor(() => expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.cache])).toEqual([['/api/files/bob', 'reload'], ['/api/files/bob/thumb', 'reload']]));
    // And the database keeps neither the thumb nor the blurred placeholder.
    await act(async () => void (await vi.advanceTimersByTimeAsync(5000)));
    await vi.waitFor(async () => expect(await getThumb(local.db!, 'bob')).toBeNull());
    expect(await getThumb(local.db!, 'mine')).not.toBeNull();
    const kept = (await loadRoomSnapshots(local.db!)).r1!;
    expect(kept.messages.get('m1')).toMatchObject({ filesGone: true, text: theirs.text, attachments: [{ id: 'bob', placeholder: null }] });
    expect(kept.messages.get('m2')).toEqual({ ...mine, status: 'sent' });
  });

  it('are gone too in history loaded from the server afterwards', async () => {
    const fetchMock = requests();
    apiMock.rooms.mockResolvedValue([deleted]);
    apiMock.history.mockResolvedValue([{ ...theirs, attachments: [photo('older')] }, mine]);
    await mount(accountWithoutCache('A'), me('A'));
    await act(async () => rooms.openRoom('r1'));
    expect(rooms.states.r1!.messages.get('m1')!.filesGone).toBe(true);
    expect(rooms.states.r1!.messages.get('m2')!.filesGone).toBeUndefined();
    await vi.waitFor(() => expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/files/older', '/api/files/older/thumb']));
  });

  it('stay while the friend still has an account', async () => {
    const fetchMock = requests();
    apiMock.rooms.mockResolvedValue([summary('r1', { peer: peer(), canSend: false })]);
    apiMock.history.mockResolvedValue([theirs]);
    await mount(accountWithoutCache('A'), me('A'));
    await act(async () => rooms.openRoom('r1'));
    expect(rooms.states.r1!.messages.get('m1')!.filesGone).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
