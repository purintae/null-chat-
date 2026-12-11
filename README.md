# Null[Chat]

A private two-person chat PWA: React client + Cloudflare Worker (Hono), Durable Objects for real-time rooms, D1 for storage.

## Local development

```sh
npm install
npm run db:migrate:local   # required once on a fresh checkout, otherwise signup fails
npm run dev
npm test
```

## Dev deploy (Cloudflare, requires `npx wrangler login`)

```sh
npm run db:migrate:dev     # applies migrations to the remote null-chat-dev D1
npm run build
npx wrangler deploy        # picks up dist/null_chat_dev/wrangler.json via the vite plugin
```

Dev URL: https://null-chat-dev.purin-tae1997.workers.dev

Production (`env.production`) is not set up yet.

To make a user admin: `scripts/make-admin.sh <username>`.
