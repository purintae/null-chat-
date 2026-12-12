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
  disabledReason: null,
  waiting: false,
  replyTo: null,
  editing: null,
  onSend: () => true,
  onSendFiles: () => ({ refused: [] }),
  onEdit: () => true,
  onCancel: () => {},
  onTyping: () => {},
  ...o,
});
const mount = async (o: Over = {}) => {
  await act(async () => root.render(<Composer {...props(o)} />));
  return host.querySelector('textarea') as HTMLTextAreaElement;
};
const touchEnd = (el: HTMLElement) => {
  const e = new Event('touchend', { bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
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
  await act(async () => root.render(<Composer {...props({ replyTo: { name: 'a', text: 'hi' } })} />));
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
});

it('editing focuses the field without scrolling', async () => {
  await mount();
  focus.mockClear();
  await act(async () => root.render(<Composer {...props({ editing: { id: 'm1', text: 'old' } })} />));
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
});
