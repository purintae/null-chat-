import { FORWARDED, FORWARD_NOTE, WITH_NOTE, type Snapshot } from '../../shared/forward';
import { applyReaction, singleReactions, type ReactionState } from '../../shared/reactions';
import { PinStore, type PinResult } from './pins';
import { searchQuery } from './search';
import { ReactionOutbox, validEmoji, type ReactionResult } from './reactions';
import { DurableObject } from 'cloudflare:workers';
import type { Attachment, LinkPreview } from '../../shared/files';
import { ATTACHMENTS_PER_MESSAGE, HISTORY_DEFAULT, HISTORY_MAX, MESSAGE_MAX, PINS_MAX, SEARCH_PAGE, SYNC_GAP_MAX } from '../../shared/limits';
import { SILENT, type Message, type RoomEvent, type RoomPins, type SearchResult } from '../../shared/protocol';
import type { Env } from '../env';
import { deleteAttachments, deletePreviewImages, storageLimits, storePreviewImage, storageUsed } from '../files/service';
import { fetchLinkPreview, fetchPreviewImage, firstUrl } from '../preview/fetch';
import { ArmedRestore, storagePitr, type ArmResult, type Pitr } from './pitr';

export type SendResult =
  | { ok: true; seq: number; createdAt: number }
  | { ok: false; reason: 'not_allowed' | 'too_long' | 'invalid' | 'not_found' };

export type EditResult =
  | { ok: true }
  | { ok: false; reason: 'not_allowed' | 'not_found' | 'too_long' | 'invalid' };

export type UnsendResult = { ok: true } | { ok: false; reason: 'not_allowed' | 'not_found' };

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface OwnMessageRow extends Record<string, SqlStorageValue> {
  flags: number;
  sender_id: string;
  deleted_at: number | null;
}

interface MessageRow extends Record<string, SqlStorageValue> {
  id: string;
  seq: number;
  sender_id: string;
  created_at: number;
}

interface PreviewRow extends Record<string, SqlStorageValue> {
  sender_id: string;
  text: string | null;
  link_preview: string | null;
  deleted_at: number | null;
}

/** A stored `link_preview` column; null when empty or unreadable. */
function parsePreview(json: SqlStorageValue | undefined): LinkPreview | null {
  if (typeof json !== 'string' || json === '') return null;
  try {
    return JSON.parse(json) as LinkPreview;
  } catch {
    return null;
  }
}

export type EventsSinceResult = { reset: true } | { reset: false; events: RoomEvent[] };

/** What an armed restore hands the restore route (`pitrRestore` answers it with `ok: true`). */
export interface PitrArmed {
  /** Bookmark of the state just before the restore: applying it undoes the restore. */
  undo: string;
  /** The session that armed the restore; `afterRestore` refuses while it still answers. */
  instance: string;
  /** The highest cursor this (rolled-back) session ever handed out. */
  lastCursor: number;
}

export type AfterRestoreResult = { ok: true; lastCursor: number } | { ok: false };

/** Why a drill op did nothing: the object is a room, or a restore is armed (writes are frozen). */
export type DrillRefusal = 'real_room' | 'restoring';

export interface RoomSummaryData {
  lastCursor: number;
  lastMessage: Message | null;
  unread: number;
  members: { userId: string; lastReadSeq: number; lastDeliveredSeq: number; canSend: boolean }[];
}

interface FullMessageRow extends Record<string, SqlStorageValue> {
  reactions: string | null;
  id: string;
  seq: number;
  sender_id: string;
  type: string;
  text: string | null;
  entities: string | null;
  attachment_ids: string | null;
  attachments: string | null;
  reply_to_id: string | null;
  forwarded_from: string | null;
  thread_id: string | null;
  flags: number | null;
  link_preview: string | null;
  created_at: number;
  edited_at: number | null;
  deleted_at: number | null;
}

export class ChatRoom extends DurableObject<Env> {
  /** Identity of this session of the object: a restart (which completes a restore) makes a new one. */
  readonly instance: string = crypto.randomUUID();
  /** PITR on this object's storage. Tests replace it: local dev has no PITR. */
  pitr: Pitr = storagePitr(this.ctx);
  /** The restore this session arms, if any. */
  private readonly restoreArm = new ArmedRestore<PitrArmed>();
  /** Fetches link previews. Tests replace it: they never touch the network. */
  previewFetch: typeof fetch = (input, init) => fetch(input, init);
  /** Link previews still being built (`previewIdle` waits for them). */
  private readonly previews = new Set<Promise<void>>();

  /** From arming a restore on: the restore will roll this session back, so it acks no more writes. */
  private get frozen(): boolean {
    return this.restoreArm.active;
  }

  private readonly reactionOutbox: ReactionOutbox;
  private readonly pinned: PinStore;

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
    this.reactionOutbox = new ReactionOutbox(ctx, env);
    this.pinned = new PinStore(sql);
    // The files of a message, as JSON (added later: only when the column is missing).
    const columns = sql.exec('PRAGMA table_info(messages)').toArray();
    if (!columns.some(c => c.name === 'reactions')) sql.exec('ALTER TABLE messages ADD COLUMN reactions TEXT');
    if (!columns.some((c) => c.name === 'attachments')) sql.exec('ALTER TABLE messages ADD COLUMN attachments TEXT');
    sql.exec(
      'CREATE TABLE IF NOT EXISTS events (cursor INTEGER PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL)',
    );
  }

  /**
   * Idempotent: existing members keep their cursors and flags. New members may
   * send unless `canSend: false` (used when repairing a closed room).
   */
  async init(
    roomId: string,
    members: { userId: string; role: 'owner' | 'member'; canSend?: boolean }[],
  ): Promise<void> {
    this.assertWritable();
    const sql = this.ctx.storage.sql;
    sql.exec('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)', 'room_id', roomId);
    for (const m of members) {
      sql.exec(
        'INSERT OR IGNORE INTO members (user_id, role, can_send) VALUES (?, ?, ?)',
        m.userId,
        m.role,
        m.canSend === false ? 0 : 1,
      );
    }
  }

  async setCanSend(userId: string, canSend: boolean): Promise<void> {
    this.assertWritable();
    this.ctx.storage.sql.exec('UPDATE members SET can_send = ? WHERE user_id = ?', canSend ? 1 : 0, userId);
  }

  /**
   * Persists a text message. The whole check-assign-insert runs in one
   * synchronous transaction, so concurrent sends can never share a cursor.
   * Fan-out happens after the result is decided and never blocks it.
   */
  async send(
    userId: string,
    input: { id: string; text: string; replyToId?: string; attachments?: Attachment[]; silent?: boolean },
  ): Promise<SendResult> {
    // A restore is armed: refused (the device shows the message as failed; the user sends it again), never acked and then rolled back.
    if (this.frozen) return { ok: false, reason: 'invalid' };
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
      const files = input.attachments ?? [];
      if (files.length > ATTACHMENTS_PER_MESSAGE) return { ok: false, reason: 'invalid' };
      // The text may be empty only when files come with it.
      if (input.text.trim() === '' && files.length === 0) return { ok: false, reason: 'invalid' };
      if (input.text.length > MESSAGE_MAX) return { ok: false, reason: 'too_long' };

      if (input.replyToId !== undefined) {
        const parent = sql.exec('SELECT 1 FROM messages WHERE id = ?', input.replyToId).toArray();
        if (parent.length === 0) return { ok: false, reason: 'not_found' };
      }

      const cursor = this.nextCursor();
      const createdAt = Date.now();
      const flags = input.silent ? SILENT : 0;
      sql.exec(
        `INSERT INTO messages (id, seq, sender_id, type, text, entities, attachment_ids, attachments, reply_to_id,
                               flags, link_preview, created_at)
         VALUES (?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, NULL, ?)`,
        input.id,
        cursor,
        userId,
        files.length > 0 ? 'attachment' : 'text',
        files.length > 0 && input.text.trim() === '' ? null : input.text,
        JSON.stringify(files.map((f) => f.id)),
        JSON.stringify(files),
        input.replyToId ?? null,
        flags,
        createdAt,
      );
      const message: Message = {
        id: input.id,
        roomId,
        seq: cursor,
        senderId: userId,
        type: files.length > 0 ? 'attachment' : 'text',
        text: files.length > 0 && input.text.trim() === '' ? null : input.text,
        entities: [],
        attachmentIds: files.map((f) => f.id),
        attachments: files,
        replyToId: input.replyToId ?? null,
        forwardedFrom: null,
        threadId: null,
        flags,
        linkPreview: null,
        createdAt,
        editedAt: null,
        deletedAt: null,
      };
      const created: RoomEvent = { cursor, kind: 'message.created', message };
      this.appendEvent(created);
      return { ok: true, seq: cursor, createdAt, created };
    });

    const { created, ...result } = outcome;
    if (created && created.kind === 'message.created') {
      this.publish(created.message.roomId, created);
      const link = firstUrl(created.message.text ?? '');
      if (link) this.startPreview(created.message.id, link);
    }
    return result as SendResult;
  }

  /** Source authorization is read-only. A closed direct chat retains its history. */
  async forwardSource(user: string, id: string): Promise<Message | null> {
    const { roomId } = this.requireMember(user);
    const row = this.ctx.storage.sql
      .exec<FullMessageRow>("SELECT * FROM messages WHERE id=? AND deleted_at IS NULL AND type IN ('text','attachment')", id)
      .toArray()[0];
    return row ? this.toMessage(roomId, row) : null;
  }

  /** Stable IDs come from the server-side reservation, never the caller's message body. */
  async forward(user: string, id: string, noteId: string, snapshot: Snapshot): Promise<boolean> {
    if (this.frozen) return false;
    const sql = this.ctx.storage.sql;
    const { roomId } = this.requireMember(user);
    const events = this.ctx.storage.transactionSync(() => {
      if (sql.exec('SELECT 1 FROM messages WHERE id=? AND sender_id=?', id, user).toArray().length) return [];
      if (!sql.exec('SELECT 1 FROM members WHERE user_id=? AND can_send=1', user).toArray().length) return null;
      const created = Date.now();
      const add = (
        key: string,
        text: string | null,
        files: Attachment[],
        preview: LinkPreview | null,
        flags: number,
      ): RoomEvent => {
        const seq = this.nextCursor();
        const row = sql
          .exec<FullMessageRow>(
            `INSERT INTO messages (id,seq,sender_id,type,text,entities,attachment_ids,attachments,flags,link_preview,created_at)
           VALUES (?,?,?,?,?,'[]',?,?,?,?,?) RETURNING *`,
            key,
            seq,
            user,
            files.length ? 'attachment' : 'text',
            text,
            JSON.stringify(files.map((f) => f.id)),
            JSON.stringify(files),
            flags,
            preview ? JSON.stringify(preview) : null,
            created,
          )
          .one();
        const event: RoomEvent = { kind: 'message.created', cursor: seq, message: this.toMessage(roomId, row) };
        this.appendEvent(event);
        return event;
      };
      const first = add(
        id,
        snapshot.text,
        snapshot.attachments,
        snapshot.linkPreview,
        FORWARDED | (snapshot.note ? WITH_NOTE : 0),
      );
      return snapshot.note ? [first, add(noteId, snapshot.note, [], null, FORWARD_NOTE)] : [first];
    });
    if (!events) return false;
    if (events.length) {
      this.publish(roomId, events[0]!, events[1]);
      const url = firstUrl(snapshot.note);
      if (url) this.startPreview(noteId, url);
    }
    return true;
  }

  /**
   * Edits the sender's own, still-visible message. Its link preview follows the first link (spec 7.6): the
   * same link keeps it; a different one fetches a new preview, which replaces the old when it arrives; a link
   * edited out clears it in the same transaction as the edit.
   */
  async edit(userId: string, id: string, text: string): Promise<EditResult> {
    if (this.frozen) return { ok: false, reason: 'invalid' };
    const sql = this.ctx.storage.sql;
    type Outcome = EditResult & { events?: RoomEvent[]; roomId?: string; refetch?: string; unusedImage?: string };
    const outcome = this.ctx.storage.transactionSync((): Outcome => {
      const own = this.checkOwn(userId, id);
      if (!own.ok) return own;
      if (own.row.deleted_at !== null) return { ok: false, reason: 'not_found' };
      if (text.trim() === '') return { ok: false, reason: 'invalid' };
      if (text.length > MESSAGE_MAX) return { ok: false, reason: 'too_long' };

      if (own.row.flags & FORWARDED) return { ok: false, reason: 'not_allowed' };
      const before = sql
        .exec<PreviewRow>('SELECT sender_id, text, link_preview, deleted_at FROM messages WHERE id = ?', id)
        .one();
      const editedAt = Date.now();
      sql.exec('UPDATE messages SET text = ?, edited_at = ? WHERE id = ?', text, editedAt, id);
      const event: RoomEvent = {
        cursor: this.nextCursor(),
        kind: 'message.edited',
        id,
        text,
        entities: [],
        editedAt,
      };
      this.appendEvent(event);
      const done: Outcome = { ok: true, events: [event], roomId: own.roomId };
      const link = firstUrl(text);
      if (link === firstUrl(before.text ?? '')) return done;
      if (link !== null) return { ...done, refetch: link };
      const old = parsePreview(before.link_preview);
      if (!old) return done;
      sql.exec('UPDATE messages SET link_preview = NULL WHERE id = ?', id);
      const cleared: RoomEvent = { cursor: this.nextCursor(), kind: 'message.preview', id, preview: null };
      this.appendEvent(cleared);
      return { ...done, events: [event, cleared], unusedImage: old.image?.id };
    });
    const { events, roomId, refetch, unusedImage, ...result } = outcome;
    if (events && roomId) {
      if (events.length === 1) this.publish(roomId, events[0]!);
      else this.publishTogether(roomId, events); // edited + preview(null): one frame, so no device sees them apart
    }
    if (unusedImage) this.deleteFilesLater('edit', [unusedImage]);
    if (refetch) this.startPreview(id, refetch);
    return result as EditResult;
  }

  /**
   * Unsends the sender's own message and scrubs its content everywhere on the
   * server, including every stored event. Event rows are kept so cursors stay
   * contiguous. Repeating an unsend is a no-op.
   */
  async unsend(userId: string, id: string): Promise<UnsendResult> {
    if (this.frozen) return { ok: false, reason: 'not_allowed' };
    const sql = this.ctx.storage.sql;
    let fileIds: string[] = [];
    const outcome = this.ctx.storage.transactionSync((): UnsendResult & { event?: RoomEvent; roomId?: string } => {
      const own = this.checkOwn(userId, id);
      if (!own.ok) return own;
      if (own.row.deleted_at !== null) return { ok: true };

      const deletedAt = Date.now();
      const original = sql.exec('SELECT attachment_ids, reactions FROM messages WHERE id = ?', id).toArray()[0];
      const stored = original?.attachment_ids;
      fileIds = typeof stored === 'string' ? (JSON.parse(stored) as string[]) : [];
      sql.exec(
        "UPDATE messages SET reactions = NULL, text = NULL, entities = '[]', attachment_ids = '[]', attachments = '[]', link_preview = NULL, deleted_at = ? WHERE id = ?",
        deletedAt,
        id,
      );
      this.scrubEvents(id, deletedAt);
      const event: RoomEvent = { cursor: this.nextCursor(), kind: 'message.deleted', id, deletedAt };
      this.appendEvent(event);
      // No event of its own: a device drops the pin of a message it is told was unsent.
      this.pinned.remove(id, event.cursor);
      if (original?.reactions) {
        this.reactionOutbox.queue(userId, { roomId: own.roomId, messageId: id, cursor: event.cursor, change: null });
      }
      return { ok: true, event, roomId: own.roomId };
    });
    const { event, roomId, ...result } = outcome;
    if (event && roomId) {
      this.publish(roomId, event);
      this.ctx.waitUntil(this.reactionOutbox.flush());
      // The message is gone for good: free its files, and every preview picture stored for it.
      this.deleteFilesLater('unsend', fileIds, { roomId, messageId: id });
    }
    return result as UnsendResult;
  }

  async alarm(): Promise<void> {
    this.assertWritable();
    await this.reactionOutbox.flush();
  }

  /** An explicit desired state makes retries safe. A read is allowed in closed rooms. */
  async reaction(userId: string, id: string, input?: { emoji: string; active: boolean }): Promise<ReactionResult> {
    const sql = this.ctx.storage.sql;
    const roomId = this.roomId();
    const member = sql.exec('SELECT can_send FROM members WHERE user_id = ?', userId).toArray()[0];
    if (!roomId || !member || (input && (this.frozen || member.can_send !== 1))) return { ok: false, reason: 'not_allowed' };
    if (input && (!validEmoji(input.emoji) || typeof input.active !== 'boolean')) return { ok: false, reason: 'invalid' };
    const row = sql.exec<FullMessageRow>('SELECT * FROM messages WHERE id = ?', id).toArray()[0];
    if (!row || row.deleted_at !== null || row.type === 'system') return { ok: false, reason: 'not_found' };
    const state: ReactionState = row.reactions ? singleReactions(JSON.parse(row.reactions)) : { version: 0, items: [] };
    if (!input) return { ok: true, state };
    const previous = state.items.find(r => r.userId === userId)?.emoji ?? null;
    const change = { actor: userId, previous, emoji: input.emoji, active: input.active, at: Date.now() };
    const cursor = this.nextCursor();
    const next = applyReaction(state, change, cursor);
    if (next.items === state.items) return { ok: true, state };

    const event: RoomEvent = { kind: 'message.reaction', id, cursor, change };
    this.ctx.storage.transactionSync(() => {
      sql.exec('UPDATE messages SET reactions = ? WHERE id = ?', JSON.stringify(next), id);
      this.appendEvent(event);
      if (userId !== row.sender_id) {
        this.reactionOutbox.queue(row.sender_id, { roomId, messageId: id, cursor, change });
      }
    });
    this.publish(roomId, event);
    if (userId !== row.sender_id) this.ctx.waitUntil(this.reactionOutbox.flush());
    return { ok: true, state: next };
  }

  /** The room's pins and their messages. A closed room can still be read. */
  async pins(userId: string): Promise<PinResult> {
    if (!this.isMember(userId)) return { ok: false, reason: 'not_allowed' };
    return { ok: true, state: this.pinState() };
  }

  /**
   * Pins a message for everyone in the room. With PINS_MAX pinned already it is refused (`full`, with the pins
   * as they are) unless `replace` names one of them, which goes in the same step. `replace` is ignored when
   * there is room, and pinning a message that is pinned changes nothing, so a retry is safe.
   */
  async pin(userId: string, id: string, replace?: string): Promise<PinResult> {
    return this.changePins(userId, id, (cursor) => {
      const now = this.pinned.refs();
      if (now.some((p) => p.messageId === id)) return 'same';
      if (now.length >= PINS_MAX) {
        if (!now.some((p) => p.messageId === replace)) return 'full';
        this.pinned.remove(replace!, cursor);
      }
      this.pinned.add(id, userId, Date.now(), cursor);
      return 'changed';
    });
  }

  /** Takes a pin away for everyone, whoever pinned it. */
  async unpin(userId: string, id: string): Promise<PinResult> {
    return this.changePins(userId, id, (cursor) => (this.pinned.remove(id, cursor) ? 'changed' : 'same'));
  }

  /** Who may, whether the message is there, then `change` and its event in one transaction. */
  private changePins(userId: string, id: string, change: (cursor: number) => 'changed' | 'same' | 'full'): PinResult {
    const sql = this.ctx.storage.sql;
    const member = sql.exec('SELECT can_send FROM members WHERE user_id = ?', userId).toArray()[0];
    if (this.frozen || this.roomId() === '' || member?.can_send !== 1) return { ok: false, reason: 'not_allowed' };
    const found = sql.exec("SELECT 1 FROM messages WHERE id = ? AND deleted_at IS NULL AND type != 'system'", id).toArray();
    if (found.length === 0) return { ok: false, reason: 'not_found' };
    const { outcome, event } = this.ctx.storage.transactionSync(() => {
      const cursor = this.nextCursor();
      const outcome = change(cursor);
      if (outcome !== 'changed') return { outcome };
      const event: RoomEvent = { cursor, kind: 'room.pins', pins: this.pinned.refs(), actor: userId };
      this.appendEvent(event);
      return { outcome, event };
    });
    // Not one of the unread-counting kinds: each member gets a plain delivery, never a push.
    if (event) this.publish(this.roomId(), event);
    const state = this.pinState();
    return outcome === 'full' ? { ok: false, reason: 'full', state } : { ok: true, state };
  }

  private pinState(): RoomPins {
    const pins = this.pinned.refs();
    const roomId = this.roomId();
    const messages = pins.map((p) =>
      this.toMessage(roomId, this.ctx.storage.sql.exec<FullMessageRow>('SELECT * FROM messages WHERE id = ?', p.messageId).one()),
    );
    return { version: this.pinned.version(), pins, messages };
  }

  /** Resolves once no link preview is being built (tests wait on it). */
  async previewIdle(): Promise<void> {
    while (this.previews.size > 0) await Promise.allSettled([...this.previews]);
  }

  /** Whether this user is a member who may still send here (a closed room says no). */
  async canSend(userId: string): Promise<boolean> {
    const m = this.ctx.storage.sql.exec('SELECT can_send FROM members WHERE user_id = ?', userId).toArray()[0];
    return m?.can_send === 1;
  }

  /**
   * For a message `userId` scheduled: whether they may send here, and whether the room has it from them already
   * (unsent since then or not). Read-only. An outsider, or anyone in a room without members, may not send; no throw.
   */
  async sendState(userId: string, id: string): Promise<{ canSend: boolean; sent: boolean }> {
    const sent = this.ctx.storage.sql.exec('SELECT 1 FROM messages WHERE id = ? AND sender_id = ?', id, userId).toArray();
    return { canSend: await this.canSend(userId), sent: sent.length > 0 };
  }

  /** Original seq and createdAt of a message, for acking an edit or unsend. */
  async messageInfo(id: string): Promise<{ seq: number; createdAt: number } | null> {
    const row = this.ctx.storage.sql
      .exec<MessageRow>('SELECT id, seq, sender_id, created_at FROM messages WHERE id = ?', id)
      .toArray()[0];
    return row ? { seq: row.seq, createdAt: row.created_at } : null;
  }

  /**
   * Events after `cursor`, ascending. The device must reload from scratch (reset) when it is too
   * far behind to replay (more than SYNC_GAP_MAX events), when its cursor is ahead of the room (it
   * saw events a restore took away), or when its cursor is at or below the room's reset floor (it
   * was handed out before a restore, so it may name events the room no longer has).
   */
  async eventsSince(userId: string, cursor: number): Promise<EventsSinceResult> {
    const sql = this.ctx.storage.sql;
    this.requireMember(userId);
    const floor = this.resetFloor();
    if (cursor > this.nextCursor() - 1 || (floor !== null && cursor <= floor)) return { reset: true };
    const rows = sql
      .exec('SELECT payload FROM events WHERE cursor > ? ORDER BY cursor LIMIT ?', cursor, SYNC_GAP_MAX + 1)
      .toArray();
    if (rows.length > SYNC_GAP_MAX) return { reset: true };
    const events = rows.map(r => JSON.parse(r.payload as string) as RoomEvent);
    // Legacy add/add/remove deltas cannot be replayed as replacements. Fetch the snapshot.
    if (events.some(e => e.kind === 'message.reaction' && e.change && e.change.previous === undefined)) return { reset: true };
    return {
      reset: false,
      events: events.map(ev => {
        // Events stored before files existed carry no `attachments`.
        if (ev.kind === 'message.created') ev.message.attachments ??= [];
        return ev;
      }),
    };
  }

  /** Only the sender's copies, including later edits and tombstones. Never advances a cursor. */
  async sentTexts(userId: string, ids: string[]): Promise<Message[]> {
    const { roomId } = this.requireMember(userId);
    const slots = ids.map(() => '?').join(',');
    return this.ctx.storage.sql
      .exec<FullMessageRow>(`SELECT * FROM messages WHERE sender_id = ? AND id IN (${slots}) ORDER BY seq`, userId, ...ids)
      .toArray()
      .map(row => this.toMessage(roomId, row));
  }

  /**
   * A page of messages, ascending by seq. `before` pages backwards, `from` pages
   * onwards starting with that seq, `around` returns half the page before that seq
   * and half from it onwards, `aroundId` does the same for that message (null if
   * the room has no such message), and with none the latest messages are returned.
   */
  async history(
    userId: string,
    q: { before?: number; around?: number; from?: number; aroundId?: string; limit?: number },
  ): Promise<Message[] | null> {
    const sql = this.ctx.storage.sql;
    this.requireMember(userId);
    const limit = Math.min(Math.max(Math.floor(q.limit ?? HISTORY_DEFAULT), 1), HISTORY_MAX);
    let around = q.around;
    if (q.aroundId !== undefined) {
      const target = sql.exec<{ seq: number }>('SELECT seq FROM messages WHERE id = ?', q.aroundId).toArray()[0];
      if (!target) return null;
      around = target.seq;
    }
    let rows: FullMessageRow[];
    if (around !== undefined) {
      const half = Math.floor(limit / 2);
      const older = sql
        .exec<FullMessageRow>('SELECT * FROM messages WHERE seq < ? ORDER BY seq DESC LIMIT ?', around, half)
        .toArray();
      const newer = sql
        .exec<FullMessageRow>('SELECT * FROM messages WHERE seq >= ? ORDER BY seq LIMIT ?', around, limit - half)
        .toArray();
      rows = [...older.reverse(), ...newer];
    } else if (q.from !== undefined) {
      rows = sql.exec<FullMessageRow>('SELECT * FROM messages WHERE seq >= ? ORDER BY seq LIMIT ?', q.from, limit).toArray();
    } else if (q.before !== undefined) {
      rows = sql
        .exec<FullMessageRow>('SELECT * FROM messages WHERE seq < ? ORDER BY seq DESC LIMIT ?', q.before, limit)
        .toArray()
        .reverse();
    } else {
      rows = sql
        .exec<FullMessageRow>('SELECT * FROM messages ORDER BY seq DESC LIMIT ?', limit)
        .toArray()
        .reverse();
    }
    const roomId = this.roomId();
    // A page boundary through a two-bubble forward expands by one row on that side.
    const start = rows[0],
      end = rows.at(-1);
    const adjacent = (seq: number) => sql.exec<FullMessageRow>('SELECT * FROM messages WHERE seq=?', seq).toArray();
    if (start && (start.flags ?? 0) & FORWARD_NOTE) rows.unshift(...adjacent(start.seq - 1));
    if (end && (end.flags ?? 0) & WITH_NOTE) rows.push(...adjacent(end.seq + 1));
    return rows.map((r) => this.toMessage(roomId, r));
  }

  /** The messages with these ids, ascending by seq; unknown ids are skipped and unsent ones have no words. */
  async lookup(userId: string, ids: string[]): Promise<Message[]> {
    const { roomId } = this.requireMember(userId);
    const slots = ids.map(() => '?').join(',');
    return this.ctx.storage.sql
      .exec<FullMessageRow>(`SELECT * FROM messages WHERE id IN (${slots}) ORDER BY seq`, ...ids)
      .toArray()
      .map((r) => this.toMessage(roomId, r));
  }

  /**
   * A page of the messages holding every word, newest first; `before` is the seq of the last one already had.
   * `present` are the members D1 still lists: anyone else here is a deleted account. Read-only.
   */
  async search(userId: string, words: string[], o: { before?: number; present: string[] }): Promise<SearchResult> {
    const sql = this.ctx.storage.sql;
    const { roomId } = this.requireMember(userId);
    const gone = sql
      .exec('SELECT user_id FROM members')
      .toArray()
      .map((r) => r.user_id as string)
      .filter((id) => !o.present.includes(id));
    const query = searchQuery(words, { before: o.before, gone });
    const rows = sql.exec<FullMessageRow>(query.sql, ...query.params).toArray();
    return { messages: rows.slice(0, SEARCH_PAGE).map((r) => this.toMessage(roomId, r)), more: rows.length > SEARCH_PAGE };
  }

  /**
   * Moves a member's read or delivered cursor forward (clamped to the newest
   * message, never backwards) and emits the matching event. Advancing `read`
   * past `delivered` raises `delivered` too, so delivered is never below read.
   */
  async mark(userId: string, kind: 'read' | 'delivered', seq: number): Promise<void> {
    if (this.frozen) return; // a restore is armed: the mark would be rolled back anyway
    const sql = this.ctx.storage.sql;
    const outcome = this.ctx.storage.transactionSync((): { roomId: string; events: RoomEvent[] } => {
      const roomId = this.requireMember(userId).roomId;
      const top = (sql.exec('SELECT MAX(seq) AS top FROM messages').one() as { top: number | null }).top ?? 0;
      const target = Math.min(seq, top);
      const cur = sql
        .exec('SELECT last_read_seq, last_delivered_seq FROM members WHERE user_id = ?', userId)
        .one() as { last_read_seq: number; last_delivered_seq: number };
      const events: RoomEvent[] = [];
      const advance = (k: 'read' | 'delivered', value: number): void => {
        const column = k === 'read' ? 'last_read_seq' : 'last_delivered_seq';
        sql.exec(`UPDATE members SET ${column} = ? WHERE user_id = ?`, value, userId);
        const event: RoomEvent = { cursor: this.nextCursor(), kind: k === 'read' ? 'member.read' : 'member.delivered', userId, seq: value };
        this.appendEvent(event);
        events.push(event);
      };
      if (kind === 'read') {
        if (target <= cur.last_read_seq) return { roomId, events };
        advance('read', target);
        if (target > cur.last_delivered_seq) advance('delivered', target);
      } else if (target > cur.last_delivered_seq) {
        advance('delivered', target);
      }
      return { roomId, events };
    });
    for (const event of outcome.events) this.publish(outcome.roomId, event);
  }

  /** Tells the other members this user is typing. Nothing is stored. */
  async typing(userId: string): Promise<void> {
    const sql = this.ctx.storage.sql;
    const roomId = this.roomId();
    const me = sql.exec('SELECT can_send FROM members WHERE user_id = ?', userId).toArray()[0];
    if (!roomId || !me || me.can_send !== 1) return;
    const others = sql
      .exec('SELECT user_id FROM members WHERE user_id != ?', userId)
      .toArray()
      .map((r) => r.user_id as string);
    this.ctx.waitUntil(
      Promise.allSettled(
        others.map((id) =>
          this.env.USER_HUB.get(this.env.USER_HUB.idFromName(id)).deliver({ t: 'typing', roomId, userId }),
        ),
      ),
    );
  }

  /**
   * What the room list needs: newest cursor and message, my unread count, every
   * member's cursors. Null (not a throw) for a non-member or an uninitialised
   * room, so the caller can repair the room from D1.
   */
  async summary(userId: string): Promise<RoomSummaryData | null> {
    const sql = this.ctx.storage.sql;
    const roomId = this.roomId();
    const me = sql.exec('SELECT last_read_seq FROM members WHERE user_id = ?', userId).toArray()[0];
    if (!roomId || !me) return null;
    const lastReadSeq = me.last_read_seq as number;
    const last = sql.exec<FullMessageRow>('SELECT * FROM messages ORDER BY seq DESC LIMIT 1').toArray()[0];
    const unread = (
      sql
        .exec(
          'SELECT COUNT(*) AS n FROM messages WHERE sender_id != ? AND deleted_at IS NULL AND seq > ?',
          userId,
          lastReadSeq,
        )
        .one() as { n: number }
    ).n;
    const members = sql
      .exec('SELECT user_id, last_read_seq, last_delivered_seq, can_send FROM members ORDER BY user_id')
      .toArray()
      .map((r) => ({
        userId: r.user_id as string,
        lastReadSeq: r.last_read_seq as number,
        lastDeliveredSeq: r.last_delivered_seq as number,
        canSend: r.can_send === 1,
      }));
    return {
      lastCursor: this.nextCursor() - 1,
      lastMessage: last ? this.toMessage(roomId, last) : null,
      unread,
      members,
    };
  }

  // ---- Restore (PITR) -----------------------------------------------------------------------

  /** Whether `name` is this object: the room it holds, or a `drill-…` object that is no room. */
  async isTarget(name: string): Promise<boolean> {
    const roomId = this.hasTable('meta') ? this.roomId() : '';
    return roomId === name || (roomId === '' && name.startsWith('drill-'));
  }

  /** Bookmark of this object's state at `at` (epoch ms, last 30 days). Read-only. */
  async pitrBookmark(at: number): Promise<string> {
    return this.pitr.bookmarkForTime(at);
  }

  /**
   * What the restore route records before arming, read-only: this session's identity, a bookmark
   * of the state now (the fallback undo) and the newest cursor (a lower bound of what the session
   * will have handed out by the time it is frozen).
   */
  async pitrBefore(): Promise<{ instance: string; before: string; lastCursor: number }> {
    return { instance: this.instance, before: await this.pitr.currentBookmark(), lastCursor: this.lastCursorNow() };
  }

  /**
   * Arms a restore to `bookmark` and restarts the object right after replying (the restart
   * completes the restore). `instance` is the session the caller read with `pitrBefore`: an older
   * one means this object restarted since, so nothing is armed (`restarted`). Writes are refused
   * from the moment arming starts, so `lastCursor` is the highest cursor this session ever hands
   * out. Asking again with the same bookmark answers the same result; a failed arming leaves the
   * room writable.
   */
  async pitrRestore(bookmark: string, instance: string): Promise<ArmResult<PitrArmed>> {
    if (instance !== this.instance) return { ok: false, reason: 'restarted' };
    return this.restoreArm.arm(this.pitr, bookmark, (undo) => ({
      undo,
      instance: this.instance,
      lastCursor: this.lastCursorNow(),
    }));
  }

  /**
   * Run by the restore route on the restarted object, with what `pitrRestore` returned. Refused
   * while this is still the session that armed the restore, and while this session has a restore
   * armed itself (its writes are about to be rolled back: the next session must take the call).
   * Every cursor up to `lastCursor` was handed out before the restore and may name events the room
   * no longer has, and so may every cursor this restarted session has handed out since (a late
   * call): the highest of them becomes the reset floor (devices holding one reload the room). New
   * cursors start two above the floor: the reload cursor (`floor + 1`, which has no event) sits
   * above it, and nothing handed out before is ever reused. Both only move up.
   */
  async afterRestore(lastCursor: number, oldInstance: string): Promise<AfterRestoreResult> {
    if (oldInstance === this.instance || this.frozen) return { ok: false };
    if (!Number.isSafeInteger(lastCursor) || lastCursor < 0) throw new Error('invalid cursor');
    const sql = this.ctx.storage.sql;
    this.ctx.storage.transactionSync(() => {
      const floor = Math.max(this.resetFloor() ?? 0, lastCursor, this.nextCursor() - 1);
      sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES ('reset_floor', ?)", String(floor));
      const next = Math.max(this.nextCursor(), floor + 2);
      sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES ('next_cursor', ?)", String(next));
    });
    return { ok: true, lastCursor: this.nextCursor() - 1 };
  }

  // ---- Restore drill (objects named `drill-…` that are not rooms) ----------------------------

  /** Stores a marker; refused on a real room (one with `meta.room_id`) or while a restore is armed. */
  async drillWrite(marker: string): Promise<'ok' | DrillRefusal> {
    if (this.isRoom()) return 'real_room';
    if (this.frozen) return 'restoring';
    const sql = this.ctx.storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS drill (n INTEGER PRIMARY KEY, marker TEXT NOT NULL, at INTEGER NOT NULL)');
    sql.exec('INSERT INTO drill (marker, at) VALUES (?, ?)', marker, Date.now());
    return 'ok';
  }

  /** The markers in write order; refused on a real room. */
  async drillRead(): Promise<string[] | 'real_room'> {
    if (this.isRoom()) return 'real_room';
    if (!this.hasTable('drill')) return [];
    return this.ctx.storage.sql
      .exec('SELECT marker FROM drill ORDER BY n')
      .toArray()
      .map((r) => r.marker as string);
  }

  /** Deletes all of this object's storage; refused on a real room or while a restore is armed. */
  async drillWipe(): Promise<'ok' | DrillRefusal> {
    if (this.isRoom()) return 'real_room';
    if (this.frozen) return 'restoring';
    await this.ctx.storage.deleteAll();
    return 'ok';
  }

  /** The newest cursor handed out; 0 for a wiped drill object, which has no tables left. */
  private lastCursorNow(): number {
    return this.hasTable('meta') ? this.nextCursor() - 1 : 0;
  }

  private assertWritable(): void {
    if (this.frozen) throw new Error('a restore is armed');
  }

  /** Whether this object is a room. A wiped drill object has no tables at all. */
  private isRoom(): boolean {
    return this.hasTable('meta') && this.roomId() !== '';
  }

  private hasTable(name: string): boolean {
    return (
      this.ctx.storage.sql.exec("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", name).toArray()
        .length > 0
    );
  }

  /** Cursors at or below this reset the device (set after a restore); null when the room was never restored. */
  private resetFloor(): number | null {
    const v = this.ctx.storage.sql.exec("SELECT value FROM meta WHERE key = 'reset_floor'").toArray()[0]?.value;
    return v === undefined || v === null ? null : Number(v);
  }

  private roomId(): string {
    const v = this.ctx.storage.sql.exec("SELECT value FROM meta WHERE key = 'room_id'").toArray()[0]?.value;
    return typeof v === 'string' ? v : '';
  }

  private isMember(userId: string): boolean {
    return this.roomId() !== '' && this.ctx.storage.sql.exec('SELECT 1 FROM members WHERE user_id = ?', userId).toArray().length > 0;
  }

  /** Throws unless `userId` is a member of this (initialised) room. */
  private requireMember(userId: string): { roomId: string; lastReadSeq: number } {
    const roomId = this.roomId();
    const m = this.ctx.storage.sql.exec('SELECT last_read_seq FROM members WHERE user_id = ?', userId).toArray()[0];
    if (!roomId || !m) throw new Error('not a member');
    return { roomId, lastReadSeq: m.last_read_seq as number };
  }

  /** The single row-to-Message mapping. */
  private toMessage(roomId: string, r: FullMessageRow): Message {
    return {
      id: r.id,
      roomId,
      seq: r.seq,
      senderId: r.sender_id,
      type: r.type as Message['type'],
      text: r.text,
      entities: r.entities ? (JSON.parse(r.entities) as Message['entities']) : [],
      attachmentIds: r.attachment_ids ? (JSON.parse(r.attachment_ids) as string[]) : [],
      attachments: r.attachments ? (JSON.parse(r.attachments) as Attachment[]) : [],
      replyToId: r.reply_to_id,
      forwardedFrom: r.forwarded_from,
      threadId: r.thread_id,
      flags: r.flags ?? 0,
      linkPreview: parsePreview(r.link_preview),
      ...(r.reactions && !r.deleted_at ? { reactions: singleReactions(JSON.parse(r.reactions)) } : {}),
      createdAt: r.created_at,
      editedAt: r.edited_at,
      deletedAt: r.deleted_at,
    };
  }

  /**
   * Shared gate for edit/unsend: the caller must still be a sendable member and
   * the sender of an existing message. Membership is checked first so outsiders
   * cannot probe which ids exist.
   */
  private checkOwn(
    userId: string,
    id: string,
  ): { ok: true; roomId: string; row: OwnMessageRow } | { ok: false; reason: 'not_allowed' | 'not_found' } {
    const sql = this.ctx.storage.sql;
    const roomId = sql.exec("SELECT value FROM meta WHERE key = 'room_id'").toArray()[0]?.value;
    if (typeof roomId !== 'string') return { ok: false, reason: 'not_allowed' };
    const member = sql.exec('SELECT can_send FROM members WHERE user_id = ?', userId).toArray()[0];
    if (!member || member.can_send !== 1) return { ok: false, reason: 'not_allowed' };
    const row = sql.exec<OwnMessageRow>('SELECT sender_id, deleted_at, flags FROM messages WHERE id = ?', id).toArray()[0];
    if (!row) return { ok: false, reason: 'not_found' };
    if (row.sender_id !== userId) return { ok: false, reason: 'not_allowed' };
    return { ok: true, roomId, row };
  }

  /** Removes the content of every stored created/edited/preview event of a message. */
  private scrubEvents(id: string, deletedAt: number): void {
    const sql = this.ctx.storage.sql;
    const rows = sql
      .exec(
        "SELECT cursor, payload FROM events WHERE kind IN ('message.created', 'message.edited', 'message.preview', 'message.reaction') AND instr(payload, ?) > 0",
        id,
      )
      .toArray();
    for (const r of rows) {
      const ev = JSON.parse(r.payload as string) as RoomEvent;
      if (ev.kind === 'message.created' && ev.message.id === id) {
        ev.message = { ...ev.message, text: null, entities: [], attachmentIds: [], attachments: [], linkPreview: null, deletedAt };
      } else if (ev.kind === 'message.edited' && ev.id === id) {
        ev.text = '';
        ev.entities = [];
      } else if (ev.kind === 'message.reaction' && ev.id === id) {
        ev.change = null;
      } else if (ev.kind === 'message.preview' && ev.id === id) {
        ev.preview = null;
      } else {
        continue;
      }
      sql.exec('UPDATE events SET payload = ? WHERE cursor = ?', JSON.stringify(ev), r.cursor as number);
    }
  }

  // ---- Link preview (spec 7.6; fetching and parsing live in ../preview/fetch.ts) ---------------------

  /** Builds the preview of a message's first link after the reply, without holding anyone up. */
  private startPreview(id: string, url: string): void {
    const p: Promise<void> = this.buildPreview(id, url)
      .catch((err) => console.error(JSON.stringify({ event: 'link-preview-failed', error: String(err).slice(0, 200) })))
      .finally(() => this.previews.delete(p));
    this.previews.add(p);
    this.ctx.waitUntil(p);
  }

  /**
   * Fetches the page, copies its picture into R2, then writes the result. The fetches run outside any
   * transaction, so the message may be unsent or edited meanwhile: the result is written only if it is still
   * wanted, and a picture that ends up unused (the dropped result's, or the replaced preview's) is deleted.
   */
  private async buildPreview(id: string, url: string): Promise<void> {
    const page = await fetchLinkPreview(url, this.previewFetch);
    let image: LinkPreview['image'] = null;
    const target = page?.imageUrl ? this.previewTarget(id, url) : null;
    // At the block level already: the picture could not be stored, so it is not downloaded either.
    if (page?.imageUrl && target && (await storageUsed(this.env)) < storageLimits(this.env).blockBytes) {
      const pic = await fetchPreviewImage(page.imageUrl, this.previewFetch);
      const width = page.imageWidth;
      const height = page.imageHeight;
      const imageId = pic && (await storePreviewImage(this.env, { roomId: target.roomId, uploaderId: target.senderId, messageId: id, ...pic, width, height }));
      if (imageId) image = { id: imageId, width, height };
    }
    const preview: LinkPreview | null = page && { url: page.url, title: page.title, description: page.description, siteName: page.siteName, image };
    let unused = image ? [image.id] : [];
    try {
      unused = this.writePreview(id, url, preview);
    } finally {
      if (unused.length > 0) await deleteAttachments(this.env, unused);
    }
  }

  /**
   * The message a preview of `url` is for, while that preview is still wanted: the message exists, is not
   * unsent, its first link is still `url`, and no restore is armed. Null otherwise.
   */
  private previewTarget(id: string, url: string): { roomId: string; senderId: string; old: LinkPreview | null } | null {
    if (this.frozen) return null;
    const row = this.ctx.storage.sql
      .exec<PreviewRow>('SELECT sender_id, text, link_preview, deleted_at FROM messages WHERE id = ?', id)
      .toArray()[0];
    if (!row || row.deleted_at !== null || firstUrl(row.text ?? '') !== url) return null;
    return { roomId: this.roomId(), senderId: row.sender_id, old: parsePreview(row.link_preview) };
  }

  /**
   * Stores a finished preview and its `message.preview` event in one transaction, if still wanted. A link with
   * no preview that had none stays silent. Returns the picture ids nothing uses any more.
   */
  private writePreview(id: string, url: string, preview: LinkPreview | null): string[] {
    const pictureOf = (p: LinkPreview | null): string[] => (p?.image ? [p.image.id] : []);
    const out = this.ctx.storage.transactionSync((): { unused: string[]; event?: RoomEvent; roomId?: string } => {
      const target = this.previewTarget(id, url);
      if (!target) return { unused: pictureOf(preview) };
      if (preview === null && target.old === null) return { unused: [] };
      this.ctx.storage.sql.exec('UPDATE messages SET link_preview = ? WHERE id = ?', preview && JSON.stringify(preview), id);
      const event: RoomEvent = { cursor: this.nextCursor(), kind: 'message.preview', id, preview };
      this.appendEvent(event);
      return { unused: pictureOf(target.old), event, roomId: target.roomId };
    });
    // Not one of the unread-counting kinds: each member gets a plain delivery, never a push.
    if (out.event && out.roomId) this.publish(out.roomId, out.event);
    return out.unused;
  }

  /**
   * Frees files for good (rows, R2 objects and the storage they counted) without holding up the caller. With
   * `previewsOf`, also every preview picture stored for that message.
   */
  private deleteFilesLater(cause: 'unsend' | 'edit', ids: string[], previewsOf?: { roomId: string; messageId: string }): void {
    const failed = (err: unknown): void =>
      console.error(JSON.stringify({ event: `${cause}-files-failed`, files: ids.length, error: String(err) }));
    if (ids.length > 0) this.ctx.waitUntil(deleteAttachments(this.env, ids).catch(failed));
    if (previewsOf) this.ctx.waitUntil(deletePreviewImages(this.env, previewsOf.roomId, previewsOf.messageId).catch(failed));
  }

  /** The next free cursor. Call inside the transaction that appends the event. */
  private nextCursor(): number {
    return Number(this.ctx.storage.sql.exec("SELECT value FROM meta WHERE key = 'next_cursor'").toArray()[0]?.value ?? 1);
  }

  /** Stores an event at its cursor and advances `next_cursor`. */
  private appendEvent(event: RoomEvent): void {
    this.assertWritable();
    const sql = this.ctx.storage.sql;
    sql.exec('INSERT INTO events (cursor, kind, payload) VALUES (?, ?, ?)', event.cursor, event.kind, JSON.stringify(event));
    sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES ('next_cursor', ?)", String(event.cursor + 1));
  }

  /** Fans an already-stored event out to every member without blocking the caller. */
  private publish(roomId: string, event: RoomEvent, note?: RoomEvent): void {
    const sql = this.ctx.storage.sql;
    // These events can change a member's unread count (and so the app badge): send each member their own.
    const counts = event.kind === 'message.created' || event.kind === 'message.deleted' || event.kind === 'member.read';
    const members = sql
      .exec('SELECT user_id, last_read_seq FROM members')
      .toArray()
      .map((r) => ({
        id: r.user_id as string,
        unread: counts
          ? (
              sql
                .exec(
                  'SELECT COUNT(*) AS n FROM messages WHERE sender_id != ? AND deleted_at IS NULL AND seq > ?',
                  r.user_id as string,
                  r.last_read_seq as number,
                )
                .one() as { n: number }
            ).n
          : null,
      }));
    this.ctx.waitUntil(this.fanOut(roomId, members, note ? [event, note] : [event]));
  }

  /**
   * Several stored events of one change, in cursor order, none of them unread-counting: each member gets them
   * in one plain frame (no push), so a device never applies the second without the first.
   */
  private publishTogether(roomId: string, events: RoomEvent[]): void {
    const members = this.ctx.storage.sql
      .exec('SELECT user_id FROM members')
      .toArray()
      .map((r) => ({ id: r.user_id as string, unread: null }));
    this.ctx.waitUntil(this.fanOut(roomId, members, events));
  }

  /** Best effort: one unreachable hub must not stop the others. Use the final cursor for the badge and notification. */
  private async fanOut(roomId: string, members: { id: string; unread: number | null }[], events: RoomEvent[]): Promise<void> {
    await Promise.allSettled(
      members.map((m) => {
        const hub = this.env.USER_HUB.get(this.env.USER_HUB.idFromName(m.id));
        return m.unread === null
          ? hub.deliver({ t: 'events', roomId, events })
          : hub.onRoomEvent(roomId, events.at(-1)!, m.unread, events[1] ? events[0] : undefined);
      }),
    );
  }
}
