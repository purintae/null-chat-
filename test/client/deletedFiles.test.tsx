import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { Attachment } from '@/shared/files';
import { FORWARDED } from '@/shared/forward';
import { AttachmentBody } from '@/client/components/AttachmentBubble';
import { withoutFilesOf } from '@/client/lib/deletedFiles';
import { viewAttachments } from '@/client/lib/media';
import { canForward } from '@/client/lib/messageActions';
import { viewerItems } from '@/client/lib/viewer';
import { findMessage, openRange, shownList, takeQuotes } from '@/client/oldRange';
import { applyEvents, emptyRoom, loadInitial, type LocalMessage } from '@/client/store';

const att = (id: string, over: Partial<Attachment> = {}): Attachment => ({
  id, kind: 'image', mime: 'image/jpeg', size: 10, name: null, width: 100, height: 50, durationMs: null, placeholder: 'data:image/png;base64,AA', hasThumb: true, ...over,
});
const msg = (id: string, seq: number, over: Partial<LocalMessage> = {}): LocalMessage =>
  ({
    id, roomId: 'r', seq, senderId: 'bob', type: 'attachment', text: 'caption', entities: [], attachmentIds: [], attachments: [],
    replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: seq, editedAt: null, deletedAt: null, status: 'sent', ...over,
  }) as LocalMessage;
const room = (...messages: LocalMessage[]) => loadInitial(emptyRoom(), { cursor: messages.length, messages });
const preview = { url: 'https://example.com', title: 'Title', description: null, siteName: null, image: { id: 'card', width: 1, height: 1 } };

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => vi.unstubAllGlobals());

it('marks only the files the deleted account sent itself, and names every copy to forget', () => {
  const before = room(
    msg('photo', 1, { attachments: [att('a'), att('doc', { kind: 'file', mime: 'application/pdf', hasThumb: false })] }),
    msg('link', 2, { linkPreview: preview }),
    msg('text', 3),
    msg('mine', 4, { senderId: 'me', attachments: [att('b')] }),
    // Someone else's file may live on: the server is asked each time it shows, and it is never kept here.
    msg('passed-on', 5, { flags: FORWARDED, attachments: [att('c')] }),
  );
  const { state, urls } = withoutFilesOf(before, 'bob');
  expect(urls).toEqual(['/api/files/a', '/api/files/a/thumb', '/api/files/doc', '/api/files/card']);
  expect(state.messages.get('photo')).toMatchObject({ filesGone: true, text: 'caption', attachments: [{ id: 'a', placeholder: null }, { id: 'doc' }] });
  expect(state.messages.get('link')!.linkPreview).toEqual({ ...preview, image: null });
  for (const id of ['text', 'mine', 'passed-on']) expect(state.messages.get(id)).toBe(before.messages.get(id));
  // Nothing left to do: the same state comes back, so nothing renders or saves again.
  expect(withoutFilesOf(state, 'bob')).toEqual({ state, urls: [] });
  expect(withoutFilesOf(state, 'bob').state).toBe(state);
  expect(withoutFilesOf(before, null).state).toBe(before);
});

it('a pinned copy loses its files too, whether or not the message is loaded', () => {
  const old = msg('old', 1, { attachments: [att('p')], linkPreview: preview });
  const mine = msg('mine', 2, { senderId: 'me', attachments: [att('b')] });
  const before = {
    ...room(msg('text', 3)),
    pins: { version: 3, items: [{ messageId: 'old', seq: 1, by: 'me', at: 1 }, { messageId: 'mine', seq: 2, by: 'me', at: 2 }], copies: { old, mine } },
  };
  const { state, urls } = withoutFilesOf(before, 'bob');
  expect(urls).toEqual(['/api/files/p', '/api/files/p/thumb', '/api/files/card']);
  expect(state.pins!.copies.old).toMatchObject({ filesGone: true, text: 'caption', attachments: [{ id: 'p', placeholder: null }], linkPreview: { image: null } });
  expect(state.pins!.copies.mine).toBe(mine);
  expect(state.pins!.items).toBe(before.pins.items);
  expect(withoutFilesOf(state, 'bob').state).toBe(state);
});

it("a deleted account's files are gone from the range and the quotes", () => {
  const passedOn = msg('passed-on', 2, { flags: FORWARDED, attachments: [att('c')] });
  let before = openRange(room(msg('text', 90)), 'old', [msg('old', 1, { attachments: [att('p')] }), passedOn, msg('link', 3)], false);
  before = takeQuotes(before, ['quoted', 'x'], [msg('quoted', 4, { attachments: [att('q', { hasThumb: false })] })]);
  // A card that came while its message was only in the range waits to be put on it: its picture goes too.
  before = applyEvents(before, [{ cursor: 2, kind: 'message.preview', id: 'link', preview }]);
  const { state, urls } = withoutFilesOf(before, 'bob');
  expect([...urls].sort()).toEqual(['/api/files/card', '/api/files/p', '/api/files/p/thumb', '/api/files/q']);
  const { messages } = shownList(state, false);
  expect(messages.get('old')).toMatchObject({ filesGone: true, text: 'caption', attachments: [{ id: 'p', placeholder: null }] });
  expect(messages.get('link')!.linkPreview).toEqual({ ...preview, image: null });
  expect(messages.get('passed-on')).toBe(before.range!.messages.get('passed-on'));
  expect(findMessage(state, 'quoted')).toMatchObject({ filesGone: true, attachments: [{ id: 'q', placeholder: null }] });
  expect(findMessage(state, 'x')).toBeNull();
  expect(state.messages).toBe(before.messages);
  expect(withoutFilesOf(state, 'bob').state).toBe(state);
  expect(withoutFilesOf(before, 'me').state).toBe(before);
});

it('a gone file is not in the viewer and can not be forwarded', () => {
  const gone = msg('m1', 1, { attachments: [att('a')], filesGone: true });
  const kept = msg('m2', 2, { senderId: 'me', attachments: [att('b')] });
  expect(viewerItems([gone, kept], 'a')).toMatchObject({ items: [{ id: 'b' }], index: -1 });
  expect(canForward(gone)).toBe(false);
  expect(canForward(kept)).toBe(true);
});

it('the bubble says the file was deleted, with no picture, no link and no request', async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const host = document.createElement('div');
  const root = createRoot(host);
  const { state } = withoutFilesOf(room(msg('m1', 1, { attachments: [att('a'), att('doc', { kind: 'file', mime: 'application/pdf', name: 'plan.pdf', hasThumb: false })] })), 'bob');
  const files = viewAttachments(state.messages.get('m1')!);
  await act(async () =>
    root.render(<AttachmentBody roomId="r" messageId="m1" mine={false} files={files} tabStop overlayTime={null} upload={undefined} onOpenMedia={() => {}} onCancel={() => {}} />),
  );
  expect(host.textContent!.match(/ไฟล์นี้ถูกลบแล้ว/g)).toHaveLength(2);
  expect(host.querySelectorAll('img, a')).toHaveLength(0);
  expect(host.querySelector('button')!.disabled).toBe(true);
  expect(fetchMock).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
