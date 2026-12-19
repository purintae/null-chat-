import { applyD1Migrations, env } from 'cloudflare:test';
import { beforeEach } from 'vitest';

const TABLES = [
  'forward_deliveries', 'forward_windows', 'forward_sessions',
  'attachments',
  'app_state',
  'room_members',
  'rooms',
  'relationships',
  'user_blocks',
  'login_codes',
  'login_requests',
  'sessions',
  'users',
  'rate_limits',
];

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// Every test starts from empty tables.
beforeEach(async () => {
  await env.DB.batch(TABLES.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
});
