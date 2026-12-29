import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message, RoomSummary, ServerMsg } from '@/shared/protocol';
import type { Peer } from '@/shared/types';
import type { Nav } from '@/client/nav/NavProvider';
import type { Route } from '@/client/nav/routes';
import type { Layout } from '@/client/ui/layout';

/**
 * The room's right panel (desktop spec 5.4, Task 6): from 1280 px a column beside the room, kept
 * per device; from 800 to 1279 px floating over the room from its right edge, closed by ×, Esc or a
 * click on the room. The room stays "on screen" either way (spec 6). The phone keeps the friend page.
 * The real shell over a fake session and API, as in wideShell.test.tsx.
 */
const fake = vi.hoisted(() => ({
  setActiveRoom: [] as (string | null)[],
  /** The activity list's load waits on this (a test holds it back); `seen` counts the seen marks sent. */
  activityGate: Promise.resolve(),
  /** The rooms list's load waits on this (a test holds it back). */
  roomsGate: Promise.resolve(),
  activityPage: { items: [] as unknown[], seenAt: 0, unseen: 0, hasMore: false },
  seen: 0,
  /** What api.history answers for r1 (empty unless a test needs a message). */
  messages: [] as unknown[],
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
  id, kind: 'direct', peer: p, lastCursor: 5, lastMessage: msg(id, 5, p.userId), unread, canSend: true, notify: 'all', blockedByMe: false,
  members: [{ userId: 'me', lastReadSeq: 5 - unread, lastDeliveredSeq: 5, canSend: true }, { userId: p.userId, lastReadSeq: 5, lastDeliveredSeq: 5, canSend: true }],
});
vi.mock('@/client/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/client/api')>()),
  api: {
    rooms: async () => {
      await fake.roomsGate;
      return [summary('r1', mint, 3), summary('r2', nok, 2)];
    },
    history: async (roomId: string) => (roomId === 'r1' ? fake.messages : []),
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
  const { useNav } = await import('@/client/nav/NavProvider');
  // main.tsx's navigator: the desktop rules in a wide window while the signed-in shell is on screen.
  const { LayoutNav } = await import('@/client/nav/LayoutNav');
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
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <LayoutNav initial={initial}>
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
  fake.messages = [];
  fake.sessions = [];
  history.replaceState(null, '', '/');
});
afterEach(async () => {
  await act(async () => root.unmount());
  closeDrafts();
  host.remove();
  vi.unstubAllGlobals();
});

const KEY = 'nullchat:roomPanel';
beforeEach(() => localStorage.clear());

const composer = () => host.querySelector<HTMLTextAreaElement>('textarea');
const click = (el: HTMLElement | undefined | null) => act(async () => el!.click());
const shown = (el: Element | null) => !!el && !el.closest('[hidden]');
/** The header's panel button. */
const panelButton = () => host.querySelector<HTMLButtonElement>('header button[aria-label="ข้อมูลแชท"]');
/** The panel's heading, while the panel is open. */
const panelHeading = () => [...host.querySelectorAll<HTMLElement>('h2')].find((h) => h.textContent === 'ข้อมูลแชท') ?? null;
const panel = () => panelHeading()?.closest<HTMLElement>('[data-room-panel]') ?? null;
/** A visible list row (the chats list beside the room) whose label starts with `label`. */
const listRow = (label: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => shown(b) && !b.closest('main') && !b.closest('nav') && (b.getAttribute('aria-label') ?? b.textContent ?? '').startsWith(label),
  );
const titleButton = () => host.querySelector<HTMLButtonElement>('header h1 button');
const esc = (target: EventTarget) => act(async () => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));

/** The room r1 (Mint) open in the main area, loaded. */
async function openRoom(width: number) {
  await mount(width, { name: 'room', roomId: 'r1' });
  await vi.waitFor(() => expect(composer()).not.toBeNull());
  await vi.waitFor(() => expect(titleButton()?.textContent).toContain('Mint'));
}

describe('usePanel', () => {
  let state: { open: boolean; toggle(): void; close(): void };
  let hookRoot: Root;
  let hookHost: HTMLDivElement;
  let usePanel: typeof import('@/client/components/room/usePanel').usePanel;
  /** One component type for every render, so a new layout or room re-renders the same hook. */
  function Probe({ layout, roomId }: { layout: Layout; roomId: string }) {
    const s = usePanel(layout, roomId);
    useEffect(() => {
      state = s;
    });
    state = s;
    return null;
  }
  async function renderHook(layout: Layout, roomId: string) {
    ({ usePanel } = await import('@/client/components/room/usePanel'));
    await act(async () => hookRoot.render(<Probe layout={layout} roomId={roomId} />));
  }
  beforeEach(() => {
    hookHost = document.createElement('div');
    hookRoot = createRoot(hookHost);
    // The shell's afterEach unmounts these.
    host = hookHost;
    root = hookRoot;
    closeDrafts = () => {};
  });

  it('dock with "1" kept starts open; toggle writes "0"', async () => {
    localStorage.setItem(KEY, '1');
    await renderHook('dock', 'r1');
    expect(state.open).toBe(true);
    await act(async () => state.toggle());
    expect(state.open).toBe(false);
    expect(localStorage.getItem(KEY)).toBe('0');
  });

  it('nothing kept: closed; wide neither reads nor writes the kept value', async () => {
    await renderHook('dock', 'r1');
    expect(state.open).toBe(false);
    await act(async () => hookRoot.render(null));
    localStorage.setItem(KEY, '1');
    await renderHook('wide', 'r1');
    expect(state.open).toBe(false);
    await act(async () => state.toggle());
    expect(state.open).toBe(true);
    await act(async () => state.close());
    expect(localStorage.getItem(KEY)).toBe('1');
  });

  it('wide: another room closes it; dock: it stays open', async () => {
    await renderHook('wide', 'r1');
    await act(async () => state.toggle());
    expect(state.open).toBe(true);
    await renderHook('wide', 'r2');
    expect(state.open).toBe(false);
    await renderHook('dock', 'r2');
    await act(async () => state.toggle());
    await renderHook('dock', 'r1');
    expect(state.open).toBe(true);
  });

  it('open in wide, then the window grows to dock: still open (and kept from then on)', async () => {
    await renderHook('wide', 'r1');
    await act(async () => state.toggle());
    await renderHook('dock', 'r1');
    expect(state.open).toBe(true);
    expect(localStorage.getItem(KEY)).toBe('1');
    // And back below 1280: still open, now floating.
    await renderHook('wide', 'r1');
    expect(state.open).toBe(true);
  });
});

it('1024 px: "ข้อมูลแชท" opens the floating panel with Mint\'s page, focus on its heading and no "แชท"; Esc closes it and focus goes back', async () => {
  await openRoom(1024);
  const button = panelButton()!;
  expect(button).not.toBeNull();
  expect(button.getAttribute('aria-pressed')).toBe('false');
  expect(button.classList.contains('bg-chip')).toBe(false);
  expect(panel()).toBeNull();

  button.focus();
  await click(button);
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  expect(button.getAttribute('aria-pressed')).toBe('true');
  expect(button.classList.contains('bg-chip')).toBe(true);
  expect(panel()!.getAttribute('data-room-panel')).toBe('float');
  await vi.waitFor(() => expect(panel()!.textContent).toContain('Mint'));
  expect(panel()!.textContent).toContain('mint-aaaaaa');
  expect(panel()!.textContent).toContain('ปิดแจ้งเตือนห้องนี้');
  expect(document.activeElement).toBe(panelHeading());
  // The room is open already: no "แชท" button in the panel.
  expect([...panel()!.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'แชท')).toBe(false);
  expect(panel()!.querySelector('button[aria-label="ปิดข้อมูลแชท"]')).not.toBeNull();

  await esc(document.activeElement!);
  expect(panel()).toBeNull();
  expect(document.activeElement).toBe(panelButton());
  expect(panelButton()!.getAttribute('aria-pressed')).toBe('false');
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
});

it('1024 px: × closes the floating panel and gives focus back to the button', async () => {
  await openRoom(1024);
  await click(panelButton());
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  await click(panel()!.querySelector<HTMLButtonElement>('button[aria-label="ปิดข้อมูลแชท"]'));
  expect(panel()).toBeNull();
  expect(document.activeElement).toBe(panelButton());
});

it('1024 px: the floating panel keeps Tab inside it', async () => {
  await openRoom(1024);
  await click(panelButton());
  await vi.waitFor(() => expect(panel()?.textContent).toContain('mint-aaaaaa'));
  const focusables = [...panel()!.querySelectorAll<HTMLElement>('button, [href], input, [tabindex]:not([tabindex="-1"])')];
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  last.focus();
  await act(async () => last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })));
  expect(document.activeElement).toBe(first);
  first.focus();
  await act(async () => first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })));
  expect(document.activeElement).toBe(last);
});

it('1024 px: the title toggles the panel, as the button does, and the picture is part of its block (R3, F15)', async () => {
  await openRoom(1024);
  await click(titleButton());
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  // No friend page pushed: the panel is a view of the room.
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
  await click(titleButton());
  expect(panel()).toBeNull();
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
  // F15: the picture sits in the title's block (the button's ::after covers it), not a second control.
  const avatar = host.querySelector<HTMLElement>('header [data-panel-avatar]');
  expect(avatar).not.toBeNull();
  expect(titleButton()!.closest('[data-title-block]')!.contains(avatar)).toBe(true);
  expect(avatar!.closest('button')).toBeNull();
  expect(avatar!.hasAttribute('tabindex')).toBe(false);
  const roomHeader = titleButton()!.closest('header')!;
  const controls = [...roomHeader.querySelectorAll<HTMLElement>('button, [tabindex]')];
  expect(controls).toEqual([titleButton(), panelButton()]);
});

it('1024 px: a click on the room closes the floating panel', async () => {
  await openRoom(1024);
  await click(panelButton());
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  // A click inside the panel keeps it.
  await click(panelHeading());
  expect(panel()).not.toBeNull();
  await click(host.querySelector<HTMLElement>('[role="region"][aria-label="ข้อความ"]'));
  expect(panel()).toBeNull();
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
});

it('1024 px: another room closes the floating panel, and nothing is kept', async () => {
  await openRoom(1024);
  await click(panelButton());
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  await vi.waitFor(() => expect(listRow('Nok')).toBeDefined());
  await click(listRow('Nok'));
  expect(nav.route).toEqual({ name: 'room', roomId: 'r2' });
  await vi.waitFor(() => expect(titleButton()?.textContent).toContain('Nok'));
  expect(panel()).toBeNull();
  expect(localStorage.getItem(KEY)).toBeNull();
});

it('1440 px: the panel is a column beside the room; Esc does not close it', async () => {
  await openRoom(1440);
  await click(panelButton());
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  expect(panel()!.getAttribute('data-room-panel')).toBe('dock');
  expect(localStorage.getItem(KEY)).toBe('1');
  expect(document.activeElement).toBe(panelHeading());
  await esc(panelHeading()!);
  await esc(document.body);
  expect(panel()).not.toBeNull();
  // The room is beside it, not under it.
  expect(panel()!.contains(composer())).toBe(false);
});

it('1440 px: the docked panel stays open when switching rooms, now with Nok\'s page', async () => {
  await openRoom(1440);
  await click(panelButton());
  await vi.waitFor(() => expect(panel()?.textContent).toContain('mint-aaaaaa'));
  await vi.waitFor(() => expect(listRow('Nok')).toBeDefined());
  await click(listRow('Nok'));
  expect(nav.route).toEqual({ name: 'room', roomId: 'r2' });
  await vi.waitFor(() => expect(panel()?.textContent).toContain('nok-aaaaaa'));
  expect(panelButton()!.getAttribute('aria-pressed')).toBe('true');
});

it('1440 px: the panel kept open on this device is open when a room opens', async () => {
  localStorage.setItem(KEY, '1');
  await openRoom(1440);
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  // Not taken from the room: focus moves only when the reader opens the panel.
  expect(document.activeElement).not.toBe(panelHeading());
});

it('crossing 1280 px: the floating panel docks and the docked one floats, open both ways', async () => {
  await openRoom(1024);
  await click(panelButton());
  await vi.waitFor(() => expect(panel()?.getAttribute('data-room-panel')).toBe('float'));
  await resize(1440);
  await vi.waitFor(() => expect(panel()?.getAttribute('data-room-panel')).toBe('dock'));
  await resize(1024);
  await vi.waitFor(() => expect(panel()?.getAttribute('data-room-panel')).toBe('float'));
});

it('opening and closing the panel leaves the room on screen (no setViewing)', async () => {
  await openRoom(1024);
  await vi.waitFor(() => expect(fake.setActiveRoom.at(-1)).toBe('r1'));
  const before = fake.setActiveRoom.length;
  await click(panelButton());
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  await esc(panelHeading()!);
  expect(panel()).toBeNull();
  await resize(1440);
  await click(panelButton());
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  await click(panelButton());
  expect(fake.setActiveRoom.length).toBe(before);
  expect(fake.setActiveRoom.at(-1)).toBe('r1');
});

it('1024 px: with no menu, panel or reply bar open, Esc keeps the room open (spec 7.3)', async () => {
  await openRoom(1024);
  composer()!.focus();
  await esc(composer()!);
  await esc(document.body);
  await esc(document);
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
  expect(composer()).not.toBeNull();
});

it('393 px: no "ข้อมูลแชท" button, and the title opens the friend page as before', async () => {
  await openRoom(393);
  expect(panelButton()).toBeNull();
  expect(host.querySelector('button[aria-label="ข้อมูลแชท"]')).toBeNull();
  expect(panel()).toBeNull();
  await click(titleButton());
  expect(nav.route).toEqual({ name: 'friend', userId: 'u2' });
});

it('the friend page still has its "แชท" button', async () => {
  await mount(1024, { name: 'friend', userId: 'u2' });
  const chat = () => [...host.querySelectorAll<HTMLButtonElement>('main button')].find((b) => b.textContent?.trim() === 'แชท');
  await vi.waitFor(() => expect(chat()).toBeDefined());
  await vi.waitFor(() => expect(host.querySelector('main h1')?.textContent).toBe('Mint'));
});

// R23: the floating panel is no modal for the shortcuts (spec 7.3's Esc order puts the Cmd/Ctrl+K box over it).
const keyOn = (target: EventTarget, init: KeyboardEventInit) => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => void target.dispatchEvent(e));
  return e;
};
const switcherInput = () => document.querySelector<HTMLInputElement>('[role="combobox"]');

it('1024 px, floating panel open: Ctrl+K opens the switcher; Esc closes the switcher only, a second Esc the panel', async () => {
  await openRoom(1024);
  await click(panelButton());
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  // happy-dom is no Mac: Ctrl+K (R24).
  const e = keyOn(document.activeElement!, { key: 'k', ctrlKey: true });
  expect(e.defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(switcherInput()).not.toBeNull());
  await vi.waitFor(() => expect(document.activeElement).toBe(switcherInput()));
  expect(panel()).not.toBeNull();

  keyOn(switcherInput()!, { key: 'Escape' });
  await vi.waitFor(() => expect(switcherInput()).toBeNull());
  expect(panel()).not.toBeNull();

  keyOn(document.activeElement ?? document.body, { key: 'Escape' });
  await vi.waitFor(() => expect(panel()).toBeNull());
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
});

it('1024 px, floating panel open: Alt+ArrowDown opens the next chat and the panel is closed', async () => {
  await openRoom(1024);
  await click(panelButton());
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  const e = keyOn(document.activeElement!, { key: 'ArrowDown', altKey: true });
  expect(e.defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(nav.route).toEqual({ name: 'room', roomId: 'r2' }));
  await vi.waitFor(() => expect(titleButton()?.textContent).toContain('Nok'));
  expect(panel()).toBeNull();
});

// F-M6: Esc closes the floating panel from anywhere in the room (spec 5.4, 7.3), after a menu or the switcher.
it('1024 px: Esc with the focus in the composer closes the floating panel, not the room; focus goes to the button', async () => {
  await openRoom(1024);
  await click(panelButton());
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  composer()!.focus();
  const e = keyOn(composer()!, { key: 'Escape' });
  expect(e.defaultPrevented).toBe(true);
  expect(panel()).toBeNull();
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
  expect(document.activeElement).toBe(panelButton());
});

it('1024 px: with the reply bar and the floating panel open, Esc closes the panel first, then (from the composer) the reply bar', async () => {
  fake.messages = [msg('r1', 5, 'u2')];
  await openRoom(1024);
  const reply = await vi.waitFor(() => {
    const el = host.querySelector<HTMLButtonElement>('button[aria-label="ตอบกลับ"]');
    expect(el).not.toBeNull();
    return el!;
  });
  await click(reply);
  const replying = () => composer()!.hasAttribute('aria-describedby');
  await vi.waitFor(() => expect(replying()).toBe(true));
  await click(panelButton());
  await vi.waitFor(() => expect(panel()).not.toBeNull());

  composer()!.focus();
  keyOn(composer()!, { key: 'Escape' });
  expect(panel()).toBeNull();
  expect(replying()).toBe(true);

  composer()!.focus();
  keyOn(composer()!, { key: 'Escape' });
  await vi.waitFor(() => expect(replying()).toBe(false));
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
});

it('1024 px: Esc while an IME is composing leaves the floating panel open', async () => {
  await openRoom(1024);
  await click(panelButton());
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  composer()!.focus();
  const e = keyOn(composer()!, { key: 'Escape', isComposing: true });
  expect(e.defaultPrevented).toBe(false);
  expect(panel()).not.toBeNull();
});

it('1024 px: with a menu open over the floating panel, Esc is the menu\'s and the panel stays', async () => {
  await openRoom(1024);
  await click(panelButton());
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  const menu = document.createElement('div');
  menu.setAttribute('role', 'menu');
  document.body.append(menu);
  keyOn(menu, { key: 'Escape' });
  expect(panel()).not.toBeNull();
  menu.remove();
  keyOn(document.body, { key: 'Escape' });
  expect(panel()).toBeNull();
});

it('docked at 1440 px, then the window shrinks to 1024 px: the now floating panel closes with Esc from anywhere', async () => {
  await openRoom(1440);
  await click(panelButton());
  await vi.waitFor(() => expect(panel()?.getAttribute('data-room-panel')).toBe('dock'));
  await resize(1024);
  await vi.waitFor(() => expect(panel()?.getAttribute('data-room-panel')).toBe('float'));
  (document.activeElement as HTMLElement | null)?.blur();
  keyOn(document.body, { key: 'Escape' });
  expect(panel()).toBeNull();
  expect(document.activeElement).toBe(panelButton());
});

it('1024 px: ค้นหาในแชท is before the panel\'s button and looks like it; the search takes the bar and leaves the chats list', async () => {
  fake.messages = [msg('r1', 5, 'u2')];
  await openRoom(1024);
  await vi.waitFor(() => expect(host.querySelector('header [aria-label="ค้นหาในแชท"]')).not.toBeNull());
  const button = host.querySelector<HTMLButtonElement>('header [aria-label="ค้นหาในแชท"]')!;
  expect(button.nextElementSibling).toBe(panelButton());
  expect(button.className).toBe(panelButton()!.className);
  await click(button);
  expect(titleButton()).toBeNull();
  expect(panelButton()).toBeNull();
  expect(document.activeElement).toBe(host.querySelector('[role="search"] input'));
  expect(listRow('Mint')).toBeDefined();
});

it('Esc during a search closes the floating panel first, then the search', async () => {
  fake.messages = [msg('r1', 5, 'u2')];
  await openRoom(1440);
  await click(panelButton());
  await vi.waitFor(() => expect(panel()?.getAttribute('data-room-panel')).toBe('dock'));
  await click(host.querySelector<HTMLButtonElement>('header [aria-label="ค้นหาในแชท"]'));
  await resize(1024);
  await vi.waitFor(() => expect(panel()?.getAttribute('data-room-panel')).toBe('float'));
  const field = () => host.querySelector<HTMLInputElement>('[role="search"] input');
  field()!.focus();
  await esc(field()!);
  expect([panel(), field() !== null]).toEqual([null, true]);
  await esc(document.activeElement ?? document.body);
  expect([field(), titleButton() !== null]).toEqual([null, true]);
});
