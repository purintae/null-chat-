// The offline app shell's file list, read from the built app in dist/client. vite.sw.config.ts embeds it
// in sw.js (so it runs after the app build: the list exists only then); scripts/check-dist.mjs builds
// it again and checks that sw.js carries exactly this. The SW side is src/sw/handlers.ts (ShellManifest).
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Every file under `dir`, as `/`-joined paths relative to it, sorted; none when it is missing. */
function filesUnder(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1).split(/[\\/]/).join('/'))
    .sort();
}

const unique = (list) => [...new Set(list)].sort();

/**
 * required: `/` (the built index.html) and every file under /assets — the install fails without any.
 * optional: the /fonts files the built index.html or CSS name (not every weight in public/), the icons
 * and the web manifest — best-effort at install. entryAssets: the /assets URLs index.html names, which
 * the fetched `/` must name too. version: a short SHA-256 over every path and its bytes.
 */
export function buildShellManifest(clientDir) {
  const fileOf = (path) => join(clientDir, path === '/' ? 'index.html' : path.slice(1));
  if (!existsSync(fileOf('/'))) throw new Error(`${fileOf('/')} is missing: build the app before the service worker`);
  const html = readFileSync(fileOf('/'), 'utf8');

  const assets = filesUnder(join(clientDir, 'assets')).map((name) => `/assets/${name}`);
  if (assets.length === 0) throw new Error(`no files under ${join(clientDir, 'assets')}`);
  const css = assets.filter((path) => path.endsWith('.css')).map((path) => readFileSync(fileOf(path), 'utf8'));

  const fonts = unique([html, ...css].flatMap((text) => text.match(/\/fonts\/[^"'()\s?#]+/g) ?? []));
  for (const font of fonts) if (!existsSync(fileOf(font))) throw new Error(`the build names ${font}, which is not in ${clientDir}`);
  const icons = filesUnder(join(clientDir, 'icons')).map((name) => `/icons/${name}`);
  const webManifest = existsSync(fileOf('/manifest.webmanifest')) ? ['/manifest.webmanifest'] : [];

  const required = ['/', ...assets];
  const optional = [...fonts, ...icons, ...webManifest];
  const entryAssets = unique(html.match(/\/assets\/[^"'\s?#>]+/g) ?? []);

  const hash = createHash('sha256');
  for (const path of [...required, ...optional]) {
    const bytes = readFileSync(fileOf(path));
    hash.update(`${path}\0${bytes.length}\0`);
    hash.update(bytes);
  }
  return { version: hash.digest('hex').slice(0, 16), required, optional, entryAssets };
}
