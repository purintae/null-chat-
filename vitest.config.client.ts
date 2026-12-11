import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: 'happy-dom',
    css: { include: [/styles\.css/] }, // lets contrast.test.ts read the real stylesheet via ?raw
    include: ['test/client/**/*.test.{ts,tsx}', 'test/shared/**/*.test.ts'],
  },
});
