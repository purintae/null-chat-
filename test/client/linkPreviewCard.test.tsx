import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import type { LinkPreview } from '@/shared/files';
import { LinkPreviewCard } from '@/client/components/LinkPreviewCard';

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

const base: LinkPreview = {
  url: 'https://www.example.com/page',
  title: 'หัวข้อ',
  description: 'รายละเอียด',
  siteName: null,
  image: { id: 'img1', width: 100, height: 50 },
};
async function show(p: LinkPreview, words?: string[]) {
  await act(async () => root.render(<LinkPreviewCard preview={p} mine={false} words={words} tabStop time={<time>14:02</time>} onLinkClick={() => {}} />));
}
const link = () => host.querySelector('a')!;

it('the link opens in a new tab with noopener noreferrer', async () => {
  await show(base);
  expect(link().getAttribute('target')).toBe('_blank');
  expect(link().getAttribute('rel')).toBe('noopener noreferrer');
});

it('the link is named by the title, else the host without www', async () => {
  await show(base);
  expect(link().getAttribute('aria-label')).toBe('หัวข้อ');
  await show({ ...base, title: null });
  expect(link().getAttribute('aria-label')).toBe('example.com');
});

it('the time is outside the link', async () => {
  await show(base);
  expect(host.querySelector('time')).not.toBeNull();
  expect(link().contains(host.querySelector('time'))).toBe(false);
});

it('a failed image falls back to the divider layout', async () => {
  await show(base);
  const img = host.querySelector('img')!;
  expect(img.getAttribute('src')).toBe('/api/files/img1');
  expect(host.querySelector('.h-px')).toBeNull();
  await act(async () => {
    img.dispatchEvent(new Event('error'));
  });
  expect(host.querySelector('img')).toBeNull();
  expect(host.querySelector('.h-px')).not.toBeNull();
});

it('a picture that failed (offline) tries again once the network is back', async () => {
  await show(base);
  await act(async () => {
    host.querySelector('img')!.dispatchEvent(new Event('error'));
  });
  expect(host.querySelector('img')).toBeNull();
  await act(async () => {
    window.dispatchEvent(new Event('online'));
  });
  expect(host.querySelector('img')?.getAttribute('src')).toBe('/api/files/img1');
  expect(host.querySelector('.h-px')).toBeNull();
});

it('a found word is marked in the title, all of which then shows, and in neither the site nor the description', async () => {
  const p = { ...base, title: 'สรุป Domain ใหม่', description: 'domain เก่า', siteName: 'Domain' };
  const title = () => [...host.querySelectorAll('span')].find((el) => el.textContent === 'สรุป Domain ใหม่')!;
  await show(p);
  expect([host.querySelector('mark'), title().className.includes('line-clamp-2')]).toEqual([null, true]);
  await show(p, ['domain']);
  expect([...host.querySelectorAll('mark')].map((el) => el.textContent)).toEqual(['Domain']);
  expect(title().querySelector('mark')).not.toBeNull();
  expect(title().className).not.toContain('line-clamp');
  expect(link().getAttribute('aria-label')).toBe('สรุป Domain ใหม่');
  await show(p, ['สวัสดี']);
  expect([host.querySelector('mark'), title().className.includes('line-clamp-2')]).toEqual([null, true]);
});

it("the title's lines stand further apart as its text grows", async () => {
  await show(base, ['หัวข้อ']);
  const title = host.querySelector('mark')!.parentElement!;
  // A line height in px stays as it is at twice the text size, and the lines overlap.
  expect(title.className).toMatch(/\btext-secondary\/\[[\d.]+\](?= |$)/);
});
