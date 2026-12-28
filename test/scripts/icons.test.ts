import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The app's own icon. iPhone keeps the picture it had on the day of Add to Home Screen, so a wrong file here
// stays on people's home screens: the sizes and the opaque background are checked, not only the paths.

const read = (path: string) => readFileSync(join('public', path));
const html = readFileSync('index.html', 'utf8');
const manifest = JSON.parse(read('manifest.webmanifest').toString('utf8')) as { icons: { src: string; sizes: string; type: string }[] };

/** Width, height and colour type from a PNG's IHDR. Colour types 4 and 6 carry an alpha channel. */
function png(path: string) {
  const b = read(path);
  expect(b.subarray(1, 4).toString('latin1'), `${path} is a PNG`).toBe('PNG');
  return { size: `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`, alpha: [4, 6].includes(b[25]!) };
}
const linked = (rel: string) => html.match(new RegExp(`<link rel="${rel}"[^>]*href="([^"]+)"`))?.[1];

describe('app icon', () => {
  it('every manifest icon has the size it declares and no transparent parts', () => {
    expect(manifest.icons.map((i) => i.sizes)).toEqual(['192x192', '512x512']);
    for (const icon of manifest.icons) expect(png(icon.src)).toEqual({ size: icon.sizes, alpha: false });
  });

  it('the iPhone icon is 180 px and opaque (iOS paints transparent parts black)', () => {
    expect(png(linked('apple-touch-icon')!)).toEqual({ size: '180x180', alpha: false });
  });

  it('a browser tab has an icon of its own', () => {
    const href = linked('icon');
    expect(href).toBe('/icons/favicon.svg');
    expect(existsSync(join('public', href!))).toBe(true);
  });
});
