import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Composer } from '@/client/components/Composer';

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

let host: HTMLDivElement;
let root: Root;
let focus: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  focus = vi.spyOn(HTMLElement.prototype, 'focus');
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  focus.mockRestore();
});

type Over = Partial<Parameters<typeof Composer>[0]>;
const props = (o: Over = {}) => ({
  roomId: 'r1',
  disabledReason: null,
  waiting: false,
  replyTo: null,
  editing: null,
  onSend: () => true,
  onSendFiles: () => ({ refused: [] }),
  onSchedule: () => {},
  onEmptied: () => {},
  onSettled: () => {},
  onEdit: () => true,
  onCancel: () => {},
  onTyping: () => {},
  ...o,
});
const mount = async (o: Over = {}) => {
  await act(async () => root.render(<Composer {...props(o)} />));
  return host.querySelector('textarea') as HTMLTextAreaElement;
};
const touch = (type: string, el: HTMLElement, x: number, y: number, count = 1) => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  const pt = { clientX: x, clientY: y };
  const list = Array.from({ length: type === 'touchend' ? 0 : count }, () => pt);
  Object.defineProperty(e, 'touches', { value: list });
  Object.defineProperty(e, 'changedTouches', { value: [pt] });
  el.dispatchEvent(e);
  return e;
};
const touchEnd = (el: HTMLElement, from: [number, number] = [10, 10], to: [number, number] = from, count = 1) => {
  touch('touchstart', el, from[0], from[1], count);
  return touch('touchend', el, to[0], to[1]);
};

it('a tap on the unfocused field focuses it without scrolling the page', async () => {
  const area = await mount();
  focus.mockClear();
  const e = touchEnd(area);
  expect(e.defaultPrevented).toBe(true);
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
});

it('a tap on the focused field is left to the browser', async () => {
  const area = await mount();
  area.focus();
  focus.mockClear();
  const e = touchEnd(area);
  expect(e.defaultPrevented).toBe(false);
  expect(focus).not.toHaveBeenCalled();
});

it('a disabled field is not touched', async () => {
  const area = await mount({ waiting: true });
  focus.mockClear();
  const e = touchEnd(area);
  expect(e.defaultPrevented).toBe(false);
  expect(focus).not.toHaveBeenCalled();
});

it('replying focuses the field without scrolling', async () => {
  await mount();
  focus.mockClear();
  await act(async () => root.render(<Composer {...props({ replyTo: { id: 'm1', name: 'a', text: 'hi' } })} />));
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
});

it('editing focuses the field without scrolling', async () => {
  await mount();
  focus.mockClear();
  await act(async () => root.render(<Composer {...props({ editing: { id: 'm1', text: 'old' } })} />));
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
});

it('a swipe that ends on the field does not focus it', async () => {
  const area = await mount();
  focus.mockClear();
  const e = touchEnd(area, [10, 10], [10, 40]);
  expect(e.defaultPrevented).toBe(false);
  expect(focus).not.toHaveBeenCalled();
});

it('a tap with a little finger wobble still focuses', async () => {
  const area = await mount();
  focus.mockClear();
  const e = touchEnd(area, [10, 10], [13, 14]);
  expect(e.defaultPrevented).toBe(true);
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
});

it('a two-finger touch does not focus', async () => {
  const area = await mount();
  focus.mockClear();
  const e = touchEnd(area, [10, 10], [10, 10], 2);
  expect(e.defaultPrevented).toBe(false);
  expect(focus).not.toHaveBeenCalled();
});

// F16: the attach and send buttons grow with the text size only up to 56 px; a resize or coming
// back to the app (a new text size) fits the field again without waiting for a keystroke.
it('caps the attach and send buttons at 56 px', async () => {
  await mount();
  const send = host.querySelector('button[aria-label="ส่ง"]')!;
  const attach = host.querySelector('[aria-label="แนบไฟล์"]')!;
  for (const el of [send, attach]) {
    expect(el.getAttribute('class')).toContain('h-[min(3rem,56px)]!');
    expect(el.getAttribute('class')).toContain('w-[min(3rem,56px)]!');
  }
});

it('fits the field again on a resize and on coming back to the app', async () => {
  const area = await mount();
  area.style.height = '999px';
  await act(async () => window.dispatchEvent(new Event('resize')));
  expect(area.style.height).not.toBe('999px');
  area.style.height = '999px';
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  await act(async () => new Promise((r) => requestAnimationFrame(() => r(undefined))));
  expect(area.style.height).not.toBe('999px');
});
