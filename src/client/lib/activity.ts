import type { ActivityItem, ActivityKind, ActivityPage, ActivityResolution } from '@/shared/activity';
import { countdown, listTime } from './format';
import { dayKey } from './timeline';

/**
 * The activity list as this device holds it (spec 9): newest first, in the server's order
 * (created_at, then id, both descending), with the seen marker and the tab's count.
 */
export interface Feed {
  items: ActivityItem[];
  hasMore: boolean;
  seenAt: number;
  unseen: number;
}

/** Where the next older page starts: the last item's time and id (the server's compound cursor). */
export interface Cursor {
  before: number;
  beforeId: string;
}

/** True when `a` comes after the cursor in the list's order (older, or as old with a smaller id). */
function olderThan(a: ActivityItem, c: Cursor): boolean {
  return a.createdAt < c.before || (a.createdAt === c.before && a.id < c.beforeId);
}

export function cursorOf(items: readonly ActivityItem[]): Cursor | null {
  const last = items.at(-1);
  return last ? { before: last.createdAt, beforeId: last.id } : null;
}

/** Loaded items newer than the marker. Exact while every unseen item is loaded (they are the newest). */
function countAfter(items: readonly ActivityItem[], seenAt: number): number {
  return items.filter((i) => i.createdAt > seenAt).length;
}

/**
 * The marker moved to `seenAt` (this device opened the tab, or `activity.seen` from any device).
 * It only moves forward. The count is what is still newer than it among the loaded items; only
 * when every loaded item is newer and more pages exist can it be larger, and then the old count
 * stands.
 */
export function applySeen(feed: Feed, seenAt: number): Feed {
  const at = Math.max(feed.seenAt, seenAt);
  if (at === feed.seenAt) return feed;
  const n = countAfter(feed.items, at);
  // Every loaded item still newer and more pages: the true count lies between n and the old count.
  const unseen = n === feed.items.length && feed.hasMore ? Math.max(n, feed.unseen) : n;
  return { ...feed, seenAt: at, unseen };
}

/** A page's marker and count, unless this device already knows a later marker (an old answer landing late). */
function withSeen(feed: Feed, page: ActivityPage): Feed {
  if (page.seenAt >= feed.seenAt) return { ...feed, seenAt: page.seenAt, unseen: page.unseen };
  return applySeen({ ...feed, seenAt: page.seenAt, unseen: page.unseen }, feed.seenAt);
}

/**
 * The first page came back (on open, `activity.changed`, a reconnect). It replaces what it covers;
 * older items loaded by scrolling stay under it, so a refresh never shortens the list the user is
 * reading. When the first page is the whole log (`hasMore` false), anything older is gone.
 * The old items stay only when the first page reaches down to them: after a long sleep a full page
 * of new items can end above the newest one held, and joining the two would hide what lies between
 * (scrolling would carry on from the old tail). Then the list restarts from the first page.
 */
export function mergeFirstPage(prev: Feed | null, page: ActivityPage): Feed {
  const fresh = page.items;
  if (!prev) return { items: fresh, hasMore: page.hasMore, seenAt: page.seenAt, unseen: page.unseen };
  const edge = cursorOf(fresh);
  const top = prev.items[0];
  const reaches = !!edge && !!top && !olderThan(top, edge);
  const ids = new Set(fresh.map((i) => i.id));
  const tail = page.hasMore && edge && reaches ? prev.items.filter((i) => !ids.has(i.id) && olderThan(i, edge)) : [];
  const merged: Feed = {
    ...prev,
    items: tail.length ? [...fresh, ...tail] : fresh,
    hasMore: tail.length ? prev.hasMore : page.hasMore,
  };
  return withSeen(merged, page);
}

/**
 * An older page came back for `cursor`. If the list changed under it (a refresh replaced the tail),
 * it no longer joins where it was asked for, and is dropped: scrolling asks again.
 */
export function appendOlder(feed: Feed, page: ActivityPage, cursor: Cursor): Feed {
  const now = cursorOf(feed.items);
  if (!now || now.before !== cursor.before || now.beforeId !== cursor.beforeId) return feed;
  const ids = new Set(feed.items.map((i) => i.id));
  const older = page.items.filter((i) => !ids.has(i.id) && olderThan(i, cursor));
  return withSeen({ ...feed, items: [...feed.items, ...older], hasMore: page.hasMore }, page);
}

/**
 * What to send as "seen up to" when the tab opens: the newest item's own time (server time), so a
 * device clock that runs fast or slow cannot hide later items or leave these unseen. Null when
 * nothing loaded is newer than the marker.
 */
export function seenMark(feed: Feed | null): number | null {
  if (!feed) return null;
  let newest = 0;
  for (const i of feed.items) if (i.createdAt > newest) newest = i.createdAt;
  return newest > feed.seenAt ? newest : null;
}

// ---- local outcomes ----------------------------------------------------------------------------

/** One open item per kind and ref (the server keeps at most one unresolved row per pair). */
export const outcomeKey = (kind: ActivityKind, refId: string | null): string => `${kind}:${refId ?? ''}`;

/**
 * Outcomes this device already knows: a request it just answered (the server's row catches up
 * with `activity.changed`), or a block on someone who had blocked me first, which the server
 * accepts without touching its row (so the row never says so). Only an open item takes one.
 */
export function withOutcomes(items: readonly ActivityItem[], outcomes: Readonly<Record<string, ActivityResolution>>, now: number): ActivityItem[] {
  if (Object.keys(outcomes).length === 0) return items as ActivityItem[];
  return items.map((i) => {
    if (i.resolution !== null) return i;
    const r = outcomes[outcomeKey(i.kind, i.refId)];
    return r ? { ...i, resolution: r, resolvedAt: now } : i;
  });
}

/**
 * Outcomes no longer needed: no open row is left for their key (the server's row caught up, or it
 * is not in the list). An older, answered row with the same key (an earlier request from the same
 * person) does not count, so the open one keeps its outcome until its own row changes.
 */
export function settledOutcomes(items: readonly ActivityItem[], outcomes: Readonly<Record<string, ActivityResolution>>): string[] {
  const open = new Set(items.filter((i) => i.resolution === null).map((i) => outcomeKey(i.kind, i.refId)));
  return Object.keys(outcomes).filter((k) => !open.has(k));
}

// ---- sections and rows ---------------------------------------------------------------------------

const SHOWN: ReadonlySet<ActivityKind> = new Set(['message.reaction', 'friend.request', 'friend.accepted', 'login.request', 'login.new', 'schedule.failed']);

/** A deleted account has no username (and an item may name no one). */
const gone = (i: ActivityItem) => !i.actor || i.actor.username === '';

/** A login request still waiting for an answer. */
export function isLiveLogin(i: ActivityItem, now: number): boolean {
  return i.kind === 'login.request' && i.resolution === null && (i.data.expiresAt ?? 0) > now;
}

/**
 * Still waiting for me: an open friend request from an account that exists (the requester is not a
 * friend yet, so it stays open even though they are not one), or a live login request.
 */
export function isActionable(i: ActivityItem, now: number): boolean {
  if (i.kind === 'friend.request') return i.resolution === null && !gone(i);
  return isLiveLogin(i, now);
}

/**
 * "ใหม่" and "ก่อนหน้า" (spec 9.1). New: not seen when the tab opened (`seenAtAtOpen`, frozen for the
 * visit), or still waiting for me. `sticky` holds what was already shown under "ใหม่" during this
 * visit, so an item answered or expired on screen stays where it is until the user leaves the tab.
 * Both keep the server's order, newest first. Kinds this version does not show are left out.
 */
export function splitSections(items: readonly ActivityItem[], seenAtAtOpen: number, now: number, sticky: ReadonlySet<string>): { fresh: ActivityItem[]; earlier: ActivityItem[] } {
  const fresh: ActivityItem[] = [];
  const earlier: ActivityItem[] = [];
  for (const i of items) {
    if (!SHOWN.has(i.kind)) continue;
    (i.createdAt > seenAtAtOpen || isActionable(i, now) || sticky.has(i.id) ? fresh : earlier).push(i);
  }
  return { fresh, earlier };
}

/** When it happened, as a person says it (Figma 03): "5 นาทีที่แล้ว", "เมื่อวาน", "2 วันก่อน", then the date. */
export function activityTime(ts: number, now: number): string {
  const days = Math.round((startOfDay(now) - startOfDay(ts)) / 86_400_000);
  // Today (or a moment "ahead" when this device's clock is behind the server's).
  if (dayKey(ts) === dayKey(now) || days <= 0) {
    const minutes = Math.floor((now - ts) / 60_000);
    if (minutes < 1) return 'เมื่อสักครู่';
    if (minutes < 60) return `${minutes} นาทีที่แล้ว`;
    return `${Math.floor(minutes / 60)} ชั่วโมงที่แล้ว`;
  }
  if (days === 1) return 'เมื่อวาน';
  if (days < 7) return `${days} วันก่อน`;
  return listTime(ts, now);
}

function startOfDay(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export type DeviceKind = 'phone' | 'tablet' | 'computer';

/** The server's labels: "iPhone · Safari", "iPad · Chrome", "Mac · Chrome", "Unknown device". */
export function deviceKind(label: string): DeviceKind {
  if (/^(iPhone|Android)\b/.test(label)) return 'phone';
  if (/^iPad\b/.test(label)) return 'tablet';
  return 'computer';
}

/** `avatar` is the name its initial comes from, `avatarId` the photo (both empty for a deleted account). */
export type RowLeading = { avatar: string; avatarId: string | null } | { device: DeviceKind } | { shield: true };
export type RowOpen = { to: 'message'; roomId: string; messageId: string } | { to: 'room'; userId: string } | { to: 'devices' } | { to: 'scheduled'; roomId: string };

/**
 * One row of the activity list (spec 9.1's table). The sentence is `lead` + `bold` (the name or the
 * device, in Bold) + `tail`; `detail` is the 13 px line under it. `actions`: the buttons it shows
 * (open friend request: รับ / ปฏิเสธ / … บล็อก; live login request: อนุญาต / ปฏิเสธ). `open`: where a
 * press on the whole row goes; null when it is not pressable.
 * Someone who is no longer a friend, or whose account is gone, gets no buttons and no press, but an
 * open friend request stays answerable (the requester is not a friend yet), unless the account is gone.
 */
export interface RowModel {
  leading: RowLeading;
  lead: string;
  bold: string;
  tail: string;
  detail: string;
  /** The detail line counts down every second. */
  live: boolean;
  actions: 'friend' | 'login' | null;
  open: RowOpen | null;
}

const NO_NAME = 'บัญชีที่ถูกลบ';
const NO_DEVICE = 'อุปกรณ์ใหม่';

export function personName(i: ActivityItem): string {
  return gone(i) ? NO_NAME : i.actor!.profileName;
}

export function deviceName(i: ActivityItem): string {
  return i.data.deviceLabel || NO_DEVICE;
}

const FRIEND_OUTCOME: Partial<Record<ActivityResolution, string>> = { accepted: 'รับแล้ว', declined: 'ปฏิเสธแล้ว', blocked: 'บล็อกแล้ว' };

export function rowModel(i: ActivityItem, now: number): RowModel | null {
  const when = activityTime(i.createdAt, now);
  const line = (...parts: (string | false | undefined)[]) => parts.filter((p): p is string => !!p).join(' · ');
  switch (i.kind) {
    case 'message.reaction': {
      const name = personName(i);
      const { roomId, reactions } = i.data;
      if (!roomId || !i.refId || !reactions?.length) return null;
      return {
        leading: { avatar: name, avatarId: i.actor?.avatarId ?? null },
        lead: '', bold: name, tail: ' ส่งรีแอคชันให้ข้อความของคุณ',
        detail: line(Array.from(new Set(reactions.map(r => r.emoji))).join(' '), when),
        live: false, actions: null,
        open: { to: 'message', roomId, messageId: i.refId },
      };
    }
    case 'friend.request': {
      const name = personName(i);
      const outcome = i.resolution ? FRIEND_OUTCOME[i.resolution] : undefined;
      return {
        leading: { avatar: gone(i) ? '' : name, avatarId: gone(i) ? null : i.actor!.avatarId },
        lead: '',
        bold: name,
        tail: ' ขอเป็นเพื่อน',
        detail: line(!gone(i) && i.actor!.username, when, outcome),
        live: false,
        actions: isActionable(i, now) ? 'friend' : null,
        open: null,
      };
    }
    case 'friend.accepted': {
      const name = personName(i);
      const open = !gone(i) && i.actor!.isFriend;
      return {
        leading: { avatar: gone(i) ? '' : name, avatarId: gone(i) ? null : i.actor!.avatarId },
        lead: '',
        bold: name,
        tail: ' รับคำขอเป็นเพื่อนแล้ว',
        detail: line(when, open && 'แตะเพื่อเริ่มแชท'),
        live: false,
        actions: null,
        open: open ? { to: 'room', userId: i.actor!.userId } : null,
      };
    }
    case 'login.request': {
      const device = deviceName(i);
      const leading = { device: deviceKind(device) };
      if (i.resolution === 'approved') {
        return { leading, lead: 'คุณอนุญาตให้ ', bold: device, tail: ' เข้าบัญชี', detail: when, live: false, actions: null, open: null };
      }
      const live = isLiveLogin(i, now);
      return {
        leading,
        lead: '',
        bold: device,
        tail: ' ขอเข้าบัญชีของคุณ',
        detail: live ? `เหลือ ${countdown((i.data.expiresAt ?? now) - now)}` : line(when, i.resolution === 'denied' ? 'ปฏิเสธแล้ว' : 'หมดเวลา'),
        live,
        actions: live ? 'login' : null,
        open: null,
      };
    }
    case 'login.new': {
      const how = i.data.method === 'admin_code' ? ' ด้วยโค้ดจาก admin' : i.data.method === 'password' ? ' ด้วยรหัสผ่าน' : '';
      return {
        leading: { shield: true },
        lead: 'มีการเข้าบัญชีจาก ',
        bold: deviceName(i),
        tail: how,
        detail: line(when, 'ถ้าไม่ใช่คุณ ไปออกจากระบบที่หน้าอุปกรณ์'),
        live: false,
        actions: null,
        open: { to: 'devices' },
      };
    }
    case 'schedule.failed': {
      const { roomId } = i.data;
      if (!roomId) return null;
      const unnamed = gone(i);
      return {
        leading: { avatar: unnamed ? '' : personName(i), avatarId: unnamed ? null : i.actor!.avatarId },
        // The same words whatever the reason: they must not tell of a block. A press works without a friendship:
        // the message is still there to copy or cancel.
        lead: unnamed ? 'ส่งข้อความที่ตั้งเวลาไว้ไม่ได้' : 'ส่งข้อความที่ตั้งเวลาไว้ถึง ',
        bold: unnamed ? '' : personName(i),
        tail: unnamed ? '' : ' ไม่ได้',
        detail: line(when, 'แตะเพื่อดูในรายการรอส่ง'),
        live: false,
        actions: null,
        open: { to: 'scheduled', roomId },
      };
    }
    default:
      return null;
  }
}
