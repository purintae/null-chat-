// Run by `npm run build` after `vite build`: what dist/client/index.html must carry inline, checked
// in the built file itself (reading the source would not catch the build moving or dropping it).
//  1. The first-paint background for both appearances, before any stylesheet: the `bg` token of
//     src/client/styles.css (light in @theme, dark in its prefers-color-scheme block).
//  2. The stale-chunk guard (src/client/lib/staleChunk.ts), before the entry module script.
//  3. dist/client/sw.js and its no-cache header (below).
//  4. The offline shell list embedded in sw.js equals the build (scripts/shell-manifest.mjs).
//  5. The start JS when signed in, measured from Vite's manifest, under its budget; no JS chunk over
//     Vite's 500 kB warning; and the manifest itself kept out of the deployed assets.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { buildShellManifest } from './shell-manifest.mjs';
import { startFiles } from './start-size.mjs';

/** The signed-in start JS, gzipped (Task 25; the UI plan's end was 236 KB). */
const START_JS_BUDGET = 236_000;
/** No JS chunk over this, raw: Vite's own "chunks are larger than 500 kB" warning (build.chunkSizeWarningLimit). */
const CHUNK_MAX_BYTES = 500_000;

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

/**
 * 5. The JS a signed-in start loads before anything shows: the entry chunk (the one index.html runs) and
 *    every chunk it imports statically, recursively (scripts/start-size.mjs; not its dynamic imports:
 *    those load on demand).
 *    Sizes are each file gzipped as served, by Node's zlib at its default level; kB = 1000 bytes. The sum
 *    must stay under START_JS_BUDGET, and no JS file of the build may be over CHUNK_MAX_BYTES raw. Also
 *    printed: the five largest JS chunks by gzip. The manifest (dist/client/.vite/, vite.config.ts) is for this
 *    check only: it must not be uploaded as an asset, so the built .assetsignore must ignore /.vite/
 *    (public/.assetsignore; wrangler reads it). The shell list (4) holds only /, /assets, /fonts, /icons
 *    and the web manifest, so it never names it.
 */
function measureStart() {
  const manifestUrl = new URL('../dist/client/.vite/manifest.json', import.meta.url);
  if (!existsSync(manifestUrl)) {
    failures.push('dist/client/.vite/manifest.json is missing (build.manifest for the client build, vite.config.ts)');
    return null;
  }
  const ignoreUrl = new URL('../dist/client/.assetsignore', import.meta.url);
  const ignores = existsSync(ignoreUrl) ? readFileSync(ignoreUrl, 'utf8').split(/\r?\n/).map((l) => l.trim()) : null;
  if (ignores === null) failures.push('dist/client/.assetsignore is missing: wrangler would upload /.vite/ (the build manifest) as an asset');
  else if (!ignores.includes('/.vite/') && !ignores.includes('.vite')) failures.push('dist/client/.assetsignore does not keep /.vite/ (the build manifest) out of the deployed assets');

  const manifest = JSON.parse(readFileSync(manifestUrl, 'utf8'));
  const entry = manifest['index.html'];
  if (!entry?.isEntry) {
    failures.push('dist/client/.vite/manifest.json: no index.html entry');
    return null;
  }
  if (!html.includes(`/${entry.file}"`)) failures.push(`the manifest's entry ${entry.file} is not the script index.html loads`);
  const gz = (file) => gzipSync(readFileSync(new URL(`../dist/client/${file}`, import.meta.url))).length;
  const { files, missing } = startFiles(manifest);
  for (const key of missing) failures.push(`dist/client/.vite/manifest.json: ${key} is imported but not listed`);
  const start = files.reduce((sum, file) => sum + gz(file), 0);
  if (start >= START_JS_BUDGET) {
    failures.push(`start JS (signed in) is ${start} bytes gzip (${files.join(', ')}): over the ${START_JS_BUDGET}-byte budget`);
  }
  const chunks = readdirSync(new URL('../dist/client/assets/', import.meta.url))
    .filter((name) => name.endsWith('.js'))
    .map((name) => ({ name, raw: readFileSync(new URL(`../dist/client/assets/${name}`, import.meta.url)).length, bytes: gz(`assets/${name}`) }));
  for (const c of chunks) if (c.raw > CHUNK_MAX_BYTES) failures.push(`assets/${c.name} is ${c.raw} bytes raw: over ${CHUNK_MAX_BYTES} (Vite's chunk size warning)`);
  const largest = [...chunks].sort((a, b) => b.bytes - a.bytes).slice(0, 5);
  const biggestRaw = Math.max(...chunks.map((c) => c.raw));
  return { start, statics: files.length - 1, largest, biggestRaw };
}
const start = measureStart();

if (failures.length > 0) {
  console.error(`dist/client/index.html check failed:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log(`dist/client/index.html: first-paint bg ${light} / ${dark} inline, stale-chunk guard before the entry ✓`);
console.log('dist/client/sw.js: one classic script, no import/export; /sw.js is no-cache ✓');
console.log(`dist/client/sw.js: shell ${shell.version}, ${shell.required.length} required + ${shell.optional.length} best-effort files = the build, nothing under /api ✓`);
const kB = (bytes) => `${(bytes / 1000).toFixed(2)} kB`;
console.log(`start JS (signed in): ${kB(start.start)} gzip = entry + ${start.statics} static chunk${start.statics === 1 ? '' : 's'}, under ${kB(START_JS_BUDGET)} ✓`);
console.log(`largest JS chunk raw: ${kB(start.biggestRaw)}, none over ${kB(CHUNK_MAX_BYTES)} ✓`);
console.log(`largest JS chunks (gzip): ${start.largest.map((c) => `${c.name} ${kB(c.bytes)}`).join(' · ')}`);
console.log('dist/client/.vite/manifest.json: not deployed (.assetsignore /.vite/), not in the shell list ✓');
