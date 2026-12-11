import { deriveUsernameBase, randomSuffix } from '../../shared/names';
import type { Env } from '../env';

const MAX_ATTEMPTS = 5;

/**
 * `<first-name>-<6 random chars>`, re-rolling the suffix when it collides with
 * an existing username. Throws after 5 collisions. `suffix` is injectable so
 * the retry path is testable. The users.username UNIQUE constraint is still the
 * final guard against a concurrent signup taking the same name.
 */
export async function generateUsername(
  env: Env,
  profileName: string,
  suffix: () => string = randomSuffix,
): Promise<string> {
  const base = deriveUsernameBase(profileName);
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    const candidate = `${base}-${suffix()}`;
    const taken = await env.DB.prepare('SELECT 1 AS x FROM users WHERE username = ?')
      .bind(candidate)
      .first();
    if (!taken) return candidate;
  }
  throw new Error('username_collision');
}
