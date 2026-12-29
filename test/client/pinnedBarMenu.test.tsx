import { act } from 'react';
import { expect, it } from 'vitest';
import { apiMock, byRole, choose, click, drop, event, frames, held, msg, openRoom, pinsOf, range, ref, settle, summary, toasts } from './roomHarness';

/** The pinned bar's own menu: a pin is taken away where it is seen, not only at its message. */

const messages = () => range(1, 40).map((s) => msg(s));
const three = () => pinsOf(40, msg(3), [msg(10), 'me'], msg(20));
const bar = () => document.querySelector<HTMLButtonElement>('[data-pinned-bar]')!;
const more = () => byRole('button', 'ตัวเลือกหมุด')[0];
const items = () => byRole('menuitem').map((el) => el.textContent!.trim());
const ringed = () => [...document.querySelectorAll('[data-msg-id]')].filter((el) => el.className.includes('ring-ink ring-offset-2')).map((el) => el.getAttribute('data-msg-id'));
/** A right click; whether the browser's own menu was kept away. */
async function rightClick(el: Element): Promise<boolean> {
  let own = true;
  await act(async () => void (own = el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))));
  await settle(300);
  return !own;
}
const finger = (type: string, x = 100) =>
  act(async () => void bar().dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 7, pointerType: 'touch', clientX: x, clientY: 0 })));

it('a right click on the bar takes away the pin it shows, and goes nowhere', async () => {
  await openRoom(held(messages(), three()));
  expect(await rightClick(bar())).toBe(true);
  expect(items()).toEqual(['เอาหมุดออก']);
  apiMock.unpin.mockResolvedValue(pinsOf(41, msg(3), [msg(10), 'me']));
  await choose('เอาหมุดออก');
  expect(apiMock.unpin.mock.calls).toEqual([['r1', 'r1-m20']]);
  expect(items()).toEqual([]);
  expect(bar().textContent).toBe('คุณปักไว้ · 2 จาก 2ข้อความ 10');
  expect(ringed()).toEqual([]);
  expect(toasts()).toEqual([]);
});

it('it is the pin on the bar, not the one just gone to', async () => {
  await openRoom(held(messages(), three()));
  await click(bar());
  await frames();
  expect(ringed()).toEqual(['r1-m20']);
  await rightClick(bar());
  apiMock.unpin.mockResolvedValue(pinsOf(41, msg(3), msg(20)));
  await choose('เอาหมุดออก');
  expect(apiMock.unpin.mock.calls).toEqual([['r1', 'r1-m10']]);
});

it('a finger held on the bar opens the menu, and lifting it neither closes that nor goes to the message', async () => {
  await openRoom(held(messages(), three()));
  await finger('pointerdown');
  await settle(450);
  expect(items()).toEqual([]);
  await settle(300);
  expect(items()).toEqual(['เอาหมุดออก']);
  await finger('pointerup');
  await click(bar());
  await frames();
  await settle(300);
  expect(items()).toEqual(['เอาหมุดออก']);
  expect(ringed()).toEqual([]);
});

it('a press on the bar right after the hold is still its end: the menu stays', async () => {
  await openRoom(held(messages(), three()));
  await finger('pointerdown');
  await settle(700);
  await finger('pointerup');
  await settle(400);
  await finger('pointerdown', 0);
  await finger('pointerup', 0);
  await click(bar());
  await frames();
  await settle(700);
  expect(items()).toEqual(['เอาหมุดออก']);
  expect(ringed()).toEqual([]);
});

it('a finger that moves or lifts first is no hold', async () => {
  await openRoom(held(messages(), three()));
  await finger('pointerdown');
  await finger('pointermove', 120);
  await settle(700);
  expect(items()).toEqual([]);
  await finger('pointerup');
  await finger('pointerdown');
  await settle(200);
  await finger('pointerup');
  await settle(700);
  expect(items()).toEqual([]);
  await click(bar());
  await frames();
  expect(ringed()).toEqual(['r1-m20']);
});

it('"…" opens the same menu', async () => {
  await openRoom(held(messages(), three()), { width: 1060 });
  await click(more()!);
  await settle(300);
  expect(items()).toEqual(['เอาหมุดออก']);
  expect(byRole('menu').map((m) => m.getAttribute('aria-label'))).toEqual(['ตัวเลือกหมุด']);
  expect(ringed()).toEqual([]);
});

it('no menu offline, where the bar still goes to the message', async () => {
  await openRoom(held(messages(), three()));
  expect(more()).toBeDefined();
  await drop();
  expect(more()).toBeUndefined();
  expect(await rightClick(bar())).toBe(false);
  await finger('pointerdown');
  await settle(700);
  await finger('pointerup');
  expect(items()).toEqual([]);
  await click(bar());
  await frames();
  expect(ringed()).toEqual(['r1-m20']);
});

it('no menu in a closed room', async () => {
  await openRoom(held(messages(), three()), { summaries: [summary('r1', 40, { canSend: false })] });
  expect(more()).toBeUndefined();
  expect(await rightClick(bar())).toBe(false);
  expect(items()).toEqual([]);
});

it('the bar turning to another pin, or the connection going, closes the menu and takes nothing away', async () => {
  await openRoom(held(messages(), pinsOf(40, msg(3), msg(10))));
  await rightClick(bar());
  expect(items()).toEqual(['เอาหมุดออก']);
  // Mint pins another: the bar shows that one now.
  await event({ cursor: 41, kind: 'room.pins', pins: [ref(3), ref(10), ref(20)], actor: 'u2' });
  await settle(700);
  expect(items()).toEqual([]);
  await rightClick(bar());
  expect(items()).toEqual(['เอาหมุดออก']);
  await drop();
  await settle(700);
  expect(items()).toEqual([]);
  expect(apiMock.unpin).not.toHaveBeenCalled();
});

it('the last pin taken away leaves the focus on the name of the room', async () => {
  await openRoom(held(messages(), pinsOf(40, msg(3))));
  bar().focus();
  await rightClick(bar());
  apiMock.unpin.mockResolvedValue(pinsOf(41));
  await choose('เอาหมุดออก');
  expect(document.querySelector('[data-pinned-bar]')).toBeNull();
  expect(document.activeElement?.tagName).toBe('H1');
});

it('the friend taking the last pin away under the open menu does so too', async () => {
  await openRoom(held(messages(), pinsOf(40, msg(3))));
  bar().focus();
  await rightClick(bar());
  expect(items()).toEqual(['เอาหมุดออก']);
  await event({ cursor: 41, kind: 'room.pins', pins: [], actor: 'u2' });
  await settle(700);
  expect(items()).toEqual([]);
  expect(document.activeElement?.tagName).toBe('H1');
});

it('"…" going away under the focus hands it to the bar', async () => {
  await openRoom(held(messages(), three()), { width: 1060 });
  more()!.focus();
  await drop();
  expect(document.activeElement).toBe(bar());
});

it('opening it gives up a message that is still being looked for: no sheet comes up over the menu', async () => {
  apiMock.history.mockReturnValue(new Promise(() => {}));
  await openRoom(held(range(101, 140).map((s) => msg(s)), pinsOf(140, msg(3))));
  await click(bar());
  expect(bar().getAttribute('aria-busy')).toBe('true');
  await rightClick(bar());
  expect(bar().getAttribute('aria-busy')).toBeNull();
  await settle(4_000);
  expect(document.querySelector('[data-pinned-sheet]')).toBeNull();
  expect(items()).toEqual(['เอาหมุดออก']);
});
