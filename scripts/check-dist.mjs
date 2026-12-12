// Run by `npm run build` after `vite build`: what dist/client/index.html must carry inline, checked
// in the built file itself (reading the source would not catch the build moving or dropping it).
//  1. The first-paint background for both appearances, before any stylesheet: the `bg` token of
//     src/client/styles.css (light in @theme, dark in its prefers-color-scheme block).
//  2. The stale-chunk guard (src/client/lib/staleChunk.ts), before the entry module script.
//  3. dist/client/sw.js and its no-cache header (below).
//  4. The offline shell list embedded in sw.js equals the build (scripts/shell-manifest.mjs).
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { buildShellManifest } from './shell-manifest.mjs';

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
let shell = null;
if (!existsSync(swUrl)) failures.push('dist/client/sw.js is missing');
else {
  const sw = readFileSync(swUrl, 'utf8');
  if (/(^|[;{}\n])\s*(import\s*(?![(.])[\w{*"'`]|export\s*[\w{*])/.test(sw) || /\bimport\.meta\b/.test(sw)) {
    failures.push('dist/client/sw.js has a static import/export (it must be one self-contained classic script)');
  }
  shell = checkShell(sw);
}
const headersUrl = new URL('../dist/client/_headers', import.meta.url);
const headers = existsSync(headersUrl) ? readFileSync(headersUrl, 'utf8') : '';
if (!/^\/sw\.js\s*\n\s+Cache-Control:\s*no-cache/m.test(headers)) failures.push('dist/client/_headers does not give /sw.js "Cache-Control: no-cache"');

/**
 * 4. The list sw.js carries (vite.sw.config.ts embeds it as a JSON string literal, parsed by sw.ts)
 *    must equal the list built again from dist/client now: `/` and every file under assets/, the
 *    fonts the build names, icons and manifest, and the same version. Nothing under /api, and only
 *    the build's own static paths. Any string literal quoting the minifier picks is read back as JS.
 */
function checkShell(sw) {
  const literal = /JSON\.parse\(\s*(`(?:[^`\\$]|\\[\s\S]|\$(?!\{))*`|'(?:[^'\\\n]|\\[\s\S])*'|"(?:[^"\\\n]|\\[\s\S])*")\s*\)/g;
  const embedded = [...sw.matchAll(literal)]
    .map((m) => {
      try {
        return JSON.parse(runInNewContext(m[1]));
      } catch {
        return null;
      }
    })
    .filter((v) => v !== null && typeof v === 'object' && typeof v.version === 'string');
  if (embedded.length !== 1) {
    failures.push(`dist/client/sw.js: expected one embedded shell list, found ${embedded.length}`);
    return null;
  }
  const [got] = embedded;
  // A builder error (a font the build names but the dist lacks, no index.html…) is one failure line.
  let want = null;
  try {
    want = buildShellManifest(fileURLToPath(new URL('../dist/client', import.meta.url)));
  } catch (err) {
    failures.push(`dist/client: the shell list cannot be built to compare with sw.js: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (want !== null && JSON.stringify(got) !== JSON.stringify(want)) {
    failures.push(`dist/client/sw.js: the embedded shell list is not this build's\n  sw.js: ${JSON.stringify(got)}\n  build: ${JSON.stringify(want)}`);
  }
  const required = new Set(got.required ?? []);
  if (!required.has('/')) failures.push('dist/client/sw.js: the shell list has no /');
  for (const path of want?.required ?? []) if (!required.has(path)) failures.push(`dist/client/sw.js: the shell list lacks ${path}`);
  for (const path of got.entryAssets ?? []) if (!required.has(path)) failures.push(`dist/client/sw.js: entry asset ${path} is not precached`);
  if ((got.entryAssets ?? []).length === 0) failures.push('dist/client/sw.js: the shell list names no entry asset');
  const allowed = (p) => p === '/' || p === '/manifest.webmanifest' || /^\/(assets|fonts|icons)\/[^/]/.test(p);
  for (const path of [...(got.required ?? []), ...(got.optional ?? [])]) {
    if (path === '/api' || path.startsWith('/api/') || !allowed(path)) failures.push(`dist/client/sw.js: the shell list must not hold ${path}`);
  }
  return got;
}

if (failures.length > 0) {
  console.error(`dist/client/index.html check failed:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log(`dist/client/index.html: first-paint bg ${light} / ${dark} inline, stale-chunk guard before the entry ✓`);
console.log('dist/client/sw.js: one classic script, no import/export; /sw.js is no-cache ✓');
console.log(`dist/client/sw.js: shell ${shell.version}, ${shell.required.length} required + ${shell.optional.length} best-effort files = the build, nothing under /api ✓`);
