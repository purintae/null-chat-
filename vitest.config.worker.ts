import { fileURLToPath } from 'node:url';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// TEST-ONLY VAPID key pair, generated just for the test suite. It protects nothing.
const TEST_VAPID_PUBLIC_KEY = 'BBm8a4xVKbrNZyLvqETNsHtHOxDL34NF9ylgQ1_B8ttxEb9PC08S9aPxqIstjAF16McolkUz4hsDOoWIv5Ga6cc';
const TEST_VAPID_PRIVATE_JWK = JSON.stringify({
  kty: 'EC',
  crv: 'P-256',
  x: 'GbxrjFUpus1nIu-oRM2we0c7EMvfg0X3KWBDX8Hy23E',
  y: 'Eb9PC08S9aPxqIstjAF16McolkUz4hsDOoWIv5Ga6cc',
  d: 'NTfmlqSEzY4qEiZd_WgYqeHm1vXMS4aTK5OLaXHgvRI',
});

export default defineConfig(async () => {
  const migrations = await readD1Migrations(fileURLToPath(new URL('./migrations', import.meta.url)));
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            VAPID_PUBLIC_KEY: TEST_VAPID_PUBLIC_KEY,
            VAPID_PRIVATE_JWK: TEST_VAPID_PRIVATE_JWK,
            VAPID_SUBJECT: 'https://chatbynull.site',
          },
        },
      }),
    ],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    test: {
      include: ['test/worker/**/*.test.ts'],
      setupFiles: ['./test/worker/setup.ts'],
    },
  };
});
