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
});
