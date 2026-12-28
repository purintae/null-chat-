import { describe, expect, it } from 'vitest';
import css from '../../src/client/styles.css?raw';
import { FAILED_BUBBLE_OPACITY, MINE_QUOTE_INSET } from '@/client/lib/room';
import { MARK } from '@/client/ui/Marked';
import { TAB_ICON } from '@/client/ui/TabBar';

// Reads the real stylesheet so future token edits are guarded (no copied table).
function blockBody(source: string, header: RegExp): string {
  const m = header.exec(source);
  if (!m) return '';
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

function colors(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--color-([a-z-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    out[m[1]] = m[2];
  }
  return out;
}

const light = colors(blockBody(css, /@theme\s*\{/));
const dark = colors(blockBody(blockBody(css, /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{/), /:root\s*\{/));

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT_PAIRS: [string, string][] = [
  ['ink', 'bg'],
  ['sub', 'bg'],
  ['sub', 'bubble-peer'],
  ['ink', 'bubble-peer'],
  ['on-mine', 'bubble-mine'],
  ['mine-meta', 'bubble-mine'],
  ['peer-meta', 'bubble-peer'],
  ['on-primary', 'primary'],
  ['placeholder', 'field-fill'],
  ['ink', 'field-fill'],
  ['danger', 'bg'],
  ['on-primary', 'danger'],
  ['ink', 'attention'],
  ['sub', 'surface'],
  ['ink', 'surface'],
  // A menu out of a `secondary` button (menuTriggerProps in src/client/ui/Button.tsx) is glass in
  // `chip`: its rows in `ink`, a row's second line in `sub`, a destructive one in `danger`.
  ['ink', 'chip'],
  ['sub', 'chip'],
  ['danger', 'chip'],
];
const GRAPHIC_PAIRS: [string, string][] = [
  ['online', 'bg'],
  ['field-stroke', 'bg'],
  ['field-stroke', 'surface'],
  ['field-stroke', 'field-fill'],
  ['danger', 'field-fill'],
  // The plain Switch these guarded is gone: SwitchRow now draws the kit's Switch, whose off track
  // and knob are the kit's own colours and are not checked here (accepted, README › Liquid Glass).
  // The pairs stay for what still uses them: `sub` edges and `primary` on the page and in groups.
  ['sub', 'bg'],
  ['sub', 'surface'],
  ['sub', 'field'],
  ['primary', 'bg'],
  ['primary', 'surface'],
];

const TOKENS = [
  'bg', 'surface', 'chip', 'bubble-peer', 'bubble-mine', 'on-mine', 'mine-meta', 'peer-meta',
  'line', 'ink', 'sub', 'primary', 'on-primary', 'field', 'field-fill', 'field-stroke', 'placeholder',
  'avatar', 'attention', 'online', 'danger',
];

describe('design token contrast', () => {
  it('defines all required tokens for light and dark', () => {
    for (const t of TOKENS) {
      expect(light[t], `light ${t}`).toBeDefined();
      expect(dark[t], `dark ${t}`).toBeDefined();
    }
  });

  for (const [mode, palette] of [['light', light], ['dark', dark]] as const) {
    describe(mode, () => {
      for (const [fg, bg] of TEXT_PAIRS) {
        it(`${fg} on ${bg} >= 4.5`, () => {
          expect(contrast(palette[fg], palette[bg])).toBeGreaterThanOrEqual(4.5);
        });
      }
      for (const [fg, bg] of GRAPHIC_PAIRS) {
        it(`${fg} on ${bg} >= 3`, () => {
          expect(contrast(palette[fg], palette[bg])).toBeGreaterThanOrEqual(3);
        });
      }
    });
  }
});

/** `fg` at `alpha` over `bg`, as one opaque colour (what an opacity or an /alpha token draws). */
function over(fg: string, bg: string, alpha: number): string {
  const ch = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
  return `#${[1, 3, 5]
    .map((i) => Math.round(ch(fg, i) * alpha + ch(bg, i) * (1 - alpha)).toString(16).padStart(2, '0'))
    .join('')}`;
}

// A failed send fades its whole bubble (MessageItem), so its text blends into the page too.
describe('failed send bubble stays readable', () => {
  for (const [mode, p] of [['light', light], ['dark', dark]] as const) {
    it(`${mode}: its text >= 4.5`, () => {
      const text = over(p['on-mine'], p.bg, FAILED_BUBBLE_OPACITY);
      const bubble = over(p['bubble-mine'], p.bg, FAILED_BUBBLE_OPACITY);
      expect(contrast(text, bubble)).toBeGreaterThanOrEqual(4.5);
    });
    it(`${mode}: a reply quote's text inside it >= 4.5`, () => {
      const inset = over(p['on-mine'], p['bubble-mine'], MINE_QUOTE_INSET);
      const text = over(p['on-mine'], p.bg, FAILED_BUBBLE_OPACITY);
      expect(contrast(text, over(inset, p.bg, FAILED_BUBBLE_OPACITY))).toBeGreaterThanOrEqual(4.5);
    });
  }
});

// The tab bar's selected tab is told apart by more than the lens colour (spec 13, WCAG 1.4.11).
describe('tab bar: the selected icon', () => {
  const token = (className: string) => /\btext-([a-z-]+)/.exec(className)?.[1] ?? '';
  it('is heavier than the others and in another token', () => {
    expect(TAB_ICON.selected.strokeWidth).toBeGreaterThan(TAB_ICON.idle.strokeWidth);
    expect(token(TAB_ICON.selected.className)).not.toBe(token(TAB_ICON.idle.className));
  });
  for (const [mode, p] of [['light', light], ['dark', dark]] as const) {
    it(`${mode}: selected >= 3 on its lens (chip), the bar (field) and the page (bg); the others >= 3 on the bar and the page`, () => {
      const selected = p[token(TAB_ICON.selected.className)]!;
      const idle = p[token(TAB_ICON.idle.className)]!;
      for (const under of ['chip', 'field', 'bg']) expect(contrast(selected, p[under]!), `selected on ${under}`).toBeGreaterThanOrEqual(3);
      for (const under of ['field', 'bg']) expect(contrast(idle, p[under]!), `idle on ${under}`).toBeGreaterThanOrEqual(3);
    });
  }
});

// A found word (search) is bold, in the colour of the words around it, on a fill of that same colour laid thinly
// over what they lie on: a result row (`chip` under a pointer), a peer's bubble and mine. Thai tone marks stick out
// of any fill, so a mark that had a colour of its own would lose them.
it('marks pass AA in both themes on the page and both bubbles', () => {
  expect(MARK).toContain('text-inherit');
  const alpha = Number(/\bbg-current\/(\d+)\b/.exec(MARK)![1]) / 100;
  for (const [text, under] of [['ink', 'bg'], ['ink', 'chip'], ['ink', 'bubble-peer'], ['on-mine', 'bubble-mine']] as const) {
    for (const [mode, p] of [['light', light], ['dark', dark]] as const) {
      const fill = over(p[text]!, p[under]!, alpha);
      expect(contrast(p[text]!, fill), `${mode}: ${text} on its mark on ${under}`).toBeGreaterThanOrEqual(4.5);
      // It is seen: `chip` on the dark page, 1.3, was not.
      expect(contrast(fill, p[under]!), `${mode}: the mark on ${under}`).toBeGreaterThanOrEqual(1.45);
    }
  }
});

describe('media tokens (Figma media/bg, media/ink)', () => {
  it('are declared once, the same in both themes (not in the dark block)', () => {
    expect(light['media-bg']).toBe('#0e0c0a');
    expect(light['media-ink']).toBe('#f5f2ed');
    expect(dark['media-bg']).toBeUndefined();
    expect(dark['media-ink']).toBeUndefined();
  });
  it('ink on the bg sheet passes AA, and on its lightest laid over a white picture (55%) passes 3 for large type', () => {
    expect(contrast(light['media-ink'], light['media-bg'])).toBeGreaterThanOrEqual(4.5);
    const over = (alpha: number) => '#' + [1, 3, 5].map((i) => Math.round(alpha * parseInt(light['media-bg'].slice(i, i + 2), 16) + (1 - alpha) * 255).toString(16).padStart(2, '0')).join('');
    expect(contrast(light['media-ink'], over(0.55))).toBeGreaterThanOrEqual(3);
    expect(contrast(light['media-ink'], over(0.65))).toBeGreaterThanOrEqual(4.5);
  });
});

for (const [mode, p] of [['light', light], ['dark', dark]] as const) {
  it(`reaction counts and overflow stay readable on ${mode} glass`, () => {
    for (const backdrop of [p.bg, p.surface]) {
      expect(contrast(p.ink, over(p.field, backdrop, 0.7))).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(p['on-primary'], p.primary)).toBeGreaterThanOrEqual(4.5);
  });
}
