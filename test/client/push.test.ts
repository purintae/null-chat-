import { afterEach, describe, expect, it, vi } from 'vitest';
import { badgeCount } from '@/client/lib/roomPreview';
import { closeRoomNotifications, pushSupport, setBadge } from '@/client/push/push';
import type { RoomSummary } from '@/shared/protocol';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0) Chrome/130 Safari/537.36';

function env(o: { ua: string; touch?: number; standalone?: boolean; displayStandalone?: boolean; sw?: boolean; push?: boolean; permission?: string | null }) {
  const nav: Record<string, unknown> = { userAgent: o.ua, maxTouchPoints: o.touch ?? 0, standalone: o.standalone };
  if (o.sw !== false) nav.serviceWorker = {};
  vi.stubGlobal('navigator', nav);
  vi.stubGlobal('matchMedia', () => ({ matches: o.displayStandalone === true }));
  if (o.push !== false) vi.stubGlobal('PushManager', class {});
  else vi.stubGlobal('PushManager', undefined), delete (globalThis as { PushManager?: unknown }).PushManager;
  if (o.permission !== null) vi.stubGlobal('Notification', { permission: o.permission ?? 'default' });
  else delete (globalThis as { Notification?: unknown }).Notification;
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as { PushManager?: unknown }).PushManager;
});

describe('pushSupport', () => {
  it('is needs-install on iOS Safari outside standalone, even with no PushManager', () => {
    env({ ua: IPHONE, touch: 5, push: false, permission: null });
    expect(pushSupport()).toBe('needs-install');
  });
  it('is needs-install on iPadOS (desktop UA with touch) outside standalone', () => {
    env({ ua: MAC, touch: 5, push: false });
    expect(pushSupport()).toBe('needs-install');
  });
  it('is ok when iOS runs standalone (navigator.standalone or display-mode)', () => {
    env({ ua: IPHONE, touch: 5, standalone: true });
    expect(pushSupport()).toBe('ok');
    env({ ua: IPHONE, touch: 5, displayStandalone: true });
    expect(pushSupport()).toBe('ok');
  });
  it('is unsupported without serviceWorker, PushManager or Notification', () => {
    env({ ua: CHROME, sw: false });
    expect(pushSupport()).toBe('unsupported');
    env({ ua: CHROME, push: false });
    expect(pushSupport()).toBe('unsupported');
    env({ ua: CHROME, permission: null });
    expect(pushSupport()).toBe('unsupported');
  });
  it('is denied when permission is denied, else ok', () => {
    env({ ua: CHROME, permission: 'denied' });
    expect(pushSupport()).toBe('denied');
    env({ ua: CHROME, permission: 'granted' });
    expect(pushSupport()).toBe('ok');
    env({ ua: CHROME });
    expect(pushSupport()).toBe('ok');
  });
});

const room = (id: string, unread: number, notify: 'all' | 'none'): RoomSummary => ({ id, unread, notify }) as RoomSummary;

describe('badgeCount', () => {
  it('= sum of unread over rooms with notify=all', () => {
    expect(badgeCount([room('a', 2, 'all'), room('b', 5, 'none'), room('c', 3, 'all')], {}, 'me')).toBe(5);
    expect(badgeCount(null, {}, 'me')).toBe(0);
  });
});

describe('setBadge', () => {
  it('uses setAppBadge, clears on 0, no-op when absent', () => {
    const setAppBadge = vi.fn(() => Promise.resolve());
    const clearAppBadge = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { setAppBadge, clearAppBadge });
    setBadge(4);
    expect(setAppBadge).toHaveBeenCalledWith(4);
    setBadge(0);
    expect(clearAppBadge).toHaveBeenCalledTimes(1);
    vi.stubGlobal('navigator', {});
    expect(() => setBadge(2)).not.toThrow();
  });
  it('swallows a rejected badge call', async () => {
    vi.stubGlobal('navigator', { setAppBadge: () => Promise.reject(new Error('no')) });
    setBadge(1);
    await Promise.resolve();
  });
});

describe('closeRoomNotifications', () => {
  const note = (messageId: string | undefined) => ({ data: { messageId }, close: vi.fn() });
  function reg(notes: ReturnType<typeof note>[]) {
    const getNotifications = vi.fn(() => Promise.resolve(notes));
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: () => Promise.resolve({ getNotifications }) } });
    return getNotifications;
  }
  it('closes every notification of the room tag', async () => {
    const notes = [note('m1'), note('m2')];
    const get = reg(notes);
    await closeRoomNotifications('room-1');
    expect(get).toHaveBeenCalledWith({ tag: 'room-1' });
    expect(notes.every((n) => n.close.mock.calls.length === 1)).toBe(true);
  });
  it('closes only the matching message when given', async () => {
    const notes = [note('m1'), note('m2')];
    reg(notes);
    await closeRoomNotifications('room-1', 'm2');
    expect(notes[0]!.close).not.toHaveBeenCalled();
    expect(notes[1]!.close).toHaveBeenCalled();
  });
  it('never throws without a registration', async () => {
    vi.stubGlobal('navigator', {});
    await expect(closeRoomNotifications('r')).resolves.toBeUndefined();
  });
});
