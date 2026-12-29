import { describe, expect, it } from 'vitest';
import {
  activityTime,
  appendOlder,
  applySeen,
  cursorOf,
  deviceKind,
  isActionable,
  mergeFirstPage,
  outcomeKey,
  rowModel,
  seenMark,
  settledOutcomes,
  splitSections,
  withOutcomes,
  type Feed,
} from '@/client/lib/activity';
import type { ActivityActor, ActivityItem, ActivityPage } from '@/shared/activity';

const MIN = 60_000;
const NOW = new Date(2026, 11, 11, 14, 0).getTime();

const nok: ActivityActor = { userId: 'u-nok', username: 'nok-h4r7tc', profileName: 'Nok Wanida', avatarId: 'ph-nok', isFriend: false };
const ploy: ActivityActor = { userId: 'u-ploy', username: 'ploy-a8d3fz', profileName: 'Ploy Sirin', avatarId: null, isFriend: true };
const deleted: ActivityActor = { userId: 'u-gone', username: '', profileName: '', avatarId: null, isFriend: false };

const item = (id: string, createdAt: number, over: Partial<ActivityItem> = {}): ActivityItem => ({
  id,
  kind: 'friend.request',
  createdAt,
  actor: nok,
  refId: nok.userId,
  data: {},
  resolution: null,
  resolvedAt: null,
  ...over,
});
const page = (items: ActivityItem[], over: Partial<ActivityPage> = {}): ActivityPage => ({ items, seenAt: 0, unseen: 0, hasMore: false, ...over });
const feed = (items: ActivityItem[], over: Partial<Feed> = {}): Feed => ({ items, hasMore: false, seenAt: 0, unseen: 0, ...over });
const ids = (list: readonly ActivityItem[]) => list.map((i) => i.id);

const loginRequest = (id: string, createdAt: number, over: Partial<ActivityItem> = {}) =>
  item(id, createdAt, { kind: 'login.request', actor: null, refId: `req-${id}`, data: { deviceLabel: 'Mac · Chrome', expiresAt: createdAt + 5 * MIN }, ...over });

describe('mergeFirstPage', () => {
  it('takes the first page as it is when nothing was loaded', () => {
    const f = mergeFirstPage(null, page([item('b', 2), item('a', 1)], { seenAt: 1, unseen: 1, hasMore: true }));
    expect(ids(f.items)).toEqual(['b', 'a']);
    expect(f).toMatchObject({ seenAt: 1, unseen: 1, hasMore: true });
  });

  it('keeps older items loaded by scrolling under a refreshed first page, without duplicates', () => {
    const prev = feed([item('d', 40), item('c', 30), item('b', 20), item('a', 10)], { hasMore: true });
    // The first page now: one new item, and c changed (answered).
    const f = mergeFirstPage(prev, page([item('e', 50), item('d', 40), item('c', 30, { resolution: 'accepted' })], { hasMore: true }));
    expect(ids(f.items)).toEqual(['e', 'd', 'c', 'b', 'a']);
    expect(f.items[2]!.resolution).toBe('accepted');
    // The kept tail came with the old "more" (it is where scrolling continues).
    expect(f.hasMore).toBe(true);
  });

  it('drops what is not on a first page that is the whole log (pruned or gone)', () => {
    const prev = feed([item('c', 30), item('b', 20), item('a', 10)], { hasMore: true });
    const f = mergeFirstPage(prev, page([item('c', 30)], { hasMore: false }));
    expect(ids(f.items)).toEqual(['c']);
    expect(f.hasMore).toBe(false);
  });

  it('restarts from the first page when it does not reach the items held (no hidden gap)', () => {
    // Held [c, b]; since then a full page of newer items arrived and more lie between y and c.
    const prev = feed([item('c', 30), item('b', 20)], { hasMore: false });
    const f = mergeFirstPage(prev, page([item('z', 100), item('y', 90)], { hasMore: true }));
    expect(ids(f.items)).toEqual(['z', 'y']);
    expect(f.hasMore).toBe(true);
    expect(cursorOf(f.items)).toEqual({ before: 90, beforeId: 'y' });
  });

  it('keeps the tail when the first page ends exactly at the newest item held', () => {
    const prev = feed([item('c', 30), item('b', 20)], { hasMore: true });
    const f = mergeFirstPage(prev, page([item('d', 40), item('c', 30)], { hasMore: true }));
    expect(ids(f.items)).toEqual(['d', 'c', 'b']);
    expect(f.hasMore).toBe(true);
  });

  it('orders equal times by id, as the server does', () => {
    const prev = feed([item('x2', 10), item('x1', 10)], { hasMore: true });
    const f = mergeFirstPage(prev, page([item('x3', 10), item('x2', 10)], { hasMore: true }));
    expect(ids(f.items)).toEqual(['x3', 'x2', 'x1']);
  });

  it('a late answer with an older seen marker does not bring the count back', () => {
    const prev = feed([item('b', 20), item('a', 10)], { seenAt: 20, unseen: 0 });
    const f = mergeFirstPage(prev, page([item('c', 30), item('b', 20), item('a', 10)], { seenAt: 10, unseen: 2 }));
    expect(f.seenAt).toBe(20);
    expect(f.unseen).toBe(1); // only c is newer than what this device already marked
  });

  it('a newer marker from the server wins', () => {
    const prev = feed([item('a', 10)], { seenAt: 0, unseen: 1 });
    expect(mergeFirstPage(prev, page([item('a', 10)], { seenAt: 10, unseen: 0 }))).toMatchObject({ seenAt: 10, unseen: 0 });
  });
});

describe('appendOlder', () => {
  it('adds the older page after the cursor it was asked for, skipping what is already there', () => {
    const cur = feed([item('c', 30), item('b', 20)], { hasMore: true });
    const cursor = cursorOf(cur.items)!;
    expect(cursor).toEqual({ before: 20, beforeId: 'b' });
    const f = appendOlder(cur, page([item('b', 20), item('a', 10)], { hasMore: false }), cursor);
    expect(ids(f.items)).toEqual(['c', 'b', 'a']);
    expect(f.hasMore).toBe(false);
  });

  it('is dropped when a refresh changed the list under it', () => {
    const cur = feed([item('c', 30)], { hasMore: false });
    const f = appendOlder(cur, page([item('a', 10)], { hasMore: false }), { before: 20, beforeId: 'b' });
    expect(f).toBe(cur);
  });

  it('then a refresh keeps what it added', () => {
    let f = feed([item('c', 30), item('b', 20)], { hasMore: true });
    f = appendOlder(f, page([item('a', 10)], { hasMore: false }), cursorOf(f.items)!);
    f = mergeFirstPage(f, page([item('d', 40), item('c', 30)], { hasMore: true }));
    expect(ids(f.items)).toEqual(['d', 'c', 'b', 'a']);
    expect(f.hasMore).toBe(false);
  });
});

describe('seen', () => {
  it('marks seen up to the newest item’s own (server) time, only when something is newer', () => {
    expect(seenMark(null)).toBeNull();
    expect(seenMark(feed([]))).toBeNull();
    expect(seenMark(feed([item('b', 20), item('a', 10)], { seenAt: 5 }))).toBe(20);
    expect(seenMark(feed([item('b', 20), item('a', 10)], { seenAt: 20 }))).toBeNull();
  });

  it('activity.seen moves the marker forward only and recounts', () => {
    const f = feed([item('c', 30), item('b', 20), item('a', 10)], { seenAt: 10, unseen: 2 });
    expect(applySeen(f, 30)).toMatchObject({ seenAt: 30, unseen: 0 });
    // Another device marked up to b: c still counts.
    expect(applySeen(f, 20)).toMatchObject({ seenAt: 20, unseen: 1 });
    // Never backwards.
    expect(applySeen(f, 5)).toBe(f);
  });

  it('keeps the larger count when every loaded item is still unseen and more pages exist', () => {
    const f = feed([item('c', 30), item('b', 20)], { seenAt: 0, unseen: 40, hasMore: true });
    expect(applySeen(f, 1).unseen).toBe(40);
  });
});

describe('outcomes this device knows', () => {
  it('shows an open item as answered, and leaves answered ones alone', () => {
    const open = item('a', 10);
    const done = item('b', 5, { resolution: 'declined', refId: 'u-other' });
    const out = withOutcomes([open, done], { [outcomeKey('friend.request', nok.userId)]: 'blocked', [outcomeKey('friend.request', 'u-other')]: 'accepted' }, NOW);
    expect(out[0]).toMatchObject({ resolution: 'blocked', resolvedAt: NOW });
    expect(out[1]!.resolution).toBe('declined');
  });

  it('is settled once no open row is left for it (a new request later shows its buttons again)', () => {
    const outcomes = { [outcomeKey('friend.request', nok.userId)]: 'accepted' as const, [outcomeKey('login.request', 'r1')]: 'approved' as const };
    const open = item('a', 10, { refId: nok.userId });
    const login = loginRequest('l', 10, { refId: 'r1' });
    expect(settledOutcomes([open, login], outcomes)).toEqual([]);
    expect(settledOutcomes([{ ...open, resolution: 'accepted' }, login], outcomes)).toEqual(['friend.request:u-nok']);
    // Not in the list at all (answered from the dialog before its row loaded): nothing to hold.
    expect(settledOutcomes([open], outcomes)).toEqual(['login.request:r1']);
  });

  it('an earlier, answered request from the same person does not settle the open one', () => {
    const outcomes = { [outcomeKey('friend.request', nok.userId)]: 'blocked' as const };
    const earlier = item('old', 5, { resolution: 'accepted' });
    const open = item('new', 10);
    expect(settledOutcomes([open, earlier], outcomes)).toEqual([]);
    expect(withOutcomes([open, earlier], outcomes, NOW).map((i) => i.resolution)).toEqual(['blocked', 'accepted']);
  });
});

describe('splitSections', () => {
  const seenAt = 100;

  it('"ใหม่" holds what was not seen when the tab opened and what still waits for me; "ก่อนหน้า" the rest, newest first', () => {
    const items = [
      item('new', 200, { kind: 'friend.accepted', actor: ploy, refId: ploy.userId }),
      item('waiting', 50), // seen, but still an open request
      loginRequest('live', NOW - MIN), // seen at open? no: created after seenAt, but also live
      item('old2', 90, { kind: 'login.new', actor: null, refId: 's1', data: { deviceLabel: 'iPhone · Safari', method: 'password' } }),
      item('old1', 80, { resolution: 'declined' }),
    ];
    const { fresh, earlier } = splitSections(items, seenAt, NOW, new Set());
    expect(ids(fresh)).toEqual(['new', 'waiting', 'live']);
    expect(ids(earlier)).toEqual(['old2', 'old1']);
  });

  it('a seen login request that expired is no longer waiting', () => {
    const expired = loginRequest('x', 50, { data: { deviceLabel: 'Mac · Chrome', expiresAt: 60 } });
    expect(ids(splitSections([expired], seenAt, NOW, new Set()).earlier)).toEqual(['x']);
  });

  it('what was shown under "ใหม่" stays there for the visit, answered or expired', () => {
    const answered = item('a', 50, { resolution: 'accepted' });
    expect(ids(splitSections([answered], seenAt, NOW, new Set()).fresh)).toEqual([]);
    expect(ids(splitSections([answered], seenAt, NOW, new Set(['a'])).fresh)).toEqual(['a']);
  });

  it('leaves out kinds this version does not show', () => {
    const storage = item('s', 200, { kind: 'admin.storage', actor: null, refId: null });
    const { fresh, earlier } = splitSections([storage], seenAt, NOW, new Set());
    expect(fresh.length + earlier.length).toBe(0);
  });

  it('an open request from a deleted account is not waiting (it cannot be answered)', () => {
    expect(isActionable(item('a', 10, { actor: deleted, refId: deleted.userId }), NOW)).toBe(false);
    expect(isActionable(item('a', 10, { actor: null }), NOW)).toBe(false);
  });
});

describe('rowModel', () => {
  const at = NOW - 5 * MIN;

  it('friend.request: name in bold, username and time, buttons while open', () => {
    const m = rowModel(item('a', at), NOW)!;
    expect(m).toMatchObject({ lead: '', bold: 'Nok Wanida', tail: ' ขอเป็นเพื่อน', detail: 'nok-h4r7tc · 5 นาทีที่แล้ว', actions: 'friend', open: null, leading: { avatar: 'Nok Wanida', avatarId: 'ph-nok' } });
  });

  it('friend.request: an open request stays answerable from someone who is not a friend (the requester never is)', () => {
    expect(rowModel(item('a', at, { actor: { ...nok, isFriend: false } }), NOW)!.actions).toBe('friend');
  });

  it('friend.request: once answered, the outcome replaces the buttons', () => {
    expect(rowModel(item('a', at, { resolution: 'accepted' }), NOW)).toMatchObject({ actions: null, detail: 'nok-h4r7tc · 5 นาทีที่แล้ว · รับแล้ว' });
    expect(rowModel(item('a', at, { resolution: 'declined' }), NOW)!.detail).toMatch(/ · ปฏิเสธแล้ว$/);
    expect(rowModel(item('a', at, { resolution: 'blocked' }), NOW)!.detail).toMatch(/ · บล็อกแล้ว$/);
  });

  it('friend.request from a deleted account: "บัญชีที่ถูกลบ", no username, no buttons', () => {
    const m = rowModel(item('a', at, { actor: deleted, refId: deleted.userId }), NOW)!;
    expect(m).toMatchObject({ bold: 'บัญชีที่ถูกลบ', detail: '5 นาทีที่แล้ว', actions: null, open: null, leading: { avatar: '', avatarId: null } });
  });

  it('friend.accepted: tap to chat while they are a friend', () => {
    const m = rowModel(item('a', at, { kind: 'friend.accepted', actor: ploy, refId: ploy.userId }), NOW)!;
    expect(m).toMatchObject({ bold: 'Ploy Sirin', tail: ' รับคำขอเป็นเพื่อนแล้ว', detail: '5 นาทีที่แล้ว · แตะเพื่อเริ่มแชท', open: { to: 'room', userId: 'u-ploy' }, actions: null });
  });

  it('friend.accepted: no longer a friend, or the account is gone: not pressable, no hint', () => {
    const unfriended = rowModel(item('a', at, { kind: 'friend.accepted', actor: { ...ploy, isFriend: false } }), NOW)!;
    expect(unfriended).toMatchObject({ open: null, detail: '5 นาทีที่แล้ว' });
    const gone = rowModel(item('a', at, { kind: 'friend.accepted', actor: deleted }), NOW)!;
    expect(gone).toMatchObject({ open: null, bold: 'บัญชีที่ถูกลบ' });
  });

  it('login.request: live with a countdown and buttons; the device picks the icon', () => {
    const m = rowModel(loginRequest('a', NOW - 72_000), NOW)!;
    expect(m).toMatchObject({ bold: 'Mac · Chrome', tail: ' ขอเข้าบัญชีของคุณ', detail: 'เหลือ 3:48', live: true, actions: 'login', leading: { device: 'computer' } });
  });

  it('login.request: approved, denied, expired (by the server or by the clock)', () => {
    const base = loginRequest('a', at);
    expect(rowModel({ ...base, resolution: 'approved' }, NOW)).toMatchObject({ lead: 'คุณอนุญาตให้ ', bold: 'Mac · Chrome', tail: ' เข้าบัญชี', detail: '5 นาทีที่แล้ว', actions: null, live: false });
    expect(rowModel({ ...base, resolution: 'denied' }, NOW)).toMatchObject({ tail: ' ขอเข้าบัญชีของคุณ', detail: '5 นาทีที่แล้ว · ปฏิเสธแล้ว', actions: null });
    expect(rowModel({ ...base, resolution: 'expired' }, NOW)!.detail).toBe('5 นาทีที่แล้ว · หมดเวลา');
    // Unanswered, but its time is up before the server's row says so.
    expect(rowModel(base, NOW)).toMatchObject({ detail: '5 นาทีที่แล้ว · หมดเวลา', actions: null, live: false });
  });

  it('login.new: how it signed in, the hint, and a press to the devices page', () => {
    const pw = item('a', at, { kind: 'login.new', actor: null, refId: 's1', data: { deviceLabel: 'iPhone · Safari', method: 'password' } });
    expect(rowModel(pw, NOW)).toMatchObject({
      lead: 'มีการเข้าบัญชีจาก ',
      bold: 'iPhone · Safari',
      tail: ' ด้วยรหัสผ่าน',
      detail: '5 นาทีที่แล้ว · ถ้าไม่ใช่คุณ ไปออกจากระบบที่หน้าอุปกรณ์',
      open: { to: 'devices' },
      leading: { shield: true },
    });
    expect(rowModel({ ...pw, data: { deviceLabel: 'iPad · Safari', method: 'admin_code' } }, NOW)!.tail).toBe(' ด้วยโค้ดจาก admin');
  });

  it('admin.storage (plan 2) has no row yet', () => {
    expect(rowModel(item('a', at, { kind: 'admin.storage' }), NOW)).toBeNull();
  });
});

describe('rowModel: schedule.failed', () => {
  const at = NOW - 5 * MIN;
  const failed = (actor: ActivityActor) => item('a', at, { kind: 'schedule.failed', actor, refId: 'm-1', data: { roomId: 'r1' } });

  it('the row names the friend and opens the list', () => {
    const row = rowModel(failed(ploy), NOW)!;
    expect(row).toMatchObject({
      lead: 'ส่งข้อความที่ตั้งเวลาไว้ถึง ',
      bold: 'Ploy Sirin',
      tail: ' ไม่ได้',
      detail: '5 นาทีที่แล้ว · แตะเพื่อดูในรายการรอส่ง',
      actions: null,
      open: { to: 'scheduled', roomId: 'r1' },
    });
    // No longer a friend: the message is still there to copy or cancel.
    expect(rowModel(failed(nok), NOW)!.open).toEqual({ to: 'scheduled', roomId: 'r1' });
    // A kind the list shows.
    expect(splitSections([failed(ploy)], 0, NOW, new Set()).fresh).toHaveLength(1);
  });

  it('a deleted friend: no name', () => {
    const row = rowModel(failed(deleted), NOW)!;
    expect(row.lead + row.bold + row.tail).toBe('ส่งข้อความที่ตั้งเวลาไว้ไม่ได้');
    expect(row.open).toEqual({ to: 'scheduled', roomId: 'r1' });
  });
});

describe('activityTime', () => {
  it('reads as Figma 03 does', () => {
    expect(activityTime(NOW - 20_000, NOW)).toBe('เมื่อสักครู่');
    expect(activityTime(NOW + 20_000, NOW)).toBe('เมื่อสักครู่'); // a device clock behind the server's
    expect(activityTime(NOW - 5 * MIN, NOW)).toBe('5 นาทีที่แล้ว');
    expect(activityTime(NOW - 3 * 60 * MIN, NOW)).toBe('3 ชั่วโมงที่แล้ว');
    expect(activityTime(new Date(2026, 11, 10, 23, 30).getTime(), NOW)).toBe('เมื่อวาน');
    expect(activityTime(new Date(2026, 11, 9, 9, 0).getTime(), NOW)).toBe('2 วันก่อน');
    expect(activityTime(new Date(2026, 11, 1, 9, 0).getTime(), NOW)).toBe(new Date(2026, 11, 1).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }));
  });
});

describe('deviceKind', () => {
  it('maps the server’s labels to an icon', () => {
    expect(deviceKind('iPhone · Safari')).toBe('phone');
    expect(deviceKind('Android · Chrome')).toBe('phone');
    expect(deviceKind('iPad · Safari')).toBe('tablet');
    expect(deviceKind('Mac · Chrome')).toBe('computer');
    expect(deviceKind('Unknown device')).toBe('computer');
  });
});
