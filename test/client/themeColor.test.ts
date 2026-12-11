import { afterEach, describe, expect, it } from 'vitest';
import { followThemeColor } from '@/client/lib/themeColor';

/** A matchMedia whose dark flag the test flips, firing `change` on the scheme query like a browser. */
function fakeMedia() {
  let dark = false;
  const listeners = new Set<() => void>();
  const matchMedia = (query: string) =>
    ({
      media: query,
      get matches() {
        if (query.includes('dark')) return dark;
        if (query.includes('light')) return !dark;
        return false;
      },
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    }) as unknown as MediaQueryList;
  const flip = (to: boolean) => {
    dark = to;
    for (const fn of listeners) fn();
  };
  return { matchMedia, flip, listeners };
}

const metas = () => [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map((m) => [m.getAttribute('media'), m.getAttribute('content')]);

describe('followThemeColor', () => {
  afterEach(() => {
    document.head.innerHTML = '';
  });

  it('keeps the media pair until a switch, then one meta follows the scheme', () => {
    document.head.innerHTML = `
      <meta name="theme-color" media="(prefers-color-scheme: light)" content="L" />
      <meta name="theme-color" media="(prefers-color-scheme: dark)" content="D" />`;
    const media = fakeMedia();
    const stop = followThemeColor(document, media.matchMedia);
    expect(metas()).toEqual([
      ['(prefers-color-scheme: light)', 'L'],
      ['(prefers-color-scheme: dark)', 'D'],
    ]);
    media.flip(true);
    expect(metas()).toEqual([[null, 'D']]);
    media.flip(false);
    expect(metas()).toEqual([[null, 'L']]);
    stop();
    expect(media.listeners.size).toBe(0);
  });

  it('does nothing without the pair', () => {
    const media = fakeMedia();
    followThemeColor(document, media.matchMedia);
    expect(media.listeners.size).toBe(0);
    expect(metas()).toEqual([]);
  });
});
