import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../env';

export class ChatRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = this.ctx.storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)');
    sql.exec(
      `CREATE TABLE IF NOT EXISTS members (
         user_id TEXT PRIMARY KEY,
         role TEXT,
         can_send INTEGER,
         last_read_seq INTEGER DEFAULT 0,
         last_delivered_seq INTEGER DEFAULT 0
       )`,
    );
  }

  /** Idempotent: existing members keep their cursors and flags. */
  async init(roomId: string, members: { userId: string; role: 'owner' | 'member' }[]): Promise<void> {
    const sql = this.ctx.storage.sql;
    sql.exec('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)', 'room_id', roomId);
    for (const m of members) {
      sql.exec('INSERT OR IGNORE INTO members (user_id, role, can_send) VALUES (?, ?, 1)', m.userId, m.role);
    }
  }

  async setCanSend(userId: string, canSend: boolean): Promise<void> {
    this.ctx.storage.sql.exec('UPDATE members SET can_send = ? WHERE user_id = ?', canSend ? 1 : 0, userId);
  }
}
