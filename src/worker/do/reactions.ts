import type { ReactionNotice } from '../../shared/activity';
import type { ReactionState } from '../../shared/reactions';
import type { Env } from '../env';

// One fully-qualified Unicode emoji, including flags, keycaps, skin tones and ZWJ sequences.
const emojiPattern = new RegExp('^\\p{RGI_Emoji}$', 'v');
export function validEmoji(s: unknown): s is string {
  return typeof s === 'string' && s.length <= 64 && emojiPattern.test(s);
}

export type ReactionResult = { ok: true; state: ReactionState } |
  { ok: false; reason: 'not_allowed' | 'not_found' | 'invalid' };

/**
 * Persist the owner notification alongside the room event. One ordered drain per room,
 * including after hibernation. The recipient ignores redelivery of a committed cursor.
 */
export class ReactionOutbox {
  private running?: Promise<void>;
  constructor(private ctx: DurableObjectState, private env: Env) {
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS reaction_outbox (cursor INTEGER PRIMARY KEY, owner TEXT, payload TEXT)');
  }

  queue(owner: string, notice: ReactionNotice) {
    this.ctx.storage.sql.exec('INSERT INTO reaction_outbox VALUES (?, ?, ?)', notice.cursor, owner, JSON.stringify(notice));
  }

  flush(): Promise<void> {
    return this.running ??= this.drain().finally(() => { this.running = undefined; });
  }

  private async drain() {
    const { sql } = this.ctx.storage;
    while (true) {
      const row = sql.exec<{cursor: number; owner: string; payload: string}>(
        'SELECT * FROM reaction_outbox ORDER BY cursor LIMIT 1').toArray()[0];
      if (!row) return;
      const hubs = this.env.USER_HUB;
      try {
        await hubs.get(hubs.idFromName(row.owner)).receiveReaction(JSON.parse(row.payload) as ReactionNotice);
      } catch {
        await this.ctx.storage.setAlarm(Date.now() + 10_000);
        return;
      }
      sql.exec('DELETE FROM reaction_outbox WHERE cursor = ?', row.cursor);
    }
  }
}
