import { fileURLToPath } from 'node:url';
import { defineConfig, type UserConfig } from 'vite';
import { buildShellManifest } from './scripts/shell-manifest.mjs';

/**
 * The service worker is built apart from the app: a second build into dist/client, after the first
 * (it must not empty the folder). IIFE format gives one classic script with no import/export and no
 * shared chunk; it sits at the root without a hash so the page can register /sw.js (public/_headers
 * keeps it from being cached; scripts/check-dist.mjs checks the result).
 *
 * It also embeds the offline shell's file list, read from the app build that just ran, as a JSON
 * string (`__SHELL__`, parsed in sw.ts): a new build gives new sw.js bytes, so the browser installs
 * the new worker, and check-dist reads the string back to compare it with dist/client.
 */
export default defineConfig((): UserConfig => {
  const shell = buildShellManifest(fileURLToPath(new URL('./dist/client', import.meta.url)));
  return {
    publicDir: false,
    define: { __SHELL__: JSON.stringify(JSON.stringify(shell)) },
    build: {
      outDir: 'dist/client',
      emptyOutDir: false,
      copyPublicDir: false,
      lib: { entry: 'src/sw/sw.ts', formats: ['iife'], name: 'nullChatSw', fileName: () => 'sw.js' },
    },
  };
});
