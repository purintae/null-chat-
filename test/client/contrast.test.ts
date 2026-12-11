import { describe, expect, it } from 'vitest';
import css from '../../src/client/styles.css?raw';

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
  ['placeholder', 'field'],
  ['danger', 'bg'],
  ['on-primary', 'danger'],
  ['ink', 'attention'],
  ['sub', 'surface'],
];
const GRAPHIC_PAIRS: [string, string][] = [
  ['online', 'bg'],
  // Switch (src/client/ui/Switch.tsx): the off track's edge on the page and in list groups,
  // the off knob on the off track's fill, and the on track on the page and in list groups.
  ['sub', 'bg'],
  ['sub', 'surface'],
  ['sub', 'field'],
  ['primary', 'bg'],
  ['primary', 'surface'],
];

const TOKENS = [
  'bg', 'surface', 'chip', 'bubble-peer', 'bubble-mine', 'on-mine', 'mine-meta', 'peer-meta',
  'line', 'ink', 'sub', 'primary', 'on-primary', 'field', 'field-stroke', 'placeholder',
  'avatar', 'attention', 'online', 'danger',
];

describe('design token contrast', () => {
  it('defines all 20 tokens for light and dark', () => {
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
