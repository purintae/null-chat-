import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import css from '../../src/client/styles.css?raw';
import { AuthFrame, AuthScreen } from '@/client/ui/AuthScreen';
import { WIDE_MIN } from '@/client/ui/layout';

/**
 * F14: on a computer the way in is a 680 px card centred on screen (Jean chose C), from the width
 * where the app turns into its desktop layout. Narrower windows (and very short ones) keep the
 * full-height column, to the px. The media query itself is CSS, so its rules are read from the
 * real stylesheet.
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

/** The body of the block opened by the first match of `header` (braces balanced). */
function blockBody(source: string, header: RegExp): string | null {
  const m = header.exec(source);
  if (!m) return null;
  let depth = 1;
  let i = m.index + m[0].length;
  const start = i;
  while (i < source.length && depth > 0) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') depth--;
    i++;
  }
  return source.slice(start, i - 1);
}

const CARD_MEDIA = new RegExp(String.raw`@media \(min-width: ${WIDE_MIN}px\) and \(min-height: 600px\)\s*\{`);
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');

describe('way-in card (F14)', () => {
  it('the way-in frame carries the card class', async () => {
    await act(async () =>
      root.render(
        <AuthFrame screenKey="a">
          <AuthScreen>x</AuthScreen>
        </AuthFrame>,
      ),
    );
    const frame = host.querySelector('.app-shell');
    expect(frame).not.toBeNull();
    expect(frame!.classList.contains('auth-card')).toBe(true);
  });

  it('is a 680 px card with a line border and 24 px corners, from the wide breakpoint only', () => {
    const source = stripComments(css);
    const media = blockBody(source, CARD_MEDIA);
    expect(media).not.toBeNull();
    const card = blockBody(media!, /\.auth-card\s*\{/);
    expect(card).not.toBeNull();
    expect(card).toContain('height: min(680px, calc(100dvh - 64px))');
    expect(card).toContain('margin-top: max(32px, calc((100dvh - 680px) / 2))');
    expect(card).toContain('border: 1px solid var(--color-line)');
    expect(card).toContain('border-radius: 24px');
    // Nowhere else: below the breakpoint the frame is today's column.
    const outside = source.replace(media!, '');
    expect(outside).not.toMatch(/\.auth-card/);
  });
});
