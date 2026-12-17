import { X } from 'lucide-react';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Banner } from '@/client/ui/Banner';
import { Button, menuTriggerProps } from '@/client/ui/Button';

/**
 * F16: controls sized in rem grow with the iOS text size. A `capped` button stops at sm 40 · md 48 ·
 * lg 56 px (the kit's 2 · 2.5 · 3 rem at 17 px are 34 · 42.5 · 51, so nothing changes at the default
 * size); without it a button is exactly as before. A `compact` Banner is the one-line strip.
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
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function classOf(node: ReactNode, selector = 'button'): Promise<string> {
  await act(async () => root.render(node));
  return host.querySelector(selector)?.getAttribute('class') ?? '';
}

describe('Button capped', () => {
  it('an icon-only lg glass button stops at 56 px both ways', async () => {
    const c = await classOf(<Button size="lg" iconOnly icon={X} label="ส่ง" capped />);
    expect(c).toContain('h-[min(3rem,56px)]!');
    expect(c).toContain('w-[min(3rem,56px)]!');
  });
  it('a labelled sm glass button caps its height only', async () => {
    const c = await classOf(<Button size="sm" label="ตั้งเลย" capped />);
    expect(c).toContain('h-[min(2rem,40px)]!');
    expect(c).not.toContain('w-[min(');
  });
  it('an icon-only sm ghost button stops at 40 px both ways', async () => {
    const c = await classOf(<Button kind="ghost" size="sm" iconOnly icon={X} label="ปิดคำแนะนำ" capped />);
    expect(c).toContain('h-[min(2rem,40px)]!');
    expect(c).toContain('w-[min(2rem,40px)]!');
    // The ghost's px-4 is rem too: without this the circle stays 68 px wide at a 34 px root.
    expect(c).toContain('px-0!');
  });
  it('without capped nothing changes', async () => {
    for (const node of [
      <Button size="lg" iconOnly icon={X} label="ส่ง" />,
      <Button size="sm" label="ตั้งเลย" />,
      <Button kind="ghost" size="sm" iconOnly icon={X} label="ปิด" />,
    ]) {
      expect(await classOf(node)).not.toContain('min(');
    }
  });
});

describe('menuTriggerProps capped', () => {
  it('caps the trigger only when asked', () => {
    const plain = menuTriggerProps('secondary', 'lg');
    expect(plain.className).not.toContain('min(');
    expect(menuTriggerProps('secondary', 'lg', {}).className).toBe(plain.className);
    const capped = menuTriggerProps('secondary', 'lg', { capped: true }).className;
    expect(capped).toContain('h-[min(3rem,56px)]!');
    expect(capped).toContain('w-[min(3rem,56px)]!');
  });
});

describe('Banner compact', () => {
  it('is 8 px top and bottom instead of 12', async () => {
    expect(await classOf(<Banner>คำ</Banner>, '[role="status"]')).toContain('py-[12px]');
    const compact = await classOf(<Banner compact>คำ</Banner>, '[role="status"]');
    expect(compact).toContain('py-[8px]');
    expect(compact).not.toContain('py-[12px]');
  });
});
