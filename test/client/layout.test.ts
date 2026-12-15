import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { layoutFor, useLayout } from '@/client/ui/layout';

/** Mounts a probe that prints the layout; `read()` is what a user would see. */
async function mountProbe() {
  const host = document.createElement('div');
  const root = createRoot(host);
  const Probe = () => createElement('span', null, useLayout());
  await act(async () => root.render(createElement(Probe)));
  return { read: () => host.textContent, unmount: () => act(async () => root.unmount()) };
}

/** A matchMedia whose window width the test sets, firing `change` on every query like a browser. */
function fakeWindow(width: number) {
  const listeners = new Set<() => void>();
  const matchMedia = (query: string) => {
    const min = Number(/min-width:\s*(\d+)px/.exec(query)?.[1]);
    return {
      media: query,
      get matches() {
        return width >= min;
      },
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    } as unknown as MediaQueryList;
  };
  const resize = (to: number) => {
    width = to;
    for (const fn of listeners) fn();
  };
  return { matchMedia, resize, listeners };
}

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe('layout', () => {
  beforeAll(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
  });
  afterAll(() => {
    g.IS_REACT_ACT_ENVIRONMENT = false;
  });
  afterEach(() => vi.unstubAllGlobals());

  it('maps widths to layouts at the spec edges', () => {
    expect(layoutFor(393)).toBe('narrow');
    expect(layoutFor(799)).toBe('narrow');
    expect(layoutFor(800)).toBe('wide');
    expect(layoutFor(1279)).toBe('wide');
    expect(layoutFor(1280)).toBe('dock');
  });

  it('useLayout follows the window as it is resized', async () => {
    const win = fakeWindow(393);
    vi.stubGlobal('matchMedia', win.matchMedia);
    const probe = await mountProbe();
    expect(probe.read()).toBe('narrow');
    await act(async () => win.resize(1400));
    expect(probe.read()).toBe('dock');
    await act(async () => win.resize(900));
    expect(probe.read()).toBe('wide');
    await probe.unmount();
    expect(win.listeners.size).toBe(0);
  });

  it('falls back to narrow where matchMedia is missing', async () => {
    vi.stubGlobal('matchMedia', undefined);
    const probe = await mountProbe();
    expect(probe.read()).toBe('narrow');
    await probe.unmount();
  });
});
