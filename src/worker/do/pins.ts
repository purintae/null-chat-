import type { PinRef, RoomPins } from '../../shared/protocol';

export type PinResult =
  | { ok: true; state: RoomPins }
  | { ok: false; reason: 'full'; state: RoomPins }
  | { ok: false; reason: 'not_allowed' | 'not_found' };

const VERSION_KEY = 'pins_version';

/**
 * A room's pinned messages, shared by its members, in the room's own SQLite: they go with an unsend in one
 * transaction, and come back with the room in a restore. Every method is synchronous, so the room calls
 * them inside its own transaction, with the cursor of the event that tells the devices.
 */
export class PinStore {
  constructor(private readonly sql: SqlStorage) {
    sql.exec(
      `CREATE TABLE IF NOT EXISTS pins (
         message_id TEXT PRIMARY KEY,
         pinned_by TEXT NOT NULL,
         pinned_at INTEGER NOT NULL,
         cursor INTEGER NOT NULL
       )`,
    );
  }

  /** Pinned longest first. Never an unsent message: a version without pins leaves its row behind (a rollback). */
  refs(): PinRef[] {
    return this.sql
      .exec<{ messageId: string; seq: number; by: string; at: number }>(
        `SELECT p.message_id AS messageId, m.seq AS seq, p.pinned_by AS "by", p.pinned_at AS at
           FROM pins p JOIN messages m ON m.id = p.message_id
          WHERE m.deleted_at IS NULL ORDER BY p.cursor`,
      )
      .toArray();
  }

  /** The cursor of the last event that changed the pins; 0 when there never was one. */
  version(): number {
    return Number(this.sql.exec('SELECT value FROM meta WHERE key = ?', VERSION_KEY).toArray()[0]?.value ?? 0);
  }

  add(id: string, by: string, at: number, cursor: number): void {
    this.sql.exec('DELETE FROM pins WHERE message_id IN (SELECT id FROM messages WHERE deleted_at IS NOT NULL)');
    this.sql.exec('INSERT INTO pins (message_id, pinned_by, pinned_at, cursor) VALUES (?, ?, ?, ?)', id, by, at, cursor);
    this.setVersion(cursor);
  }

  /** Whether it was pinned. */
  remove(id: string, cursor: number): boolean {
    if (this.sql.exec('DELETE FROM pins WHERE message_id = ? RETURNING message_id', id).toArray().length === 0) return false;
    this.setVersion(cursor);
    return true;
  }

  private setVersion(cursor: number): void {
    this.sql.exec('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', VERSION_KEY, String(cursor));
  }
}
