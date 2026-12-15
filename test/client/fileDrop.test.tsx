import { act, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message, RoomSummary, ServerMsg } from '@/shared/protocol';
import type { Peer } from '@/shared/types';
import type { Nav } from '@/client/nav/NavProvider';
import type { Route } from '@/client/nav/routes';
import type { Layout } from '@/client/ui/layout';

/**
 * Dropping files on a room (desktop spec 7.4, Task 10): a frame while files are dragged over it, the files
 * into the composer's tray, and the browser never opening a file dropped anywhere in the signed-in app.
 * The real shell over a fake session and API, as in roomPanel.test.tsx.
 */
const fake = vi.hoisted(() => ({
  setActiveRoom: [] as (string | null)[],
  /** The activity list's load waits on this (a test holds it back); `seen` counts the seen marks sent. */
  activityGate: Promise.resolve(),
  /** The rooms list's load waits on this (a test holds it back). */
  roomsGate: Promise.resolve(),
  activityPage: { items: [] as unknown[], seenAt: 0, unseen: 0, hasMore: false },
  seen: 0,
  /** The tray's add, spied; r1 closed when `closed` is set. */
  add: [] as [File[], boolean][],
  closed: false,
  mine: false,
  /** What api.sessions answers (my signed-in devices). */
  sessions: [] as { id: string; deviceLabel: string; lastSeenAt: number; current: boolean }[],
  session: {
    me: { id: 'me', username: 'jean-aaaaaa', profileName: 'Jean', isAdmin: false, hasPassword: true, avatarId: null },
    socket: { send: () => {}, sendChat: () => {}, resync: () => {}, setActiveRoom: (_id: string | null) => {} },
    status: 'open',
    subscribe: (_fn: (m: ServerMsg) => void) => () => {},
    subscribeSendFailed: () => () => {},
    setCursorSource: () => {},
    connectionFailed: false,
    reconnect: () => {},
    pendingAdd: null,
    clearPendingAdd: () => {},
    refreshMe: async () => {},
    passwordSet: () => {},
    logout: async () => true,
    logoutFailed: false,
  },
}));
fake.session.socket.setActiveRoom = (id) => void fake.setActiveRoom.push(id);
vi.mock('@/client/session', () => ({ useSession: () => fake.session }));

const peer = (userId: string, name: string, roomId: string): Peer => ({ userId, username: `${name.toLowerCase()}-aaaaaa`, profileName: name, avatarId: null, online: false, roomId });
const mint = peer('u2', 'Mint', 'r1');
const nok = peer('u3', 'Nok', 'r2');
const msg = (roomId: string, seq: number, senderId: string): Message => ({
  id: `${roomId}-m${seq}`, roomId, seq, senderId, type: 'text', text: `ข้อความ ${seq}`, entities: [], attachmentIds: [], attachments: [],
  replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: 1_000 + seq, editedAt: null, deletedAt: null,
});
const summary = (id: string, p: Peer, unread: number): RoomSummary => ({
  id, kind: 'direct', peer: p, lastCursor: 5, lastMessage: msg(id, 5, p.userId), unread, canSend: !(fake.closed && id === 'r1'), notify: 'all', blockedByMe: false,
  members: [{ userId: 'me', lastReadSeq: 5 - unread, lastDeliveredSeq: 5, canSend: true }, { userId: p.userId, lastReadSeq: 5, lastDeliveredSeq: 5, canSend: true }],
});
vi.mock('@/client/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/client/api')>()),
  api: {
    rooms: async () => {
      await fake.roomsGate;
      return [summary('r1', mint, 3), summary('r2', nok, 2)];
    },
    history: async () => (fake.mine ? [{ ...msg('r1', 6, 'me'), id: 'mine1', createdAt: Date.now() }] : []),
    friends: async () => ({
      friends: [mint, nok].map((p) => ({ userId: p.userId, username: p.username, profileName: p.profileName, avatarId: null, online: false, roomId: p.roomId })),
      incoming: [],
      outgoing: [],
      blocked: [],
    }),
    activity: async () => {
      await fake.activityGate;
      return fake.activityPage;
    },
    activitySeen: async () => {
      fake.seen++;
      return null;
    },
    sessions: async () => fake.sessions,
  },
}));
vi.mock('@/client/components/AttachPicker', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/client/components/AttachPicker')>();
  return {
    ...m,
    useTray: () => {
      const t = m.useTray();
      return { ...t, add: async (files: File[], asFile: boolean) => void fake.add.push([files, asFile]) };
    },
  };
});
vi.mock('@/client/push/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/client/push/push')>()),
  // iPhone Safari outside the home-screen app: การแจ้งเตือน offers "ดูวิธีติดตั้ง", a page opened from a page.
  pushSupport: () => 'needs-install',
  isPushOn: async () => false,
  setBadge: () => {},
  closeRoomNotifications: async () => {},
}));

/** A matchMedia whose window width the test sets, firing `change` like a browser. Other queries never match. */
const win = { width: 1024, listeners: new Set<() => void>() };
function matchMedia(query: string): MediaQueryList {
  const min = /min-width:\s*(\d+)px/.exec(query)?.[1];
  return {
    media: query,
    get matches() {
      return min !== undefined && win.width >= Number(min);
    },
    addEventListener: (_: string, fn: () => void) => win.listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => win.listeners.delete(fn),
    addListener: () => {},
    removeListener: () => {},
  } as unknown as MediaQueryList;
}
async function resize(width: number) {
  win.width = width;
  await act(async () => {
    for (const fn of [...win.listeners]) fn();
  });
}

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

let nav: Nav;
let host: HTMLDivElement;
let root: Root;
let closeDrafts: () => void;

async function mount(width: number, initial: Route = { name: 'tab', tab: 'chats' }) {
  win.width = width;
  const { AppShell } = await import('@/client/AppShell');
  const { NavProvider, useNav } = await import('@/client/nav/NavProvider');
  const { useLayout } = await import('@/client/ui/layout');
  const { LocalContext } = await import('@/client/local/context');
  const { DraftStore } = await import('@/client/local/drafts');
  const { Room } = await import('@/client/pages');
  await Room.preload();
  const drafts = new DraftStore(null);
  closeDrafts = () => drafts.close();
  function NavProbe() {
    nav = useNav();
    return null;
  }
  // As main.tsx's LayoutNav: the navigator follows the window's layout.
  function LayoutNav({ children }: { children: ReactNode }) {
    return (
      <NavProvider initial={initial} wide={useLayout() !== 'narrow'}>
        {children}
      </NavProvider>
    );
  }
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <LayoutNav>
        <NavProbe />
        <LocalContext.Provider value={{ userId: 'me', db: null, drafts, hydrated: { states: {}, rooms: null }, close: () => {} }}>
          <AppShell />
        </LocalContext.Provider>
      </LayoutNav>,
    ),
  );
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', matchMedia);
  vi.stubGlobal('requestIdleCallback', () => 0);
  vi.stubGlobal('cancelIdleCallback', () => {});
  win.listeners.clear();
  fake.setActiveRoom.length = 0;
  fake.activityGate = Promise.resolve();
  fake.roomsGate = Promise.resolve();
  fake.activityPage = { items: [], seenAt: 0, unseen: 0, hasMore: false };
  fake.seen = 0;
  fake.add = [];
  fake.closed = false;
  fake.mine = false;
  fake.sessions = [];
  history.replaceState(null, '', '/');
});
afterEach(async () => {
  await act(async () => root.unmount());
  closeDrafts();
  host.remove();
  vi.unstubAllGlobals();
});


const file = new File(['x'], 'a.txt', { type: 'text/plain' });
/** A drag event; happy-dom has no DragEvent with a dataTransfer, so one is attached. */
function drag(type: string, target: Element | Window, types: string[] = ['Files'], files: File[] = []) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'dataTransfer', { value: { types, files, dropEffect: 'none' } });
  act(() => void target.dispatchEvent(e));
  return e;
}
async function open(width: number) {
  await mount(width, { name: 'room', roomId: 'r1' });
  await vi.waitFor(() => expect(host.querySelector('header h1 button')?.textContent).toContain('Mint'));
}
const area = () => host.querySelector<HTMLElement>('[data-chat-scroller]')!.parentElement!;
const hint = () => host.textContent?.includes('วางไฟล์เพื่อส่งให้ Mint') ?? false;

async function tabsOnly(width: number, tab: 'chats' | 'friends') {
  await mount(width, { name: 'tab', tab });
  await vi.waitFor(() => expect(host.querySelector('button')).not.toBeNull());
}

describe('dropping files on a room (desktop spec 7.4)', () => {
  it('shows the frame while files are dragged over the room', async () => {
    await open(1024);
    expect(hint()).toBe(false);
    drag('dragenter', area());
    expect(hint()).toBe(true);
    expect(host.textContent).toContain('ไฟล์ละไม่เกิน 100 MB');
    expect(host.textContent).not.toContain('สูงสุด 10 ไฟล์');
  });

  it('adds the dropped files to the tray, shrinking pictures, and hides the frame', async () => {
    await open(1024);
    drag('dragenter', area());
    const e = drag('drop', area(), ['Files'], [file]);
    expect(e.defaultPrevented).toBe(true);
    expect(fake.add).toEqual([[[file], false]]);
    expect(hint()).toBe(false);
  });

  it('works on the phone width too', async () => {
    await open(393);
    drag('dragenter', area());
    expect(hint()).toBe(true);
    drag('drop', area(), ['Files'], [file]);
    expect(fake.add).toHaveLength(1);
  });

  it('ignores a dragged text', async () => {
    await open(1024);
    drag('dragenter', area(), ['text/plain']);
    expect(hint()).toBe(false);
    drag('drop', area(), ['text/plain']);
    expect(fake.add).toEqual([]);
  });

  it('a closed room shows no frame, takes nothing, and the browser still does not open the file', async () => {
    fake.closed = true;
    await open(1024);
    drag('dragenter', area());
    expect(hint()).toBe(false);
    const e = drag('drop', window, ['Files'], [file]);
    expect(e.defaultPrevented).toBe(true);
    drag('drop', area(), ['Files'], [file]);
    expect(fake.add).toEqual([]);
  });

  it('a drop outside the room is prevented and attaches nothing', async () => {
    await open(1024);
    const e = drag('drop', document.body, ['Files'], [file]);
    expect(e.defaultPrevented).toBe(true);
    expect(fake.add).toEqual([]);
    expect(drag('dragover', document.body).defaultPrevented).toBe(true);
  });

  it('a text dragged outside is left to the browser', async () => {
    await open(1024);
    expect(drag('drop', document.body, ['text/plain']).defaultPrevented).toBe(false);
  });

  it('keeps the frame while the drag moves between children (enter twice, leave once)', async () => {
    await open(1024);
    drag('dragenter', area());
    drag('dragenter', area().querySelector('[data-chat-scroller]')!);
    drag('dragleave', area());
    expect(hint()).toBe(true);
    drag('dragleave', area().querySelector('[data-chat-scroller]')!);
    expect(hint()).toBe(false);
  });

  it('with no room open (desktop chats tab, empty main area) a dropped file is prevented and attached nowhere', async () => {
    await tabsOnly(1024, 'chats');
    expect(drag('drop', document.body, ['Files'], [file]).defaultPrevented).toBe(true);
    expect(fake.add).toEqual([]);
  });

  it('the phone Friends tab also keeps the browser from opening a dropped file', async () => {
    await tabsOnly(393, 'friends');
    expect(drag('drop', document.body, ['Files'], [file]).defaultPrevented).toBe(true);
    expect(drag('dragover', document.body).defaultPrevented).toBe(true);
    expect(fake.add).toEqual([]);
  });

  it('while a message is being edited: no frame, nothing added, the drop still prevented', async () => {
    fake.mine = true;
    await open(1024);
    await vi.waitFor(() => expect(host.querySelector('[data-msg-id="mine1"]')).not.toBeNull());
    await act(async () => void host.querySelector('[data-msg-id="mine1"]')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    const edit = await vi.waitFor(() => {
      const el = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], button')].find((b) => b.textContent === 'แก้ไข');
      expect(el).toBeTruthy();
      return el!;
    });
    await act(async () => edit.click());
    await vi.waitFor(() => expect(host.textContent).toContain('กำลังแก้ไขข้อความ'));
    drag('dragenter', area());
    expect(hint()).toBe(false);
    expect(drag('drop', area(), ['Files'], [file]).defaultPrevented).toBe(true);
    expect(fake.add).toEqual([]);
  });
});
