import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { apiMock, byRole, choose, click, FakeWS, held, msg, openMenu, openRoom, settle } from './roomHarness';
import { LONG_PRESS_MS, RELEASE_CLICK_MS } from '@/client/lib/messageActions';
import type { ClientMsg } from '@/shared/protocol';

/** The options on the send button: a tap sends as ever, a held finger or a right click asks how. */

vi.mock('@/client/files/upload', async (importOriginal) => {
  let n = 0;
  return { ...(await importOriginal<typeof import('@/client/files/upload')>()), uploadOne: async () => `att-${++n}` };
});

type SendFrame = Extract<ClientMsg, { t: 'send' }>;
const sends = () =>
  FakeWS.all
    .flatMap((ws) => ws.sent)
    .filter((s) => s !== 'ping')
    .map((s) => JSON.parse(s) as SendFrame)
    .filter((f) => f.t === 'send');
const SILENT_ROW = 'ส่งแบบเงียบ';
const LATER_ROW = 'ตั้งเวลาส่ง…';
const field = () => document.querySelector<HTMLTextAreaElement>('#composer')!;
const send = () => byRole('button', 'ส่ง')[0] as HTMLButtonElement;
const more = () => byRole('button', 'ตัวเลือกการส่ง')[0];
const items = () => byRole('menuitem').map((el) => el.textContent!.trim());

const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
const type = (text: string) =>
  act(async () => {
    setValue.call(field(), text);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
/** What the browser fires at the send button; `target` when the finger is over something else by then. */
const finger = (event: string, x = 100, target: Element = send()) =>
  act(async () => void target.dispatchEvent(new PointerEvent(event, { bubbles: true, isPrimary: true, pointerId: 7, pointerType: 'touch', clientX: x, clientY: 0 })));
/** A right click; whether the browser's own menu was kept away. */
async function contextMenu(el: Element): Promise<boolean> {
  let own = true;
  await act(async () => void (own = el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))));
  return !own;
}
async function rightClick(el: Element): Promise<boolean> {
  const kept = await contextMenu(el);
  await settle(300);
  return kept;
}
async function hold() {
  await finger('pointerdown');
  await settle(LONG_PRESS_MS + 200);
}
/** Lifts the finger; the next click is a press of its own again. */
async function lift() {
  await finger('pointerup');
  await settle(RELEASE_CLICK_MS);
}
const attach = () =>
  act(async () => {
    const input = [...document.querySelectorAll<HTMLInputElement>('input[type="file"]')].find((el) => !el.accept)!;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['x'], 'a.txt', { type: 'text/plain' })] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
/** The room open, with `text` typed in it. */
async function openWith(text: string) {
  await openRoom(held([msg(1)]));
  if (text) await type(text);
}

beforeEach(() => {
  apiMock.sentTexts.mockReset().mockResolvedValue([]);
});

it('a tap and Enter send as before', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: fine)', media: query, addEventListener() {}, removeEventListener() {} }));
  await openWith('แตะส่ง');
  await finger('pointerdown');
  await finger('pointerup');
  await click(send());
  await settle(LONG_PRESS_MS + 200);
  expect(items()).toEqual([]);
  expect(sends()).toEqual([{ t: 'send', roomId: 'r1', id: expect.any(String), text: 'แตะส่ง' }]);
  expect(field().value).toBe('');

  await act(async () => FakeWS.last.onmessage?.({ data: JSON.stringify({ t: 'ack', id: sends()[0]!.id, seq: 2, createdAt: Date.now() }) }));
  await type('กด Enter');
  await act(async () => void field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
  expect(sends()).toHaveLength(2);
  expect(sends()[1]).not.toHaveProperty('silent');
});

it('a held finger opens the menu; lifting it sends nothing and keeps the menu', async () => {
  await openWith('ไว้ก่อน');
  await finger('pointerdown');
  await settle(LONG_PRESS_MS - 50);
  expect(items()).toEqual([]);
  await settle(300);
  expect(items()).toEqual([SILENT_ROW, LATER_ROW]);
  expect(byRole('menu').map((m) => m.getAttribute('aria-label'))).toEqual(['ตัวเลือกการส่ง']);
  await finger('pointerup');
  await click(send());
  await settle(300);
  expect(items()).toEqual([SILENT_ROW, LATER_ROW]);
  expect(sends()).toEqual([]);
  expect(field().value).toBe('ไว้ก่อน');
});

it('a press on the button right after the hold is still its end; one elsewhere closes the menu', async () => {
  await openWith('ไว้ก่อน');
  await hold();
  await lift();
  await finger('pointerdown', 0);
  await finger('pointerup', 0);
  await click(send());
  await settle(700);
  expect(items()).toEqual([SILENT_ROW, LATER_ROW]);
  await finger('pointerdown', 0, field());
  await finger('pointerup', 0, field());
  await click(field());
  await settle(700);
  expect(items()).toEqual([]);
  expect(sends()).toEqual([]);
});

it.each([
  ['before the hold is over', LONG_PRESS_MS - 20],
  ['after it', LONG_PRESS_MS + 20],
])('Android fires a context menu of its own in a hold, %s: the menu opens once and nothing is sent', async (_, at) => {
  await openWith('ไว้ก่อน');
  await finger('pointerdown');
  await settle(at);
  expect(await contextMenu(send())).toBe(true);
  await settle(700);
  expect(byRole('menu')).toHaveLength(1);
  await finger('pointerup');
  await click(send());
  await settle(300);
  expect(items()).toEqual([SILENT_ROW, LATER_ROW]);
  expect(sends()).toEqual([]);
  // Closed, it stays closed: the hold's own timer opens no second one.
  await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  await settle(LONG_PRESS_MS + 700);
  expect(items()).toEqual([]);
});

it('Android moves the focus to a button that is held: the field gets it back, and the menu stays', async () => {
  await openWith('ไว้ก่อน');
  field().focus();
  await hold();
  await act(async () => send().focus());
  await contextMenu(send());
  await settle(300);
  expect(document.activeElement).toBe(field());
  expect(items()).toHaveLength(2);
  // Not from a keyboard, which goes to the button to press it.
  await lift();
  await act(async () => send().focus());
  expect(document.activeElement).toBe(send());
});

it('a finger that slides off is neither a hold nor a send', async () => {
  await openWith('ไว้ก่อน');
  await finger('pointerdown');
  await finger('pointermove', 140);
  await settle(LONG_PRESS_MS + 200);
  await finger('pointerup', 140);
  await settle(300);
  expect(items()).toEqual([]);
  expect(sends()).toEqual([]);
  // The menu is up and the finger slides off before it lifts: still no send.
  await hold();
  await finger('pointermove', 140);
  await finger('pointerup', 140);
  await settle(300);
  expect(items()).toEqual([SILENT_ROW, LATER_ROW]);
  expect(sends()).toEqual([]);
});

it('a right click opens it; the hidden button does for a keyboard and a screen reader', async () => {
  await openWith('ไว้ก่อน');
  expect(more()!.getAttribute('aria-haspopup')).toBe('menu');
  expect(more()!.getAttribute('aria-expanded')).toBe('false');
  expect(await rightClick(send())).toBe(true);
  expect(items()).toEqual([SILENT_ROW, LATER_ROW]);
  expect(more()!.getAttribute('aria-expanded')).toBe('true');
  await act(async () => void byRole('menu')[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  await settle(700);
  expect(items()).toEqual([]);
  expect(more()!.getAttribute('aria-expanded')).toBe('false');

  more()!.focus();
  await click(more()!);
  await settle(300);
  expect(items()).toEqual([SILENT_ROW, LATER_ROW]);
  await act(async () => void byRole('menu')[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  await settle(700);
  expect(document.activeElement).toBe(more());
  expect(sends()).toEqual([]);
});

it('no menu when nothing can be sent, nor while editing', async () => {
  await openRoom(held([msg(1), msg(2, { senderId: 'me', text: 'ของเดิม' })]));
  const none = async () => {
    expect(more()).toBeUndefined();
    const button = byRole('button', /^(ส่ง|บันทึก)$/)[0]!;
    expect(await rightClick(button)).toBe(false);
    await finger('pointerdown', 100, button);
    await settle(LONG_PRESS_MS + 200);
    await finger('pointerup', 100, button);
    expect(items()).toEqual([]);
  };
  await none();
  await type('   ');
  await none();
  await type('ก'.repeat(4_001));
  await none();
  await type('ไว้ก่อน');
  expect(more()).toBeDefined();

  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  await act(async () => void window.dispatchEvent(new Event('offline')));
  await none();
  online.mockRestore();
  await act(async () => void window.dispatchEvent(new Event('online')));
  await settle(3_000);
  expect(more()).toBeDefined();

  await openMenu('r1-m2');
  await choose('แก้ไข');
  expect(field().value).toBe('ของเดิม');
  await none();
});

it('the menu closes when the button can not be pressed any more', async () => {
  await openWith('ไว้ก่อน');
  await rightClick(send());
  expect(items()).toHaveLength(2);
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  await act(async () => void window.dispatchEvent(new Event('offline')));
  await settle(700);
  expect(items()).toEqual([]);
  online.mockRestore();
});

it('silent: text and reply', async () => {
  await openRoom(held([msg(1)]));
  await openMenu('r1-m1');
  await choose('ตอบกลับ');
  await type('ไว้ค่อยอ่าน');
  expect(document.querySelector('#composer-context')).not.toBeNull();
  await hold();
  await lift();
  await choose(SILENT_ROW);
  expect(sends()).toEqual([{ t: 'send', roomId: 'r1', id: expect.any(String), text: 'ไว้ค่อยอ่าน', replyToId: 'r1-m1', silent: true }]);
  expect(field().value).toBe('');
  expect(document.querySelector('#composer-context')).toBeNull();
  expect(items()).toEqual([]);
});

it('silent: files with their caption', async () => {
  await openWith('รูปทริป');
  await attach();
  await settle(100);
  await rightClick(send());
  await choose(SILENT_ROW);
  await settle(100);
  expect(sends()).toEqual([expect.objectContaining({ text: 'รูปทริป', silent: true })]);
  expect(field().value).toBe('');
  expect(document.querySelector('[aria-label="ไฟล์ที่จะแนบ"]')).toBeNull();
});

it('with files the schedule row is off and says why', async () => {
  await openWith('รูปทริป');
  await rightClick(send());
  expect(byRole('menuitem').map((el) => el.getAttribute('aria-disabled'))).toEqual([null, null]);
  expect(document.body.textContent).not.toContain('ตั้งเวลาได้เฉพาะข้อความ');
  await act(async () => void byRole('menu')[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  await settle(700);
  await attach();
  await settle(100);
  await rightClick(send());
  const [silent, later] = byRole('menuitem');
  expect(silent!.getAttribute('aria-disabled')).toBeNull();
  expect(later!.getAttribute('aria-disabled')).toBe('true');
  expect(later!.textContent).toContain('ตั้งเวลาได้เฉพาะข้อความ');
  await click(later!);
  await settle(700);
  expect(items()).toHaveLength(2);
  expect(byRole('dialog')).toEqual([]);
  expect(field().value).toBe('รูปทริป');
});

it('the field keeps the focus', async () => {
  await openWith('ไว้ก่อน');
  field().focus();
  // A finger: the phone's keyboard stays up only while the field has the focus, so the menu never takes it.
  await hold();
  expect(items()).toHaveLength(2);
  expect(document.activeElement).toBe(field());
  await lift();
  await choose(SILENT_ROW);
  expect(document.activeElement).toBe(field());

  // A mouse: the menu has it for the arrow keys, and gives it back.
  await type('อีกข้อความ');
  await rightClick(send());
  expect(document.activeElement).not.toBe(field());
  await act(async () => void byRole('menu')[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  await settle(700);
  expect(document.activeElement).toBe(field());

  // The hidden button is gone with the words it sent.
  more()!.focus();
  await click(more()!);
  await settle(300);
  await choose(SILENT_ROW);
  expect(more()).toBeUndefined();
  expect(document.activeElement).toBe(field());
});
