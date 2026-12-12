import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

it('GET /api/health returns ok', async () => {
  const res = await SELF.fetch('https://chat.test/api/health');
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});

describe('migrations', () => {
  it('0002, 0003 and 0004 add the lookup indexes', async () => {
    const { results } = await env.DB.prepare(
      "SELECT name, tbl_name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%' ORDER BY name",
    ).all<{ name: string; tbl_name: string }>();
    expect(results).toEqual([
      { name: 'idx_attachments_room', tbl_name: 'attachments' },
      { name: 'idx_attachments_status', tbl_name: 'attachments' },
      { name: 'idx_attachments_uploader', tbl_name: 'attachments' },
      { name: 'idx_relationships_user_b', tbl_name: 'relationships' },
      { name: 'idx_room_members_user', tbl_name: 'room_members' },
      { name: 'idx_sessions_user', tbl_name: 'sessions' },
      { name: 'idx_user_blocks_blocked', tbl_name: 'user_blocks' },
    ]);
  });
});
