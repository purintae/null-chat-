import type { Env } from './env';

export interface PeerNames {
  username: string;
  profileName: string;
  avatarId: string | null;
}

/** Names (and photos) of many users in one D1 query. Ids that match no user are absent from the map. */
export async function peersById(env: Env, ids: string[]): Promise<Map<string, PeerNames>> {
  const out = new Map<string, PeerNames>();
  if (ids.length === 0) return out;
  const { results } = await env.DB.prepare(
    'SELECT id, username, profile_name, avatar_id FROM users WHERE id IN (SELECT value FROM json_each(?))',
  )
    .bind(JSON.stringify(ids))
    .all<{ id: string; username: string; profile_name: string; avatar_id: string | null }>();
  for (const r of results) out.set(r.id, { username: r.username, profileName: r.profile_name, avatarId: r.avatar_id });
  return out;
}
