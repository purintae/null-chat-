import { Plus } from 'lucide-react';
import { StrictMode, act, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Button } from '@/client/ui/Button';
import { BarButton } from '@/client/ui/TopBar';
import { GlassScope } from '@/client/ui/GlassScope';

// Observe the actual switch used by the kit's cohesion pool, without requiring WebGL.
vi.mock('@/components/liquid-glass/glass-layer', () => ({
  GlassLayer: ({ swell = true }) => <span data-swell={swell} />,
  GlassSwap: ({ children }: { children: ReactNode }) => children,
}));

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const active = () => [...document.querySelectorAll('[data-swell="true"]')]
  .map(el => el.parentElement?.getAttribute('aria-label') ?? el.parentElement?.textContent);

async function render(overlays?: ReactNode) {
  await act(async () => root.render(
    <StrictMode>
      <BarButton icon={Plus} label="เพิ่ม" />
      <Button label="ส่ง" />
      {overlays}
    </StrictMode>,
  ));
}

it('keeps the same hosts and restores the previous layer through nested portals', async () => {
  const sheet = (confirm: boolean) => (
    <GlassScope>
      <Button label="ส่งต่อ" disabled />
      {confirm && createPortal(
        <GlassScope>
          <Button label="อยู่หน้านี้" />
          <Button label="ยกเลิกการส่งต่อ" kind="danger" />
        </GlassScope>, document.body,
      )}
    </GlassScope>
  );
  await render();
  const opener = host.querySelector('button')!;
  opener.focus();
  expect(active()).toEqual(['เพิ่ม', 'ส่ง']);
  await render(sheet(true));
  expect(active()).toEqual(['อยู่หน้านี้', 'ยกเลิกการส่งต่อ']);
  await render(sheet(false));
  expect(active()).toEqual(['ส่งต่อ']);
  await render();
  expect(active()).toEqual(['เพิ่ม', 'ส่ง']);
  expect(document.activeElement).toBe(opener);
  expect(host.querySelector('button')).toBe(opener);
});

it('removing an older sheet does not reactivate the page under its replacement', async () => {
  const layers = (first: boolean, second: boolean) => (
    <>
      {first && <GlassScope><Button label="เก่า" /></GlassScope>}
      <GlassScope active={second}><Button label="ใหม่" /></GlassScope>
    </>
  );
  await render(layers(true, false));
  expect(active()).toEqual(['เก่า']);
  await render(layers(true, true));
  expect(active()).toEqual(['ใหม่']);
  await render(layers(false, true));
  expect(active()).toEqual(['ใหม่']);
  await render(layers(false, false));
  expect(active()).toEqual(['เพิ่ม', 'ส่ง', 'ใหม่']);
});
