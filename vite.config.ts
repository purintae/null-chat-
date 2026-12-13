import { fileURLToPath } from 'node:url';
import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { injectStaleGuard } from './src/client/lib/staleChunk';

/**
 * The stale-chunk guard (src/client/lib/staleChunk.ts) inline in the page, before the entry module,
 * so it hears the entry script itself fail. Added after Vite's own HTML processing (`post`), so
 * nothing moves or bundles it; `npm run build` checks the built page (scripts/check-dist.mjs).
 */
function staleChunkGuard(): Plugin {
  return {
    name: 'null-chat:stale-chunk-guard',
    transformIndexHtml: { order: 'post', handler: (html) => injectStaleGuard(html) },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflare(), staleChunkGuard()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  environments: {
    client: {
      build: {
        // The app's manifest (dist/client/.vite/manifest.json), for scripts/check-dist.mjs to measure the
        // start JS from. Not deployed: public/.assetsignore keeps /.vite/ out of the uploaded assets.
        manifest: true,
        rolldownOptions: {
          output: {
            // The start of the app (what the entry loads statically, `$initial`) is two chunks: the
            // vendor libraries (react, react-dom, scheduler, @ui-sdk/*), which change less often than the
            // app, and everything else in the entry. A second group takes the rest of the start into the
            // entry: with the vendor group alone, Rolldown split code shared by the entry and the lazy
            // pages into several more start chunks (lucide's icons, the toaster, the session…). Only
            // `$initial` modules: @ui-sdk/core's lazy sheet-presentation, and everything only the lazy
            // pages use, stay in their own chunks.
            codeSplitting: {
              groups: [
                { name: 'vendor', tags: ['$initial'], test: /[\\/]node_modules[\\/](?:react|react-dom|scheduler|@ui-sdk[\\/][^\\/]+)[\\/]/, priority: 20 },
                { name: 'index', tags: ['$initial'], priority: 10 },
              ],
            },
          },
        },
      },
    },
  },
});
