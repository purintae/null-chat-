import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { QuickSwitcher } from '@/client/components/QuickSwitcher';
import type { SwitchEntry } from '@/client/lib/quickSwitch';

/** The Cmd/Ctrl+K box on its own (desktop spec 7.2): what it lists, the keys, and its words. */
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

const entries: SwitchEntry[] = [
  { roomId: 'r1', name: 'Mint', username: 'mint-aaaaaa', hasMessages: true, preview: 'ข้อความ 5' },
  { roomId: 'r2', name: 'Pim', username: 'pim-bbbbbb', hasMessages: true, preview: 'คุณ: ไปกัน' },
  { roomId: 'r3', name: 'Ploy', username: 'ploy-cccccc', hasMessages: false, preview: 'ยังไม่มีข้อความ ทักทายกันได้เลย' },
];

let host: HTMLDivElement;
let root: Root;
let onOpen: ReturnType<typeof vi.fn<(roomId: string) => void>>;
let onClose: ReturnType<typeof vi.fn<() => void>>;

async function mount() {
  onOpen = vi.fn<(roomId: string) => void>();
  onClose = vi.fn<() => void>();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<QuickSwitcher entries={entries} onOpen={onOpen} onClose={onClose} />));
  await vi.waitFor(() => expect(input()).not.toBeNull());
}
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const input = () => document.querySelector<HTMLInputElement>('[role="combobox"]');
const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const selected = () => options().find((o) => o.getAttribute('aria-selected') === 'true');
const press = (key: string, init: KeyboardEventInit = {}) =>
  act(async () => void input()!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })));
function type(value: string) {
  const el = input()!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  return act(async () => void el.dispatchEvent(new Event('input', { bubbles: true })));
}

it('opens with the search field focused, every room in the order given and the first one selected', async () => {
  await mount();
  await vi.waitFor(() => expect(document.activeElement).toBe(input()));
  expect(input()!.placeholder).toBe('ไปที่แชท…');
  expect(options().map((o) => o.textContent)).toEqual([expect.stringContaining('Mint'), expect.stringContaining('Pim'), expect.stringContaining('Ploy')]);
  expect(selected()?.textContent).toContain('Mint');
  // The combobox points at the selected row, and each row shows the last-message line.
  expect(input()!.getAttribute('aria-activedescendant')).toBe(selected()!.id);
  expect(options()[1]!.textContent).toContain('คุณ: ไปกัน');
  // One group, "แชท", and the key hints under the box.
  expect(document.body.textContent).toContain('แชท');
  for (const hint of ['↑ ↓ เลือก', 'Enter เปิด', 'Esc ปิด']) expect(document.body.textContent).toContain(hint);
});

it('typing "p", then ArrowDown and Enter opens the second room found', async () => {
  await mount();
  await type('p');
  expect(options().map((o) => o.textContent)).toEqual([expect.stringContaining('Pim'), expect.stringContaining('Ploy')]);
  expect(selected()?.textContent).toContain('Pim');
  await press('ArrowDown');
  expect(selected()?.textContent).toContain('Ploy');
  // At the end of the list the selection stays.
  await press('ArrowDown');
  expect(selected()?.textContent).toContain('Ploy');
  await press('Enter');
  expect(onOpen).toHaveBeenCalledExactlyOnceWith('r3');
});

it('ArrowUp goes back, and stops at the first row', async () => {
  await mount();
  await press('ArrowDown');
  await press('ArrowUp');
  await press('ArrowUp');
  expect(selected()?.textContent).toContain('Mint');
  await press('Enter');
  expect(onOpen).toHaveBeenCalledExactlyOnceWith('r1');
});

it('Enter while an IME is composing opens nothing', async () => {
  await mount();
  await press('Enter', { isComposing: true });
  expect(onOpen).not.toHaveBeenCalled();
});

it('a click on a row opens that room', async () => {
  await mount();
  await act(async () => options()[1]!.click());
  expect(onOpen).toHaveBeenCalledExactlyOnceWith('r2');
});

it('Esc closes', async () => {
  await mount();
  await press('Escape');
  await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(onOpen).not.toHaveBeenCalled();
});

it('typing "zz" says nothing matched, quoting the query, and Enter opens nothing', async () => {
  await mount();
  await type('zz');
  expect(options()).toEqual([]);
  expect(document.body.textContent).toContain('ไม่พบแชทที่ชื่อตรงกับ “zz”');
  expect(input()!.hasAttribute('aria-activedescendant')).toBe(false);
  await press('Enter');
  expect(onOpen).not.toHaveBeenCalled();
});
