import { act } from 'react';
import { expect, it } from 'vitest';
import { apiMock, byRole, choose, click, contentHeight, event, held, list, msg, nav, openMenu, openRoom, pinsOf, range, scroller, settle, topOf, VIEW } from './roomHarness';
import type { Message } from '@/shared/protocol';

/** An ordinary message of mine that comes from another device: where the reader of this one is left. */

// In before each start, as the harness does for the other lazy code.
await import('@/client/components/ForwardDialog');

const [FIRST, LAST] = [101, 160];
const photo = { id: 'pic', kind: 'image' as const, mime: 'image/jpeg', size: 1, name: null, width: 10, height: 10, durationMs: null, placeholder: null, hasThumb: true };
const old = msg(1, { text: 'ปักไว้นานแล้ว' });
/** The room with 60 rows, one of them a picture, and a pin that is not on this device. */
const room = () => held(range(FIRST, LAST).map((s) => msg(s, s === LAST ? { type: 'attachment', attachments: [photo], attachmentIds: ['pic'] } : {})), pinsOf(LAST, old));
const end = () => contentHeight() - VIEW;
const scrollTo = (top: number) =>
  act(async () => {
    scroller()!.scrollTop = top;
    scroller()!.dispatchEvent(new Event('scroll'));
  });
const comes = async (seq: number, over: Partial<Message> = {}) => {
  await event({ cursor: seq, kind: 'message.created', message: msg(seq, over) });
  await settle(700);
};
const mine = { senderId: 'me' };
const press = async (name: string | RegExp) => {
  await click(byRole('button', name)[0]!);
  await settle(700);
};

it('read further up, with nothing over the room: the list goes to it', async () => {
  await openRoom(room());
  await scrollTo(1_000);
  await comes(161, mine);
  expect(list.scrollTop).toBe(end());
});

const layers: [string, () => Promise<void>, () => Promise<void>][] = [
  [
    'the viewer',
    async () => {
      await act(async () => nav.push({ name: 'viewer', roomId: 'r1', attachmentId: 'pic' }));
      await settle(700);
      expect(nav.route.name).toBe('viewer');
    },
    async () => {
      await act(async () => nav.back());
      await settle(1_500);
      expect(nav.route.name).toBe('room');
    },
  ],
  [
    'forwarding',
    async () => {
      await openMenu('r1-m159');
      await choose('ส่งต่อ');
      expect(document.querySelector('dialog')).not.toBeNull();
    },
    async () => {
      await press('ปิด');
      expect(document.querySelector('dialog')).toBeNull();
    },
  ],
  [
    "the pinned message's sheet",
    async () => {
      apiMock.history.mockReturnValue(new Promise(() => {}));
      await click(document.querySelector('[data-pinned-bar]')!);
      await settle(3_500);
      expect(document.querySelector('[data-pinned-sheet]')).not.toBeNull();
    },
    async () => {
      await press('ปิด');
      expect(document.querySelector('[data-pinned-sheet]')).toBeNull();
    },
  ],
  [
    'the list of the search',
    async () => {
      await press('ค้นหาในแชท');
      expect(document.querySelector('[data-search-results]')).not.toBeNull();
    },
    async () => {
      await press('ปิดค้นหา');
      expect(document.querySelector('[data-search-results]')).toBeNull();
    },
  ],
];

it.each(layers)('behind %s, at the end: the reader comes back to where they were, with it below', async (_, open, close) => {
  await openRoom(room());
  await scrollTo(end());
  const at = topOf('r1-m155');
  await open();
  await comes(161, mine);
  await close();
  expect(topOf('r1-m155')).toBe(at);
  expect(list.scrollTop).toBe(end() - 50);
});

it.each(layers)('behind %s, further up: the reader comes back to where they were', async (_, open, close) => {
  await openRoom(room());
  await scrollTo(1_000);
  const at = topOf('r1-m130');
  await open();
  await comes(161, mine);
  await close();
  expect(topOf('r1-m130')).toBe(at);
});

it('behind the viewer, with one of mine still on its way at the end: a message of the friend that joins above it leaves the reader at the end', async () => {
  await openRoom(room());
  await scrollTo(end());
  const field = document.querySelector<HTMLTextAreaElement>('#composer')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'กำลังไป');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press('ส่ง');
  const [, open, close] = layers[0]!;
  await open();
  await comes(161);
  await close();
  expect([...document.querySelectorAll('[data-msg-id]')].at(-1)!.textContent).toContain('กำลังไป');
  expect(list.scrollTop).toBe(end());
});
