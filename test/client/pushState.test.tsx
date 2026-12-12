import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ on: false }));
vi.mock('@/client/push/push', () => ({ pushSupport: () => 'ok', isPushOn: async () => h.on }));
import { usePushState } from '@/client/push/usePushState';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => (h.on = false));

function mount(active: boolean) {
  let last = { on: false };
  const Probe = ({ active }: { active: boolean }) => {
    last = usePushState(active);
    return null;
  };
  const root = createRoot(document.createElement('div'));
  const render = (a: boolean) => act(async () => root.render(<Probe active={a} />));
  return { render: () => render(active), rerender: render, get: () => last, root };
}

describe('usePushState', () => {
  it('reads on mount, on visibilitychange, and when the screen becomes active again', async () => {
    const m = mount(true);
    await m.render();
    expect(m.get().on).toBe(false);

    h.on = true; // changed elsewhere (the More page, the device's settings)
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    expect(m.get().on).toBe(true);

    await m.rerender(false);
    h.on = false;
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    expect(m.get().on).toBe(true); // inactive: not listening
    await m.rerender(true);
    expect(m.get().on).toBe(false); // active again: read again
    await act(async () => m.root.unmount());
  });
});
