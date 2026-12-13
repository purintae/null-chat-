import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { LoadError, Loading } from '@/client/ui/LoadError';

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it('a load error: the title it is given, the hint, and "ลองใหม่" with its icon, which retries', async () => {
  const retry = vi.fn();
  await act(async () => root.render(<LoadError title="โหลดรายชื่อเพื่อนไม่สำเร็จ" onRetry={retry} />));
  expect(host.querySelector('h2')?.textContent).toBe('โหลดรายชื่อเพื่อนไม่สำเร็จ');
  expect(host.querySelector('p')?.textContent).toBe('ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง');
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent === 'ลองใหม่')!;
  expect(button.querySelector('svg')).not.toBeNull();
  await act(async () => button.click());
  expect(retry).toHaveBeenCalledTimes(1);
  // Never handed the click event: a retry function's own first argument stays its own.
  expect(retry).toHaveBeenCalledWith();
});

it('loading is one status line', async () => {
  await act(async () => root.render(<Loading />));
  const line = host.querySelector('[role="status"]');
  expect(line?.textContent).toBe('กำลังโหลด…');
});
