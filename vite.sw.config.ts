import { defineConfig } from 'vite';

/**
 * The service worker is built apart from the app: a second build into dist/client, after the first
 * (it must not empty the folder). IIFE format gives one classic script with no import/export and no
 * shared chunk; it sits at the root without a hash so the page can register /sw.js (public/_headers
 * keeps it from being cached; scripts/check-dist.mjs checks the result).
 */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist/client',
    emptyOutDir: false,
    copyPublicDir: false,
    lib: { entry: 'src/sw/sw.ts', formats: ['iife'], name: 'nullChatSw', fileName: () => 'sw.js' },
  },
});
