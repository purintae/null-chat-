import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Nav } from '@/client/nav/NavProvider';

/**
 * The page header on a desktop window (desktop spec 5.3): 64 px, the title on the left after the
 * room's picture, a trailing slot on the right, no back button on the first page (depth 1) and no
 * bar at all when it would be empty (R9). On the phone it is the old centred bar.
 */
const win = { width: 1024 };
function matchMedia(query: string): MediaQueryList {
  const min = /min-width:\s*(\d+)px/.exec(query)?.[1];
  return {
    media: query,
    get matches() {
      return min !== undefined && win.width >= Number(min);
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  } as unknown as MediaQueryList;
}

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

let host: HTMLDivElement;
let root: Root;
let nav: Nav;
beforeEach(() => {
  vi.stubGlobal('matchMedia', matchMedia);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

/** Renders `children` in a navigator of the window's layout, with one page open over chats. */
async function mount(width: number, children: ReactNode) {
  win.width = width;
  const { NavProvider, NavFromPage, useNav } = await import('@/client/nav/NavProvider');
  const { useLayout } = await import('@/client/ui/layout');
  // As the main area: a page inside NavFromPage stacks what it opens, so `push` here is "from a page".
  function Probe() {
    nav = useNav();
    return null;
  }
  function Frame() {
    return (
      <NavProvider initial={{ name: 'friend', userId: 'u2' }} wide={useLayout() !== 'narrow'}>
        <NavFromPage>
          <Probe />
          {children}
        </NavFromPage>
      </NavProvider>
    );
  }
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Frame />));
}

const back = () => host.querySelector<HTMLElement>('[aria-label="กลับ"]');
const header = () => host.querySelector<HTMLElement>('header');

it('1024 px, depth 1: no back button, the title on the left, leading and trailing in place', async () => {
  const { NavBar } = await import('@/client/ui/TopBar');
  await mount(
    1024,
    <NavBar onBack={() => {}} title="Mint" subtitle="ออนไลน์" leading={<i data-testid="lead" />} trailing={<button type="button">แผง</button>} />,
  );
  expect(nav.depth).toBe(1);
  expect(back()).toBeNull();
  expect(host.querySelector('[data-testid="lead"]')).not.toBeNull();
  expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'แผง')).toBe(true);
  const h = header()!;
  expect(h.className).toContain('h-[64px]');
  expect(h.className).toContain('border-b');
  expect(h.className).toContain('bg-bg');
  expect(host.querySelector('h1')!.textContent).toBe('Mint');
  expect(host.querySelector('h1')!.className).not.toContain('text-center');
  expect(host.querySelector('header p')!.className).toContain('text-[14px]');
  expect(host.querySelector('header p')!.className).toContain('leading-[18px]');
  expect(host.querySelector('[data-scroll-edge]')).toBeNull();
});

it('1024 px, depth 2: the back button is there and goes back', async () => {
  const { NavBar } = await import('@/client/ui/TopBar');
  const onBack = vi.fn();
  await mount(1024, <NavBar onBack={onBack} title="อุปกรณ์" />);
  await act(async () => nav.push({ name: 'friend', userId: 'u3' }));
  expect(nav.depth).toBe(2);
  expect(back()).not.toBeNull();
  await act(async () => back()!.click());
  expect(onBack).toHaveBeenCalled();
});

it('393 px: the phone bar, back button and centred title, and no leading or trailing', async () => {
  const { NavBar } = await import('@/client/ui/TopBar');
  await mount(
    393,
    <NavBar onBack={() => {}} title="Mint" leading={<i data-testid="lead" />} trailing={<button type="button">แผง</button>} />,
  );
  expect(back()).not.toBeNull();
  expect(host.querySelector('[data-testid="lead"]')).toBeNull();
  expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'แผง')).toBe(false);
  expect(header()!.className).not.toContain('h-[64px]');
  expect(host.querySelector('p')!.parentElement!.className).toContain('text-center');
  expect(host.querySelector('[data-scroll-edge]')).not.toBeNull();
});

it('1024 px, depth 1 and nothing to show (no title, no leading, no trailing): no header at all (R9)', async () => {
  const { NavBar } = await import('@/client/ui/TopBar');
  await mount(1024, <NavBar onBack={() => {}} />);
  expect(header()).toBeNull();
  expect(back()).toBeNull();
});

it('393 px with no title: the bar stays, with its back button', async () => {
  const { NavBar } = await import('@/client/ui/TopBar');
  await mount(393, <NavBar onBack={() => {}} />);
  expect(header()).not.toBeNull();
  expect(back()).not.toBeNull();
});

it('PageState on 1024 px follows the depth rule: no back on the first page, one on the second', async () => {
  const { PageState } = await import('@/client/shell/parts');
  await mount(1024, <PageState>กำลังโหลด</PageState>);
  expect(host.textContent).toContain('กำลังโหลด');
  expect(back()).toBeNull();
  expect(header()).toBeNull();
  await act(async () => nav.push({ name: 'friend', userId: 'u3' }));
  expect(back()).not.toBeNull();
});

it('PageState on 393 px keeps its back button', async () => {
  const { PageState } = await import('@/client/shell/parts');
  await mount(393, <PageState>กำลังโหลด</PageState>);
  expect(back()).not.toBeNull();
});

// BR-1: on the desktop the title toggles the room's panel (Figma has no chevron there); the phone's title keeps its ">".
it('1024 px: a tappable title has no chevron; 393 px: it keeps the phone\'s chevron', async () => {
  const { NavBar } = await import('@/client/ui/TopBar');
  const onTitleTap = vi.fn();
  const bar = <NavBar onBack={() => {}} title="Mint" onTitleTap={onTitleTap} />;
  await mount(1024, bar);
  const title = () => header()!.querySelector<HTMLButtonElement>('h1 button');
  expect(title()?.textContent).toBe('Mint');
  expect(title()!.querySelector('svg')).toBeNull();
  await act(async () => title()!.click());
  expect(onTitleTap).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
  host.remove();

  await mount(393, bar);
  expect(title()!.querySelector('svg.lucide-chevron-right')).not.toBeNull();
});
