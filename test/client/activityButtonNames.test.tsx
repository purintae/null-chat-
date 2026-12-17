import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { ActivityItem } from '@/shared/activity';

/**
 * F17: with several open requests, each answer button names whose request it answers, so a screen
 * reader's list of buttons tells them apart. The word on the button comes first (WCAG 2.5.3) and
 * stays what it was on screen.
 */
const state = vi.hoisted(() => ({ items: [] as ActivityItem[] }));

vi.mock('@/client/activity', () => ({
  useActivity: () => ({
    items: state.items,
    unseen: 0,
    seenAt: 0,
    hasMore: false,
    failed: false,
    more: 'idle',
    loadMore: async () => {},
    markSeen: () => {},
    refresh: async () => {},
    settle: () => {},
    decideLogin: () => true,
  }),
  useNow: () => Date.now(),
}));
vi.mock('@/client/nav/NavProvider', () => ({ useNav: () => ({ tab: 'activity', depth: 0, push: () => {} }) }));
vi.mock('@/client/rooms', () => ({ useRoomActions: () => ({ currentRooms: () => [], refreshRooms: async () => {} }) }));
vi.mock('@/client/ui/confirm', () => ({ useConfirm: () => async () => false }));

const { Activity } = await import('@/client/screens/Activity');

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

const now = Date.now();
const friend = (id: string, name: string): ActivityItem => ({
  id,
  kind: 'friend.request',
  createdAt: now - 60_000,
  actor: { userId: `u-${id}`, username: `${id}-aaaaaa`, profileName: name, avatarId: null, isFriend: false },
  refId: `u-${id}`,
  data: {},
  resolution: null,
  resolvedAt: null,
});
const login = (id: string, device: string): ActivityItem => ({
  id,
  kind: 'login.request',
  createdAt: now - 30_000,
  actor: null,
  refId: `req-${id}`,
  data: { deviceLabel: device, expiresAt: now + 5 * 60_000 },
  resolution: null,
  resolvedAt: null,
});

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function render(items: ActivityItem[]) {
  state.items = items;
  act(() => root.render(<Activity />));
}

/** The answer buttons of the list (not "…", not a whole-row button). */
function answerButtons(words: string[]) {
  return [...host.querySelectorAll<HTMLButtonElement>('button')].filter((b) => words.includes(b.textContent?.trim() ?? ''));
}

it('names each friend request button after the person, keeping the word on it', () => {
  render([friend('a', 'Ploy'), friend('b', 'Mook'), friend('c', 'Nat')]);
  const buttons = answerButtons(['รับ', 'ปฏิเสธ']);
  expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['รับ Ploy', 'ปฏิเสธ Ploy', 'รับ Mook', 'ปฏิเสธ Mook', 'รับ Nat', 'ปฏิเสธ Nat']);
  for (const b of buttons) {
    // Label in Name: the name starts with what the button shows.
    expect(b.getAttribute('aria-label')!.startsWith(b.textContent!.trim())).toBe(true);
    // The row's sentence still describes it.
    const described = document.getElementById(b.getAttribute('aria-describedby')!);
    expect(described?.textContent).toMatch(/ขอเป็นเพื่อน$/);
  }
});

it('names each live sign-in request button after the device', () => {
  render([login('x', 'iPhone · Safari'), login('y', 'Mac · Chrome')]);
  const names = answerButtons(['อนุญาต', 'ปฏิเสธ']).map((b) => b.getAttribute('aria-label'));
  expect(names).toEqual(['อนุญาต iPhone · Safari', 'ปฏิเสธ iPhone · Safari', 'อนุญาต Mac · Chrome', 'ปฏิเสธ Mac · Chrome']);
});

it('gives no two answer buttons the same name when people and devices are mixed', () => {
  render([friend('a', 'Ploy'), login('x', 'iPhone · Safari'), friend('b', 'Mook')]);
  const names = answerButtons(['รับ', 'ปฏิเสธ', 'อนุญาต']).map((b) => b.getAttribute('aria-label'));
  expect(names).toHaveLength(6);
  expect(new Set(names).size).toBe(names.length);
});
