import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildShellManifest } from '../../scripts/shell-manifest.mjs';

// The list the service worker precaches (scripts/shell-manifest.mjs), built over a fake dist/client.

const INDEX_HTML = `<!doctype html><html><head>
<link rel="manifest" href="/manifest.webmanifest" />
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
<link rel="preload" href="/fonts/f/Regular.ttf" as="font" type="font/ttf" crossorigin />
<script type="module" crossorigin src="/assets/index-A.js"></script>
<link rel="stylesheet" crossorigin href="/assets/index-B.css">
</head><body><div id="root"></div></body></html>`;

/** A built app: Regular is named only by index.html, Bold only by the CSS, Thin only by a script. */
const FIXTURE: Record<string, string> = {
  'index.html': INDEX_HTML,
  'assets/index-A.js': 'import("/assets/Lazy-C.js");const thin="/fonts/f/Thin.ttf";',
  'assets/index-B.css': '@font-face{font-family:F;src:url(/fonts/f/Bold.ttf) format("truetype")}body{color:red}',
  'assets/Lazy-C.js': 'export const lazy=1;',
  'fonts/f/Regular.ttf': 'regular-bytes',
  'fonts/f/Bold.ttf': 'bold-bytes',
  'fonts/f/Thin.ttf': 'thin-bytes',
  'fonts/f/Heavy.ttf': 'heavy-bytes',
  'fonts/f/LICENSE.txt': 'OFL',
  'icons/apple-touch-icon.png': 'icon-a',
  'icons/icon-192.png': 'icon-192',
  'manifest.webmanifest': '{"name":"x"}',
  'sw.js': '(function(){})();',
  '_headers': '/sw.js\n  Cache-Control: no-cache\n',
  '.assetsignore': '_headers\n',
  'robots.txt': 'User-agent: *\n',
  // Vite's manifest, for check-dist only: never in the list.
  '.vite/manifest.json': '{"index.html":{"file":"assets/index-A.js","isEntry":true}}',
};

let dir: string;
const write = (rel: string, body: string | Uint8Array) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), body);
};
const fileOf = (path: string) => join(dir, path === '/' ? 'index.html' : path.slice(1));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'shell-manifest-'));
  for (const [rel, body] of Object.entries(FIXTURE)) write(rel, body);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('buildShellManifest', () => {
  it('lists / and every asset as required, and the named fonts, icons and manifest as best-effort', () => {
    const shell = buildShellManifest(dir);
    expect(shell.required).toEqual(['/', '/assets/Lazy-C.js', '/assets/index-A.js', '/assets/index-B.css']);
    expect(shell.optional).toEqual(['/fonts/f/Bold.ttf', '/fonts/f/Regular.ttf', '/icons/apple-touch-icon.png', '/icons/icon-192.png', '/manifest.webmanifest']);
    expect(shell.version).toMatch(/^[0-9a-f]{16}$/);
  });

  it('takes fonts only from the built index.html and CSS: unnamed weights stay out', () => {
    const fonts = buildShellManifest(dir).optional.filter((p) => p.startsWith('/fonts/'));
    expect(fonts).toEqual(['/fonts/f/Bold.ttf', '/fonts/f/Regular.ttf']);
    // Thin is named only inside a script, Heavy nowhere; LICENSE.txt is not a font the page loads.
    for (const out of ['/fonts/f/Thin.ttf', '/fonts/f/Heavy.ttf', '/fonts/f/LICENSE.txt']) expect(fonts).not.toContain(out);
  });

  it('throws when the build names a font the dist does not have', () => {
    write('assets/index-B.css', '@font-face{src:url("/fonts/f/Gone.ttf")}');
    // Its own message, not a bare ENOENT from hashing later.
    expect(() => buildShellManifest(dir)).toThrow(/the build names \/fonts\/f\/Gone\.ttf, which is not in /);
  });

  it('throws without an index.html or without any asset', () => {
    rmSync(join(dir, 'index.html'));
    expect(() => buildShellManifest(dir)).toThrow(/index\.html/);
    write('index.html', INDEX_HTML);
    rmSync(join(dir, 'assets'), { recursive: true });
    expect(() => buildShellManifest(dir)).toThrow(/assets/);
  });

  it('reads the entry assets from index.html: only the /assets URLs it names', () => {
    expect(buildShellManifest(dir).entryAssets).toEqual(['/assets/index-A.js', '/assets/index-B.css']);
  });

  it('lists nothing outside /, the manifest, /assets, /fonts and /icons', () => {
    const shell = buildShellManifest(dir);
    const allowed = (p: string) => p === '/' || p === '/manifest.webmanifest' || /^\/(assets|fonts|icons)\/[^/]/.test(p);
    for (const path of [...shell.required, ...shell.optional, ...shell.entryAssets]) expect(allowed(path), path).toBe(true);
    for (const out of ['/sw.js', '/_headers', '/.assetsignore', '/robots.txt', '/index.html']) {
      expect(shell.required).not.toContain(out);
      expect(shell.optional).not.toContain(out);
    }
  });

  it('gives the same version for the same build, and a new one when one byte of any listed file changes', () => {
    const base = buildShellManifest(dir);
    expect(buildShellManifest(dir).version).toBe(base.version);
    for (const path of [...base.required, ...base.optional]) {
      const original = readFileSync(fileOf(path));
      const changed = Uint8Array.from(original);
      changed[changed.length - 1] ^= 1;
      writeFileSync(fileOf(path), changed);
      expect(buildShellManifest(dir).version, path).not.toBe(base.version);
      writeFileSync(fileOf(path), original);
    }
    expect(buildShellManifest(dir).version).toBe(base.version);
  });

  it('keeps the version when a file it does not list changes', () => {
    const base = buildShellManifest(dir).version;
    for (const rel of ['fonts/f/Heavy.ttf', 'sw.js', '_headers', 'robots.txt']) write(rel, 'changed');
    expect(buildShellManifest(dir).version).toBe(base);
  });
});
