import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import css from '../../src/client/styles.css?raw';
import { AuthFrame, AuthScreen } from '@/client/ui/AuthScreen';
import { BottomSheet } from '@/client/ui/BottomSheet';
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

/**
 * A sheet opened from a way-in screen (the set-a-password sheet after signing up) is a centred
 * dialog over the card on a computer (Jean chose B), not a sheet rising from the window's bottom.
 * The sheet is portalled out of the card, so the frame tells it where it is and CSS does the rest.
 */
describe('way-in sheet (dialog on a computer)', () => {
  const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  const sheet = () => document.querySelector('[data-slot="drawer-content"]');
  const open = (
    <BottomSheet open title="ตั้งรหัสผ่าน" onClose={() => {}}>
      <p>x</p>
    </BottomSheet>
  );

  it('is marked as the way-in sheet inside the way-in frame', async () => {
    await act(async () =>
      root.render(
        <AuthFrame screenKey="a">
          <AuthScreen>{open}</AuthScreen>
        </AuthFrame>,
      ),
    );
    await settle();
    expect(sheet()).not.toBeNull();
    expect(sheet()!.hasAttribute('data-way-in')).toBe(true);
  });

  it('is not marked anywhere else (the signed-in app keeps its sheets)', async () => {
    await act(async () => root.render(open));
    await settle();
    expect(sheet()).not.toBeNull();
    expect(sheet()!.hasAttribute('data-way-in')).toBe(false);
  });

  it('is a centred 480 px dialog with round corners and no slide, in the card media query only', () => {
    const source = stripComments(css);
    const media = blockBody(source, CARD_MEDIA);
    expect(media).not.toBeNull();
    expect(media).toMatch(/\[data-slot="drawer-viewport"\]:has\(> \[data-way-in\]\)\s*\{[^}]*justify-content: center !important/);
    const dialog = blockBody(media!, /\[data-way-in\]\s*\{/);
    expect(dialog).not.toBeNull();
    expect(dialog).toContain('max-width: 480px');
    expect(dialog).toContain('border-radius: 28px');
    expect(dialog).toContain('translate: none !important');
    expect(dialog).toContain('opacity: var(--drawer-progress)');
    // Below the breakpoint (phones) the sheet is unchanged.
    const outside = source.replace(media!, '');
    expect(outside).not.toMatch(/data-way-in/);
  });
});
