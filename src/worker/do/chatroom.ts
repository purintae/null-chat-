import { DurableObject } from 'cloudflare:workers';
import { MESSAGE_MAX } from '../../shared/limits';
import type { Message, RoomEvent } from '../../shared/protocol';
import type { Env } from '../env';

export type SendResult =
  | { ok: true; seq: number; createdAt: number }
  | { ok: false; reason: 'not_allowed' | 'too_long' | 'invalid' | 'not_found' };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface MessageRow extends Record<string, SqlStorageValue> {
  id: string;
  seq: number;
  sender_id: string;
  created_at: number;
}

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
    sql.exec(
      `CREATE TABLE IF NOT EXISTS messages (
         id TEXT PRIMARY KEY,
         seq INTEGER UNIQUE NOT NULL,
         sender_id TEXT,
         type TEXT,
         text TEXT,
         entities TEXT,
         attachment_ids TEXT,
         reply_to_id TEXT,
         forwarded_from TEXT,
         thread_id TEXT,
         flags INTEGER DEFAULT 0,
         link_preview TEXT,
         created_at INTEGER,
         edited_at INTEGER,
         deleted_at INTEGER
       )`,
    );
    sql.exec(
      'CREATE TABLE IF NOT EXISTS events (cursor INTEGER PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL)',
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

  /**
   * Persists a text message. The whole check-assign-insert runs in one
   * synchronous transaction, so concurrent sends can never share a cursor.
   * Fan-out happens after the result is decided and never blocks it.
   */
  async send(
    userId: string,
    input: { id: string; text: string; replyToId?: string },
  ): Promise<SendResult> {
    const sql = this.ctx.storage.sql;
    const outcome = this.ctx.storage.transactionSync((): SendResult & { created?: RoomEvent } => {
      // 1. A retry by the original sender returns the stored result even if they
      //    have since lost permission (the message is already in the room).
      const existing = sql
        .exec<MessageRow>('SELECT id, seq, sender_id, created_at FROM messages WHERE id = ?', input.id)
        .toArray()[0];
      if (existing && existing.sender_id === userId) {
        return { ok: true, seq: existing.seq, createdAt: existing.created_at };
      }

      // 2. Permission, before anything that could reveal whether an id exists.
      const roomId = sql.exec("SELECT value FROM meta WHERE key = 'room_id'").toArray()[0]?.value;
      if (typeof roomId !== 'string') return { ok: false, reason: 'not_allowed' };
      const member = sql.exec('SELECT can_send FROM members WHERE user_id = ?', userId).toArray()[0];
      if (!member || member.can_send !== 1) return { ok: false, reason: 'not_allowed' };

      // 3. Someone else's id, then input validation.
      if (existing) return { ok: false, reason: 'invalid' };
      if (!UUID_RE.test(input.id)) return { ok: false, reason: 'invalid' };
      if (input.text.trim() === '') return { ok: false, reason: 'invalid' };
      if (input.text.length > MESSAGE_MAX) return { ok: false, reason: 'too_long' };

      if (input.replyToId !== undefined) {
        const parent = sql.exec('SELECT 1 FROM messages WHERE id = ?', input.replyToId).toArray();
        if (parent.length === 0) return { ok: false, reason: 'not_found' };
      }

      const cursor = Number(sql.exec("SELECT value FROM meta WHERE key = 'next_cursor'").toArray()[0]?.value ?? 1);
      const createdAt = Date.now();
      sql.exec(
        `INSERT INTO messages (id, seq, sender_id, type, text, entities, attachment_ids, reply_to_id,
                               flags, link_preview, created_at)
         VALUES (?, ?, ?, 'text', ?, '[]', '[]', ?, 0, NULL, ?)`,
        input.id,
        cursor,
        userId,
        input.text,
        input.replyToId ?? null,
        createdAt,
      );
      const message: Message = {
        id: input.id,
        roomId,
        seq: cursor,
        senderId: userId,
        type: 'text',
        text: input.text,
        entities: [],
        attachmentIds: [],
        replyToId: input.replyToId ?? null,
        forwardedFrom: null,
        threadId: null,
        flags: 0,
        linkPreview: null,
        createdAt,
        editedAt: null,
        deletedAt: null,
      };
      const created: RoomEvent = { cursor, kind: 'message.created', message };
      sql.exec('INSERT INTO events (cursor, kind, payload) VALUES (?, ?, ?)', cursor, created.kind, JSON.stringify(created));
      sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES ('next_cursor', ?)", String(cursor + 1));
      return { ok: true, seq: cursor, createdAt, created };
    });

    const { created, ...result } = outcome;
    if (created && created.kind === 'message.created') {
      const roomId = created.message.roomId;
      const memberIds = sql
        .exec('SELECT user_id FROM members')
        .toArray()
        .map((r) => r.user_id as string);
      this.ctx.waitUntil(this.fanOut(roomId, memberIds, created));
    }
    return result as SendResult;
  }

  /** Best effort: one unreachable hub must not stop the others. */
  private async fanOut(roomId: string, memberIds: string[], event: RoomEvent): Promise<void> {
    await Promise.allSettled(
      memberIds.map((id) =>
        this.env.USER_HUB.get(this.env.USER_HUB.idFromName(id)).deliver({
          t: 'events',
          roomId,
          events: [event],
        }),
      ),
    );
  }
}
