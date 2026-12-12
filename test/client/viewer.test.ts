import { describe, expect, it } from 'vitest';
import type { Attachment } from '@/shared/files';
import { viewerItems, viewerStamp } from '@/client/lib/viewer';
import type { LocalMessage } from '@/client/store';

const att = (id: string, kind: Attachment['kind'] = 'image'): Attachment => ({
  id, kind, mime: kind === 'video' ? 'video/mp4' : kind === 'image' ? 'image/jpeg' : 'application/pdf', size: 10, name: `${id}.x`,
  width: 100, height: 50, durationMs: null, placeholder: null, hasThumb: true,
});
const msg = (id: string, seq: number, attachments: Attachment[], over: Partial<LocalMessage> = {}): LocalMessage =>
  ({
    id, roomId: 'r', seq, senderId: 'u1', type: 'attachment', text: '', entities: [], attachmentIds: attachments.map((a) => a.id), attachments,
    replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: 1000 + seq, editedAt: null, deletedAt: null, status: 'sent', ...over,
  }) as LocalMessage;

describe('viewerItems', () => {
  it('lists pictures and videos in seq order, then attachment order, and finds the start', () => {
    const { items, index } = viewerItems([msg('m2', 2, [att('c'), att('d', 'video')]), msg('m1', 1, [att('a'), att('b')])], 'c');
    expect(items.map((i) => i.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(index).toBe(2);
  });

  it('carries the message, sender and time of each item', () => {
    const { items } = viewerItems([msg('m1', 1, [att('a')], { senderId: 'u9', createdAt: 5 })], 'a');
    expect(items[0]).toMatchObject({ id: 'a', messageId: 'm1', senderId: 'u9', createdAt: 5, kind: 'image' });
  });

  it('skips a message that was unsent', () => {
    const { items, index } = viewerItems([msg('m1', 1, [att('a')], { deletedAt: 9 }), msg('m2', 2, [att('b')])], 'b');
    expect(items.map((i) => i.id)).toEqual(['b']);
    expect(index).toBe(0);
  });

  it('skips files that are not pictures or videos', () => {
    const { items } = viewerItems([msg('m1', 1, [att('a'), att('f', 'file'), att('b', 'video')])], 'a');
    expect(items.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('includes a file whose mime is an inline picture, in order, and skips other files (R61)', () => {
    const pic = (id: string, mime: string): Attachment => ({ ...att(id, 'file'), mime, width: null, height: null, hasThumb: false });
    const { items, index } = viewerItems(
      [msg('m1', 1, [att('a'), pic('p', 'image/png'), pic('d', 'application/pdf'), pic('h', 'application/octet-stream')]), msg('m2', 2, [pic('w', 'image/webp')])],
      'p',
    );
    expect(items.map((i) => i.id)).toEqual(['a', 'p', 'w']);
    expect(index).toBe(1);
  });

  it('skips a message that is still going up (no seq yet)', () => {
    const { items } = viewerItems([msg('m1', 1, [att('a')]), msg('m2', 0, [att('b')], { status: 'sending' }), msg('m3', 0, [att('c')], { status: 'failed' })], 'a');
    expect(items.map((i) => i.id)).toEqual(['a']);
  });

  it('index is -1 when the start is not there', () => {
    expect(viewerItems([msg('m1', 1, [att('a')])], 'zzz').index).toBe(-1);
    expect(viewerItems([], 'a')).toEqual({ items: [], index: -1 });
  });
});

describe('viewerStamp', () => {
  it('says the day, then the time', () => {
    const now = new Date(2026, 11, 12, 15, 0).getTime();
    const ts = new Date(2026, 11, 12, 13, 24).getTime();
    expect(viewerStamp(ts, now)).toBe(`วันนี้ ${new Date(ts).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}`);
    expect(viewerStamp(new Date(2026, 11, 11, 9, 5).getTime(), now).startsWith('เมื่อวาน ')).toBe(true);
  });
});
