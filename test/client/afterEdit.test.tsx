import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { apiMock, byRole, choose, click, FakeWS, held, msg, openMenu, openRoom, receive, settle, toasts } from './roomHarness';
import { LONG_PRESS_MS, RELEASE_CLICK_MS } from '@/client/lib/messageActions';
import type { ClientMsg, ScheduledMessage } from '@/shared/protocol';

/** The moment after an edit was saved: the button is "ส่ง" again and the draft is back, and the second press of a double one must not send it. */

await import('@/client/components/room/ScheduledSheet');

const DRAFT = 'ร่างที่ยังพิมพ์ไม่จบ';
const WAITING: ScheduledMessage = { id: 's1', roomId: 'r1', text: 'ถึงบ้านแล้วบอกด้วย', replyToId: null, sendAt: Date.now() + 86_400_000, createdAt: 1, state: 'waiting' };

type SendFrame = Extract<ClientMsg, { t: 'send' }>;
const sends = () =>
  FakeWS.all
    .flatMap((ws) => ws.sent)
    .filter((s) => s !== 'ping')
    .map((s) => JSON.parse(s) as SendFrame)
    .filter((f) => f.t === 'send');
const field = () => document.querySelector<HTMLTextAreaElement>('#composer')!;
const context = () => document.querySelector('#composer-context');
/** The one button, whatever it is called now. */
const button = () => byRole('button', /^(ส่ง|บันทึก)$/)[0]!;
const more = () => byRole('button', 'ตัวเลือกการส่ง')[0];
const items = () => byRole('menuitem').map((el) => el.textContent!.trim());
const type = (text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), text);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
const press = () => click(button());
const enter = (repeat = false) => act(async () => void field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true })));
const finger = (name: string) =>
  act(async () => void button().dispatchEvent(new PointerEvent(name, { bubbles: true, isPrimary: true, pointerId: 7, pointerType: 'touch', clientX: 100, clientY: 0 })));

/** Begins to edit a message with a draft in the field; `save` presses and waits for the edit to be over, and no longer. */
const edits = {
  'a waiting message': {
    async begin() {
      await click(document.querySelector('[data-scheduled-bar]')!);
      await settle(700);
      await click(document.querySelector('[data-scheduled-sheet] li button')!);
      await settle(300);
      await choose('แก้ข้อความ');
      await settle(700);
    },
    async save(how: () => Promise<void>) {
      let done!: (v: { items: ScheduledMessage[] }) => void;
      apiMock.reschedule.mockReturnValueOnce(new Promise((ok) => (done = ok)));
      await how();
      // Pressed again while it waits, as the first press shows little.
      await how();
      await settle(300);
      expect(context()).not.toBeNull();
      await act(async () => done({ items: [{ ...WAITING, text: 'ของใหม่' }] }));
    },
  },
  'a sent message': {
    async begin() {
      await openMenu('r1-m2');
      await choose('แก้ไข');
    },
    save: (how: () => Promise<void>) => how(),
  },
};
const kinds = Object.keys(edits) as (keyof typeof edits)[];
async function editing(kind: keyof typeof edits) {
  apiMock.scheduled.mockResolvedValue({ items: [WAITING] });
  await openRoom(held([msg(1), msg(2, { senderId: 'me', text: 'ของเดิม' })]));
  await type(DRAFT);
  await edits[kind].begin();
  expect(button().getAttribute('aria-label')).toBe('บันทึก');
  await type('ของใหม่');
}
/** The edit is saved just now, and the draft is back under the same button. */
async function saved(kind: keyof typeof edits, how = press) {
  await editing(kind);
  await edits[kind].save(how);
  expect(context()).toBeNull();
  expect(field().value).toBe(DRAFT);
  expect(button().getAttribute('aria-label')).toBe('ส่ง');
}
const theDraft = [expect.objectContaining({ t: 'send', text: DRAFT })];

beforeEach(() => {
  apiMock.sentTexts.mockReset().mockResolvedValue([]);
  // A mouse and a keyboard, where Enter sends.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: fine)', media: query, addEventListener() {}, removeEventListener() {} }));
});

it.each(kinds)('%s saved: a second press does not send the draft; one after a moment does', async (kind) => {
  await saved(kind);
  await settle(20);
  await press();
  await settle(400);
  await press();
  expect(sends()).toEqual([]);
  expect(field().value).toBe(DRAFT);
  await settle(200);
  await press();
  expect(sends()).toEqual(theDraft);
  expect(field().value).toBe('');
});

it.each(kinds)('%s saved with Enter: a second Enter does not send the draft; one after a moment does', async (kind) => {
  await saved(kind, () => enter());
  await settle(20);
  await enter();
  expect(sends()).toEqual([]);
  // Nor is it a new line.
  expect(field().value).toBe(DRAFT);
  await settle(600);
  await enter();
  expect(sends()).toEqual(theDraft);
});

it('Enter held down on the save: it goes on repeating after that moment, and sends nothing', async () => {
  await saved('a sent message', () => enter());
  await settle(600);
  await enter(true);
  expect(sends()).toEqual([]);
  expect(field().value).toBe(DRAFT);
  await enter();
  expect(sends()).toEqual(theDraft);
});

it.each(kinds)('%s saved unchanged: the same', async (kind) => {
  await editing(kind);
  await type(kind === 'a sent message' ? 'ของเดิม' : WAITING.text);
  await press();
  expect(context()).toBeNull();
  await press();
  expect(sends()).toEqual([]);
});

it.each(kinds)('%s saved, then something typed: the next press sends at once', async (kind) => {
  await saved(kind);
  await type(`${DRAFT} แล้ว`);
  await press();
  expect(sends()).toEqual([expect.objectContaining({ text: `${DRAFT} แล้ว` })]);
});

it.each(kinds.flatMap((kind) => (['✕', 'Escape'] as const).map((how) => [kind, how] as const)))('the edit of %s left with %s: the next press sends at once', async (kind, how) => {
  await editing(kind);
  if (how === '✕') await click(byRole('button', 'ยกเลิกการแก้ไข')[0]!);
  else await act(async () => void field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  expect(field().value).toBe(DRAFT);
  await press();
  expect(sends()).toEqual(theDraft);
});

it('the waiting message turns out to be cancelled on another device: the second press on save does not send the draft either', async () => {
  await editing('a waiting message');
  apiMock.scheduled.mockResolvedValue({ items: [] });
  await receive({ t: 'scheduled.changed', roomId: 'r1' });
  expect(toasts()).toEqual(['ข้อความนี้ถูกยกเลิกไปแล้ว']);
  expect(field().value).toBe(DRAFT);
  await press();
  expect(sends()).toEqual([]);
  await settle(600);
  await press();
  expect(sends()).toEqual(theDraft);
});

it('another edit right after one was saved can be saved at once', async () => {
  await saved('a sent message');
  await act(async () => void document.querySelector('[data-msg-id="r1-m2"]')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
  await settle(100);
  await click(byRole('menuitem').find((el) => el.textContent!.trim() === 'แก้ไข')!);
  expect(button().getAttribute('aria-label')).toBe('บันทึก');
  await press();
  expect(context()).toBeNull();
  expect(sends()).toEqual([]);
});

it.each(kinds)('%s saved: a finger held on the button in that moment opens no menu, and the hidden button is not there', async (kind) => {
  await saved(kind);
  expect(more()).toBeUndefined();
  await finger('pointerdown');
  await settle(LONG_PRESS_MS + 100);
  // Android's own menu for a held finger comes about now, when the moment is over.
  await act(async () => void button().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
  await settle(300);
  expect(items()).toEqual([]);
  // Lifted after the moment too, it is still the press that began in it.
  await finger('pointerup');
  await press();
  expect(sends()).toEqual([]);
  // From here on it is the button it always was.
  expect(more()).toBeDefined();
  await finger('pointerdown');
  await settle(LONG_PRESS_MS + 100);
  expect(items()).toEqual(['ส่งแบบเงียบ', 'ตั้งเวลาส่ง…']);
  expect(sends()).toEqual([]);
  await finger('pointerup');
  await settle(RELEASE_CLICK_MS);
});

it('a press that began while the save waited for its answer does not count either, however late it ends', async () => {
  await editing('a waiting message');
  let done!: (v: { items: ScheduledMessage[] }) => void;
  apiMock.reschedule.mockReturnValueOnce(new Promise((ok) => (done = ok)));
  await press();
  await finger('pointerdown');
  await act(async () => done({ items: [{ ...WAITING, text: 'ของใหม่' }] }));
  await settle(600);
  await finger('pointerup');
  await press();
  expect(sends()).toEqual([]);
  await press();
  expect(sends()).toEqual(theDraft);
});

it('a press that began in that moment does not count, and the next one does', async () => {
  await saved('a sent message');
  await finger('pointerdown');
  await settle(100);
  await finger('pointerup');
  await press();
  await settle(600);
  expect(sends()).toEqual([]);
  // A screen reader's press can be a click alone.
  await press();
  expect(sends()).toEqual(theDraft);
});

it.each(kinds)('%s saved: a right click in that moment opens no menu', async (kind) => {
  await saved(kind);
  const rightClick = () => act(async () => void button().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
  await rightClick();
  await settle(100);
  expect(items()).toEqual([]);
  await settle(600);
  await rightClick();
  await settle(300);
  expect(items()).toHaveLength(2);
});
