import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: 'happy-dom',
    // A phone-sized window (happy-dom's default is 1024 px): the client tests are written for the
    // phone layout. The desktop layouts' own tests stub matchMedia with the width they need.
    environmentOptions: { happyDOM: { width: 393, height: 852 } },
    css: { include: [/styles\.css/] }, // lets contrast.test.ts read the real stylesheet via ?raw
    // test/scripts: the build scripts (node code), kept out of the client type program.
    include: ['test/client/**/*.test.{ts,tsx}', 'test/shared/**/*.test.ts', 'test/scripts/**/*.test.ts'],
  },
});
