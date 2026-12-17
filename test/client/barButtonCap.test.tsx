import { Plus } from 'lucide-react';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BarButton, LargeTitleBar, NavBar } from '@/client/ui/TopBar';

/**
 * The header's glass buttons (back, +) are 3rem, so they grew with the iOS text size: ~100 px at a
 * 34 px root. Like F16's `capped` they stop at 56 px (lg); at 17 px 3rem is 51 px, under the cap,
 * so nothing changes there. The phone bar's side columns and row follow the button, so the title's
 * cell (F15's tap target) gets the room back.
 */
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
  // A phone: no min-width query matches.
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(node: ReactNode) {
  await act(async () => root.render(node));
}
const classOf = (el: Element | null | undefined) => el?.getAttribute('class') ?? '';

describe('BarButton cap', () => {
  it('stops at 56 px both ways, with no side padding', async () => {
    await render(<BarButton icon={Plus} label="แชทใหม่" />);
    const c = classOf(host.querySelector('[aria-label="แชทใหม่"]'));
    expect(c).toContain('h-[min(3rem,56px)]!');
    expect(c).toContain('w-[min(3rem,56px)]!');
    expect(c).toContain('px-0!');
  });

  it('the large-title bar’s + is capped too', async () => {
    await render(<LargeTitleBar title="แชท" action={<BarButton icon={Plus} label="แชทใหม่" />} />);
    expect(classOf(host.querySelector('[aria-label="แชทใหม่"]'))).toContain('w-[min(3rem,56px)]!');
  });
});

describe('NavBar (phone) cap', () => {
  it('caps the back button, the side columns and the row at 56 px', async () => {
    await render(<NavBar onBack={() => {}} title="Mint" subtitle="ออนไลน์" onTitleTap={() => {}} />);
    const back = host.querySelector('[aria-label="กลับ"]');
    expect(classOf(back)).toContain('h-[min(3rem,56px)]!');
    expect(classOf(back)).toContain('w-[min(3rem,56px)]!');
    const row = back?.parentElement;
    expect(classOf(row)).toContain('grid-cols-[min(3rem,56px)_minmax(0,1fr)_min(3rem,56px)]');
    expect(classOf(row)).toContain('min-h-[min(3rem,56px)]');
    // No uncapped 3rem left in the row.
    expect(classOf(row)).not.toContain('grid-cols-[3rem');
    expect(classOf(row)).not.toMatch(/(^|\s)min-h-12(\s|$)/);
  });

  it('keeps F15’s title target: a button in the h1 whose ::after covers the middle cell', async () => {
    let taps = 0;
    await render(<NavBar onBack={() => {}} title="Mint" subtitle="ออนไลน์" onTitleTap={() => taps++} />);
    const title = host.querySelector('h1 button') as HTMLButtonElement;
    expect(title.textContent).toBe('Mint');
    expect(classOf(title)).toContain('after:inset-0');
    expect(classOf(title.closest('[data-title-block]')?.parentElement)).toContain('relative');
    await act(async () => title.click());
    expect(taps).toBe(1);
  });
});
