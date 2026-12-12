import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lastStatusId, messageStatus, peerCursors, statusText } from '@/client/lib/messageStatus';
import { GROUP_GAP_MS, buildTimeline, dateLabel, firstUnreadSeq } from '@/client/lib/timeline';
import { previewText, roomPreview } from '@/client/lib/roomPreview';
import { albumLayout, albumAspect, bubbleBox, formatBytes, formatDuration, fileTypeLabel, gbText, messageSnippet, progressText, refusalToasts, storageFigures } from '@/client/lib/media';
import { canSubmit } from '@/client/lib/room';
import type { Attachment } from '@/shared/files';
import { addPending, applyEvents, emptyRoom } from '@/client/store';
import type { RoomSummary } from '@/shared/protocol';
import { createMaxBatcher, createThrottle, resendFrames } from '@/client/lib/rate';
import { peerDisplayName } from '@/client/copy';

describe('messageStatus', () => {
  const peer = { lastReadSeq: 5, lastDeliveredSeq: 8 };
  it('local state wins', () => {
    expect(messageStatus({ status: 'sending', seq: 0, deletedAt: null }, peer)).toBe('sending');
    expect(messageStatus({ status: 'failed', seq: 0, deletedAt: null }, peer)).toBe('failed');
  });
  it('compares seq with the peer cursors', () => {
    expect(messageStatus({ status: 'sent', seq: 5, deletedAt: null }, peer)).toBe('read');
    expect(messageStatus({ status: 'sent', seq: 6, deletedAt: null }, peer)).toBe('delivered');
    expect(messageStatus({ status: 'sent', seq: 8, deletedAt: null }, peer)).toBe('delivered');
    expect(messageStatus({ status: 'sent', seq: 9, deletedAt: null }, peer)).toBe('sent');
  });
  it('an unsent (tombstoned) message shows no status', () => {
    expect(messageStatus({ status: 'sent', seq: 5, deletedAt: 123 }, peer)).toBeNull();
  });
  it('uses the exact Thai strings', () => {
    expect([statusText.sending, statusText.sent, statusText.delivered, statusText.read]).toEqual([
      'กำลังส่ง',
      'ส่งแล้ว',
      'ถึงแล้ว',
      'อ่านแล้ว',
    ]);
  });
  it('peerCursors ignores me and is zero without peers', () => {
    expect(peerCursors({ me: { lastReadSeq: 9, lastDeliveredSeq: 9 } }, 'me')).toEqual({ lastReadSeq: 0, lastDeliveredSeq: 0 });
    expect(
      peerCursors({ me: { lastReadSeq: 9, lastDeliveredSeq: 9 }, u2: { lastReadSeq: 2, lastDeliveredSeq: 4 } }, 'me'),
    ).toEqual({ lastReadSeq: 2, lastDeliveredSeq: 4 });
  });
});

describe('timeline', () => {
  const at = (y: number, mo: number, d: number, h = 12) => new Date(y, mo - 1, d, h).getTime();
  const now = at(2026, 12, 11);
  const row = (id: string, seq: number, createdAt: number, senderId = 'u2') => ({
    id,
    seq,
    senderId,
    createdAt,
    status: 'sent' as const,
  });

  it('labels today and yesterday', () => {
    expect(dateLabel(at(2026, 12, 11, 1), now)).toBe('วันนี้');
    expect(dateLabel(at(2026, 12, 10, 23), now)).toBe('เมื่อวาน');
    expect(dateLabel(at(2026, 12, 1), now)).not.toBe('วันนี้');
  });

  it('inserts one date separator per day', () => {
    const items = buildTimeline(
      [row('a', 1, at(2026, 12, 10)), row('b', 2, at(2026, 12, 10, 18)), row('c', 3, at(2026, 12, 11))],
      { now, firstUnreadSeq: null },
    );
    expect(items.map((i) => i.kind)).toEqual(['date', 'message', 'message', 'date', 'message']);
    expect(items[0]).toMatchObject({ label: 'เมื่อวาน' });
    expect(items[3]).toMatchObject({ label: 'วันนี้' });
  });

  it('puts the unread divider before the first unread message only', () => {
    const msgs = [row('a', 1, now), row('b', 2, now), row('c', 3, now)];
    const items = buildTimeline(msgs, { now, firstUnreadSeq: 2 });
    expect(items.map((i) => i.kind)).toEqual(['date', 'message', 'unread', 'message', 'message']);
    expect(buildTimeline(msgs, { now, firstUnreadSeq: null }).some((i) => i.kind === 'unread')).toBe(false);
  });

  it('firstUnreadSeq skips my messages, read ones and unconfirmed ones', () => {
    const msgs = [
      row('a', 1, now),
      row('b', 2, now, 'me'),
      row('c', 3, now),
      { ...row('d', 0, now), status: 'sending' as unknown as 'sent' },
      row('e', 4, now),
    ];
    expect(firstUnreadSeq(msgs, 'me', 1)).toBe(3);
    expect(firstUnreadSeq(msgs, 'me', 4)).toBeNull();
    expect(firstUnreadSeq([], 'me', 0)).toBeNull();
  });
});

describe('timeline groupStart', () => {
  const day = new Date(2026, 11, 11, 12, 0).getTime();
  const now = day;
  const row = (id: string, seq: number, createdAt: number, senderId = 'u2') => ({
    id, seq, senderId, createdAt, status: 'sent' as const,
  });
  const starts = (items: ReturnType<typeof buildTimeline>) =>
    items.filter((i) => i.kind === 'message').map((i) => (i as { groupStart: boolean }).groupStart);

  it('exports a 5 minute gap', () => expect(GROUP_GAP_MS).toBe(300000));
  it('same sender within 4 min continues the group, 6 min starts a new one', () => {
    const items = buildTimeline(
      [row('a', 1, day), row('b', 2, day + 4 * 60_000), row('c', 3, day + 4 * 60_000 + 6 * 60_000)],
      { now, firstUnreadSeq: null },
    );
    expect(starts(items)).toEqual([true, false, true]);
  });
  it('exactly the gap stays grouped, one ms more starts a new group', () => {
    const items = buildTimeline(
      [row('a', 1, day), row('b', 2, day + GROUP_GAP_MS), row('c', 3, day + 2 * GROUP_GAP_MS + 1)],
      { now, firstUnreadSeq: null },
    );
    expect(starts(items)).toEqual([true, false, true]);
  });
  it('a different sender starts a group', () => {
    const items = buildTimeline([row('a', 1, day), row('b', 2, day + 1000, 'me')], { now, firstUnreadSeq: null });
    expect(starts(items)).toEqual([true, true]);
  });
  it('the first message after a date separator starts a group', () => {
    const items = buildTimeline([row('a', 1, day - 86_400_000 + 60_000), row('b', 2, day)], { now, firstUnreadSeq: null });
    expect(starts(items)).toEqual([true, true]);
  });
  it('the first message after the unread divider starts a group', () => {
    const items = buildTimeline([row('a', 1, day), row('b', 2, day + 1000)], { now, firstUnreadSeq: 2 });
    expect(starts(items)).toEqual([true, true]);
  });
});

describe('lastStatusId', () => {
  const m = (id: string, senderId: string, deletedAt: number | null = null) => ({ id, senderId, deletedAt });
  it('is the latest of my messages that is not unsent', () => {
    expect(lastStatusId([m('a', 'me'), m('b', 'me'), m('c', 'u2'), m('d', 'me', 5)], 'me')).toBe('b');
  });
  it('is null when I have none', () => {
    expect(lastStatusId([m('a', 'u2'), m('b', 'me', 1)], 'me')).toBeNull();
    expect(lastStatusId([], 'me')).toBeNull();
  });
});

describe('rate helpers', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('typing throttle allows one call per 3 s', () => {
    const t = createThrottle(3000);
    expect(t()).toBe(true);
    vi.advanceTimersByTime(2999);
    expect(t()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(t()).toBe(true);
  });

  it('batcher flushes at once when idle, then at most once a second with the max value', () => {
    const flush = vi.fn();
    const b = createMaxBatcher(1000, flush);
    b.push(3);
    expect(flush).toHaveBeenCalledWith(3);
    b.push(4);
    b.push(7);
    b.push(5);
    expect(flush).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(999);
    expect(flush).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(flush).toHaveBeenCalledTimes(2);
    expect(flush).toHaveBeenLastCalledWith(7);
  });

  it('cancel drops the pending value', () => {
    const flush = vi.fn();
    const b = createMaxBatcher(1000, flush);
    b.push(1);
    b.push(2);
    b.cancel();
    vi.advanceTimersByTime(2000);
    expect(flush).toHaveBeenCalledTimes(1);
  });
});

describe('roomPreview', () => {
  const summary = { id: 'r1', unread: 4, lastMessage: null } as unknown as RoomSummary;
  const msg = (id: string, seq: number, senderId: string) => ({
    id, roomId: 'r1', seq, senderId, type: 'text' as const, text: id, entities: [], attachmentIds: [], attachments: [],
    replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: seq, editedAt: null, deletedAt: null,
  });
  it('uses the summary for a room that is not loaded', () => {
    expect(roomPreview(summary, undefined, 'me').unread).toBe(4);
  });
  it('derives unread from a loaded room and drops it once I have read', () => {
    let s = applyEvents(emptyRoom(), [
      { cursor: 1, kind: 'message.created', message: msg('a', 1, 'u2') },
      { cursor: 2, kind: 'message.created', message: msg('b', 2, 'me') },
      { cursor: 3, kind: 'message.created', message: msg('c', 3, 'u2') },
    ]);
    s = addPending(s, { id: 'p', roomId: 'r1', senderId: 'me', text: 'hi' });
    const before = roomPreview(summary, s, 'me');
    expect(before.unread).toBe(2);
    expect(before.lastMessage?.text).toBe('hi');
    s = applyEvents(s, [{ cursor: 4, kind: 'member.read', userId: 'me', seq: 3 }]);
    expect(roomPreview(summary, s, 'me').unread).toBe(0);
  });
});

describe('resendFrames', () => {
  it('re-sends read for every room, not just the open one, plus delivered', () => {
    expect(resendFrames({ a: 5, b: 2 }, { a: 4, c: 9 })).toEqual([
      { t: 'delivered', roomId: 'a', seq: 5 },
      { t: 'delivered', roomId: 'b', seq: 2 },
      { t: 'read', roomId: 'a', seq: 4 },
      { t: 'read', roomId: 'c', seq: 9 },
    ]);
  });
  it('sends nothing when empty', () => {
    expect(resendFrames({}, {})).toEqual([]);
  });
});

describe('peerDisplayName', () => {
  it('shows the profile name, or "บัญชีที่ถูกลบ" for a deleted account (no user row)', () => {
    const peer = { userId: 'u2', username: 'bob-abcdef', profileName: 'Bob', avatarId: null, online: false, roomId: 'r1' };
    expect(peerDisplayName(peer)).toBe('Bob');
    expect(peerDisplayName({ ...peer, username: '', profileName: '' })).toBe('บัญชีที่ถูกลบ');
  });
});

describe('albumLayout', () => {
  it('one picture is one cell', () => expect(albumLayout(1)).toEqual({ cols: 1, rows: 1, spans: [1] }));
  it('two sit side by side', () => expect(albumLayout(2)).toEqual({ cols: 2, rows: 1, spans: [1, 1] }));
  it('three: the first runs the full height, two stack beside it', () =>
    expect(albumLayout(3)).toEqual({ cols: 2, rows: 2, spans: [2, 1, 1] }));
  it('four make a 2x2', () => expect(albumLayout(4)).toEqual({ cols: 2, rows: 2, spans: [1, 1, 1, 1] }));
  it('five to ten still show four cells (the last carries "+N")', () => {
    for (let n = 5; n <= 10; n++) expect(albumLayout(n)).toEqual({ cols: 2, rows: 2, spans: [1, 1, 1, 1] });
  });
  it('none is an empty grid', () => expect(albumLayout(0)).toEqual({ cols: 0, rows: 0, spans: [] }));
  it('every grid fits its spans', () => {
    for (let n = 1; n <= 10; n++) {
      const l = albumLayout(n);
      expect(l.spans.length).toBe(Math.min(n, 4));
      expect(l.spans.every((s) => s >= 1 && s <= l.rows)).toBe(true);
    }
  });
  it('has an aspect for each count', () => {
    expect([1, 2, 3, 4, 9].map(albumAspect)).toEqual([1, 1.5, 1.2, 1, 1]);
  });
});

describe('bubbleBox', () => {
  const pic = (width: number | null, height: number | null): Attachment => ({
    id: 'a', kind: 'image', mime: 'image/jpeg', size: 1, name: null, width, height, durationMs: null, placeholder: null, hasThumb: true,
  });
  it('a 3:4 portrait at 262 is 262 x 349', () => expect(bubbleBox(pic(1536, 2048), 262)).toEqual({ w: 262, h: 349 }));
  it('a 4:3 landscape at 262 is 262 x 197', () => expect(bubbleBox(pic(2048, 1536), 262)).toEqual({ w: 262, h: 197 }));
  it('never taller than 1.5 times its width', () => {
    const box = bubbleBox(pic(100, 1000), 262);
    expect(box.w).toBe(262);
    expect(box.h).toBeLessThanOrEqual(262 * 1.5);
  });
  it('never flatter than half its width', () => expect(bubbleBox(pic(3000, 100), 262).h).toBe(131));
  it('without a size it reserves a 4:3 landscape', () => expect(bubbleBox(pic(null, null), 262)).toEqual({ w: 262, h: 197 }));
});

describe('file wording', () => {
  it('sizes in decimal units, one decimal up to 100', () => {
    expect([512, 2_400_000, 48_100_000, 182_000_000, 8_300_000_000].map(formatBytes)).toEqual(['512 B', '2.4 MB', '48.1 MB', '182 MB', '8.3 GB']);
  });
  it('a duration as m:ss', () => expect([42_000, 65_000, 0].map(formatDuration)).toEqual(['0:42', '1:05', '0:00']));
  it('the type label comes from the extension, else the mime', () => {
    expect(fileTypeLabel('สรุป.pdf', 'application/pdf')).toBe('PDF');
    expect(fileTypeLabel(null, 'image/heic')).toBe('HEIC');
    expect(fileTypeLabel('x', 'application/octet-stream')).toBe('ไฟล์');
  });
});

describe('attachment preview line', () => {
  const att = (kind: 'image' | 'video' | 'file', name: string | null = null) => ({
    id: Math.random().toString(), kind, mime: '', size: 1, name, width: null, height: null, durationMs: null, placeholder: null, hasThumb: false,
  });
  const base = { text: null, senderId: 'u2', deletedAt: null, createdAt: 1, attachments: [] as ReturnType<typeof att>[] };
  it('three pictures', () => expect(previewText({ ...base, attachments: [att('image'), att('image'), att('image')] }, 'me')).toBe('รูป 3 รูป'));
  it('one picture, one video', () => {
    expect(previewText({ ...base, attachments: [att('image')] }, 'me')).toBe('รูป');
    expect(previewText({ ...base, attachments: [att('video')] }, 'me')).toBe('วิดีโอ');
  });
  it('a file shows its name', () => expect(previewText({ ...base, attachments: [att('file', 'สรุปงาน.pdf')] }, 'me')).toBe('ไฟล์: สรุปงาน.pdf'));
  it('my own gets "คุณ: "', () => expect(previewText({ ...base, senderId: 'me', attachments: [att('image'), att('image'), att('image')] }, 'me')).toBe('คุณ: รูป 3 รูป'));
  it('the caption wins over the phrase', () => expect(previewText({ ...base, text: 'ดูนี่', attachments: [att('image')] }, 'me')).toBe('ดูนี่'));
  it('an unsent one still says so', () => expect(previewText({ ...base, deletedAt: 5, attachments: [] }, 'me')).toBe('ยกเลิกข้อความแล้ว'));
  it('a pending message shows its local files', () => {
    const local = { localId: 'l', kind: 'image' as const, mime: '', size: 1, name: null, width: null, height: null, durationMs: null, placeholder: null, previewUrl: null };
    expect(previewText({ ...base, senderId: 'me', text: '', localAttachments: [local, local] }, 'me')).toBe('คุณ: รูป 2 รูป');
  });
  it('roomPreview carries the attachments of the last message', () => {
    const s = { id: 'r1', unread: 0, lastMessage: { ...msgFor(), attachments: [att('image')] } } as unknown as RoomSummary;
    expect(previewText(roomPreview(s, undefined, 'me').lastMessage, 'me')).toBe('รูป');
  });
});
function msgFor() {
  return { id: 'm', roomId: 'r1', seq: 1, senderId: 'u2', type: 'attachment', text: '', entities: [], attachmentIds: [], replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: 1, editedAt: null, deletedAt: null };
}

describe('refusal toasts', () => {
  it('one big file: Figma wording', () =>
    expect(refusalToasts([{ name: 'วิดีโอร้าน-เต็ม.mov', size: 182_000_000, reason: 'too_big' }])).toEqual([
      { id: 'refused:too_big', title: 'ไฟล์ใหญ่เกิน 100 MB', description: 'วิดีโอร้าน-เต็ม.mov (182 MB) ไม่ได้แนบไป' },
    ]));
  it('several big files make one toast with a count', () =>
    expect(refusalToasts([{ name: 'a.mov', size: 150_000_000, reason: 'too_big' }, { name: 'b.mov', size: 120_000_000, reason: 'too_big' }])[0]!.description).toBe(
      'a.mov (150 MB) และอีก 1 ไฟล์ ไม่ได้แนบไป',
    ));
  it('an empty file has its own toast; no refusals no toast', () => {
    expect(refusalToasts([{ name: null, size: 0, reason: 'empty' }])).toEqual([{ id: 'refused:empty', title: 'ไฟล์ว่างเปล่า', description: 'ไฟล์ ไม่ได้แนบไป' }]);
    expect(refusalToasts([])).toEqual([]);
  });
});

describe('storage card', () => {
  const lim = { warnBytes: 8_000_000_000, blockBytes: 9_500_000_000 };
  it('says GB with one decimal and no trailing zero', () => expect([8_300_000_000, 8_000_000_000, 9_500_000_000, 200_000_000].map(gbText)).toEqual(['8.3 GB', '8 GB', '9.5 GB', '200 MB']));
  it('puts the marks at 8 and 9.5 of the 10 GB bar', () => {
    const f = storageFigures({ usedBytes: 8_300_000_000, ...lim });
    expect(f.fill).toBeCloseTo(0.83);
    expect(f.warnAt).toBeCloseTo(0.8);
    expect(f.blockAt).toBeCloseTo(0.95);
    expect(f.level).toBe('warn');
    expect(gbText(f.leftBytes)).toBe('1.2 GB');
  });
  it('is ok below the warning and full at the block', () => {
    expect(storageFigures({ usedBytes: 1, ...lim }).level).toBe('ok');
    expect(storageFigures({ usedBytes: 9_500_000_000, ...lim })).toMatchObject({ level: 'full', leftBytes: 0 });
  });
  it('a limit above the quota stretches the bar so the marks stay on it', () =>
    expect(storageFigures({ usedBytes: 1, warnBytes: 1, blockBytes: 20_000_000_000 }).blockAt).toBe(1));
  it('upload progress shares its unit', () => {
    expect(progressText(7_600_000, 18_200_000)).toBe('7.6 / 18.2 MB');
    expect(progressText(900_000, 18_200_000)).toBe('900 KB / 18.2 MB');
  });
});

describe('composer with files', () => {
  const ok = { offline: false, waiting: false };
  it('files alone can be sent; a long caption or a tray still preparing cannot', () => {
    expect(canSubmit({ text: '', files: 2, ...ok })).toBe(true);
    expect(canSubmit({ text: '', files: 0, ...ok })).toBe(false);
    expect(canSubmit({ text: 'x'.repeat(10_000), files: 2, ...ok })).toBe(false);
    expect(canSubmit({ text: '', files: 2, busy: true, ...ok })).toBe(false);
    expect(canSubmit({ text: '', files: 2, offline: true, waiting: false })).toBe(false);
  });
  it('a reply to a picture quotes what it is', () => {
    const m = { text: '', attachments: [{ id: 'a', kind: 'image' as const, mime: '', size: 1, name: null, width: null, height: null, durationMs: null, placeholder: null, hasThumb: false }] };
    expect(messageSnippet(m)).toBe('รูป');
    expect(messageSnippet({ ...m, text: 'ดูนี่' })).toBe('ดูนี่');
  });
});
