// Run by `npm run build` after `vite build`: what dist/client/index.html must carry inline, checked
// in the built file itself (reading the source would not catch the build moving or dropping it).
//  1. The first-paint background for both appearances, before any stylesheet: the `bg` token of
//     src/client/styles.css (light in @theme, dark in its prefers-color-scheme block).
//  2. The stale-chunk guard (src/client/lib/staleChunk.ts), before the entry module script.
//  3. dist/client/sw.js and its no-cache header (below).
import { existsSync, readFileSync } from 'node:fs';

const html = readFileSync(new URL('../dist/client/index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/client/styles.css', import.meta.url), 'utf8');

const failures = [];
const squash = (s) => s.replace(/\s+/g, '').toLowerCase();

const bg = [...css.matchAll(/--color-bg:\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => m[1].toLowerCase());
if (bg.length < 2) failures.push(`expected a light and a dark --color-bg in styles.css, found ${bg.length}`);
const [light, dark] = bg;

const firstStylesheet = html.search(/<link[^>]+rel="stylesheet"/);
const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].filter((m) => firstStylesheet === -1 || m.index < firstStylesheet);
const inline = squash(styles.map((m) => m[1]).join(''));
const darkAt = inline.indexOf('@media(prefers-color-scheme:dark)');
if (!inline.includes(`background-color:${light}`) || (darkAt !== -1 && inline.indexOf(`background-color:${light}`) > darkAt)) {
  failures.push(`no inline first-paint background ${light} (light) before the stylesheet`);
}
if (darkAt === -1 || !inline.slice(darkAt).includes(`background-color:${dark}`)) {
  failures.push(`no inline first-paint background ${dark} in a prefers-color-scheme: dark block`);
}

const guard = html.indexOf('<script data-stale-chunk-guard>');
const entry = html.indexOf('<script type="module"');
if (guard === -1) failures.push('no inline stale-chunk guard (<script data-stale-chunk-guard>)');
else if (entry !== -1 && guard > entry) failures.push('the stale-chunk guard comes after the entry module script');
if (entry === -1) failures.push('no entry module script');

// 3. The service worker (vite.sw.config.ts): one classic script at the root of dist/client, with no
//    static import/export (a classic worker cannot load one), and /sw.js is never cached.
const swUrl = new URL('../dist/client/sw.js', import.meta.url);
if (!existsSync(swUrl)) failures.push('dist/client/sw.js is missing');
else {
  const sw = readFileSync(swUrl, 'utf8');
  if (/(^|[;{}\n])\s*(import\s*(?![(.])[\w{*"'`]|export\s*[\w{*])/.test(sw) || /\bimport\.meta\b/.test(sw)) {
    failures.push('dist/client/sw.js has a static import/export (it must be one self-contained classic script)');
  }
}
const headersUrl = new URL('../dist/client/_headers', import.meta.url);
const headers = existsSync(headersUrl) ? readFileSync(headersUrl, 'utf8') : '';
if (!/^\/sw\.js\s*\n\s+Cache-Control:\s*no-cache/m.test(headers)) failures.push('dist/client/_headers does not give /sw.js "Cache-Control: no-cache"');

if (failures.length > 0) {
  console.error(`dist/client/index.html check failed:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log(`dist/client/index.html: first-paint bg ${light} / ${dark} inline, stale-chunk guard before the entry ✓`);
console.log('dist/client/sw.js: one classic script, no import/export; /sw.js is no-cache ✓');
