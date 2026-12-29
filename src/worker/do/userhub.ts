import { DurableObject } from 'cloudflare:workers';
import { v7 as uuidv7 } from 'uuid';
import type {
  ActivityAddInput,
  ActivityData,
  ActivityKind,
  ActivityResolution,
  ActivityRow,
  ReactionNotice,
} from '../../shared/activity';
import type { Attachment } from '../../shared/files';
import { PBKDF2_ITERATIONS, PRESENCE_CACHE_TTL_MS, SESSION_IDLE_REVOKE_MS } from '../../shared/limits';
import {
  CLOSE_POLICY,
  CLOSE_SESSION_REVOKED,
  SILENT,
  type ClientMsg,
  type RoomEvent,
  type ScheduledMessage,
  type ServerMsg,
} from '../../shared/protocol';
import { hashPassword, verifyPassword } from '../auth/password';
import type { Env } from '../env';
import { attachedTo, markAttached, resolveAttachments, revertAttached as revertAttachedRows } from '../files/service';
import { activityPush, messagePush, testPush, type PushPayload } from '../push/payload';
import { isPushEndpointAllowed, pushTargets, type DeviceState } from '../push/rules';
import { buildPushRequest, type PushSubscriptionKeys } from '../push/webpush';
import { ArmedRestore, errorDetail, storagePitr, type ArmResult, type Pitr } from './pitr';
import { Schedule, type ScheduleInput, type ScheduleResult } from './schedule';

/** Per-socket state, kept in the hibernation-safe attachment. */
interface SocketState {
  activitySince?: number;
  sessionId: string;
  deviceLabel: string;
  visible: boolean;
  roomId: string | null;
  beatAt: number;
}

const WS_OPEN = 1;
/** "Service restart": the hub is being restored; the device reconnects and says hello again. */
const CLOSE_SERVICE_RESTART = 1012;
/** Storage keys: one per revoked session id, and one marker that revokes every session. */
const REVOKED_PREFIX = 'revoked:';
/** Cached online state of a friend, `{ online, at }`, filled by `deliver({ t: 'online' })` or an ask. */
const PRESENCE_PREFIX = 'online:';
const REVOKED_ALL = 'revokedAll';
const ACTIVITY_SEEN = 'activity_seen_at';
const ACTIVITY_KEEP = 200;
/** Kinds that get resolved, so an unresolved duplicate means "already shown". */
const DEDUPED_KINDS: ReadonlySet<ActivityKind> = new Set(['friend.request', 'login.request']);
/** Kinds that also go out as a Web Push; `login.new` is only a log line. */
const PUSH_KINDS: ReadonlySet<ActivityKind> = new Set([
  'friend.request',
  'friend.accepted',
  'login.request',
  'admin.storage',
  'schedule.failed',
]);
/** A subscription is dropped after this many failed deliveries (429 or 5xx) in a row. */
const PUSH_MAX_FAILS = 10;

interface PushSubRow {
  endpoint: string;
  sessionId: string;
  p256dh: string;
  auth: string;
}

/** Error text for a log line: never the endpoint or the keys, whatever the cause quoted. */
function safeError(err: unknown, sub: PushSubRow): string {
  let msg = err instanceof Error ? err.message : 'unknown error';
  for (const secret of [sub.endpoint, sub.p256dh, sub.auth]) if (secret) msg = msg.split(secret).join('<redacted>');
  return msg.slice(0, 200);
}

/**
 * SQL for "this row is shown", given a JSON array of the users whose request to me is still open
 * (`?n`; NULL shows every row). An unresolved `friend.request` from anyone else is hidden: the
 * requester blocked me, or their account is gone — a vanished request says neither (plan 1).
 */
const shownRow = (n: number) =>
  `(?${n} IS NULL OR NOT (kind = 'friend.request' AND resolution IS NULL AND
     (actor_user_id IS NULL OR actor_user_id NOT IN (SELECT value FROM json_each(?${n})))))`;

interface RawActivity extends Record<string, SqlStorageValue> {
  id: string;
  kind: string;
  actor_user_id: string | null;
  ref_id: string | null;
  data: string | null;
  created_at: number;
  resolution: string | null;
  resolved_at: number | null;
}

function toActivityRow(r: RawActivity): ActivityRow {
  let data: ActivityData = {};
  try {
    data = JSON.parse(r.data ?? '{}') as ActivityData;
  } catch {
    // keep {}
  }
  return {
    id: r.id,
    kind: r.kind as ActivityKind,
    actorUserId: r.actor_user_id,
    refId: r.ref_id,
    data,
    createdAt: r.created_at,
    resolution: r.resolution as ActivityResolution | null,
    resolvedAt: r.resolved_at,
  };
}

const hostOf = (endpoint: string): string => {
  try {
    return new URL(endpoint).host;
  } catch {
    return 'invalid';
  }
};

const isStr = (v: unknown): v is string => typeof v === 'string';
const isCursor = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** Parses a raw frame into a ClientMsg, or null when it is not a valid one. */
function parseClientMsg(data: string | ArrayBuffer): ClientMsg | null {
  if (typeof data !== 'string') return null;
  let v: unknown;
  try {
    v = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null) return null;
  const m = v as Record<string, unknown>;
  switch (m.t) {
    case 'hello':
      return typeof m.cursors === 'object' &&
        m.cursors !== null &&
        Object.values(m.cursors).every(isCursor)
        ? (v as ClientMsg)
        : null;
    case 'send':
      return isStr(m.roomId) &&
        isStr(m.id) &&
        isStr(m.text) &&
        (m.attachmentIds === undefined || (Array.isArray(m.attachmentIds) && m.attachmentIds.every(isStr))) &&
        (m.silent === undefined || typeof m.silent === 'boolean')
        ? (v as ClientMsg)
        : null;
    case 'edit':
      return isStr(m.roomId) && isStr(m.id) && isStr(m.text) ? (v as ClientMsg) : null;
    case 'unsend':
      return isStr(m.roomId) && isStr(m.id) ? (v as ClientMsg) : null;
    case 'read':
    case 'delivered':
      return isStr(m.roomId) && isCursor(m.seq) ? (v as ClientMsg) : null;
    case 'typing':
      return isStr(m.roomId) ? (v as ClientMsg) : null;
    case 'activity.view':
      return typeof m.visible === 'boolean' ? v as ClientMsg : null;
    case 'presence':
      return typeof m.visible === 'boolean' && (m.roomId === null || isStr(m.roomId))
        ? (v as ClientMsg)
        : null;
    case 'login.decide':
      return isStr(m.requestId) && typeof m.approve === 'boolean' ? (v as ClientMsg) : null;
    default:
      return null;
  }
}

/** Closes a socket, ignoring a socket that is already gone. Returns false if close threw. */
function closeQuietly(ws: WebSocket, code: number, reason: string): boolean {
  try {
    ws.close(code, reason);
    return true;
  } catch {
    return false;
  }
}

export class UserHub extends DurableObject<Env> {
  private dummyHash: Promise<string> | undefined;
  /** How a push request leaves the Worker. Tests replace it so nothing touches the network. */
  pushTransport: (r: Request) => Promise<Response> = (r) => fetch(r);
  private readonly pushing = new Set<Promise<void>>();
  /** Identity of this session of the object: a restart (which completes a restore) makes a new one. */
  readonly instance: string = crypto.randomUUID();
  /** PITR on this object's storage. Tests replace it: local dev has no PITR. */
  pitr: Pitr = storagePitr(this.ctx);
  /** The restore this session arms, if any. */
  private readonly restoreArm = new ArmedRestore<{ undo: string; instance: string }>();
  /** This user's messages that wait for their time. It alone sets this object's alarm. */
  readonly schedule: Schedule;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS activity (
         id TEXT PRIMARY KEY, kind TEXT, actor_user_id TEXT, ref_id TEXT, data TEXT,
         created_at INTEGER, resolution TEXT, resolved_at INTEGER)`,
    );
    this.ctx.storage.sql.exec('CREATE INDEX IF NOT EXISTS activity_created ON activity (created_at)');
    this.ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS push_subs (
         endpoint TEXT PRIMARY KEY, session_id TEXT, p256dh TEXT, auth TEXT,
         created_at INTEGER, fails INTEGER DEFAULT 0)`,
    );
    this.ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS room_badge (room_id TEXT PRIMARY KEY, unread INTEGER, cursor INTEGER NOT NULL DEFAULT 0)');
    this.migrateReactionActivity();
    this.schedule = new Schedule(ctx, env, {
      userId: () => this.ctx.storage.kv.get<string>('userId'),
      revoked: () => this.ctx.storage.kv.get(REVOKED_ALL) !== undefined,
      changed: (roomId) => this.deliver({ t: 'scheduled.changed', roomId }),
      // `activityAdd` inserts before it first waits, so the notice is stored with the failure it tells of.
      failed: async ({ id, roomId, peerId }) => {
        await this.activityAdd({ kind: 'schedule.failed', actorUserId: peerId, refId: id, data: { roomId } });
      },
    });
  }

  /** At most ACTIVITY_KEEP rows. Newest group wins, then last addition in the group.
   * Preserve row id, timestamp and seen watermark. No notifications during compaction. */
  private migrateReactionActivity() {
    const { kv, sql } = this.ctx.storage;
    const marker = 'single-reaction-v4';
    if (kv.get(marker)) return;
    this.ctx.storage.transactionSync(() => {
      const kept = new Set<string>();
      const rows = sql.exec<RawActivity>(
        "SELECT * FROM activity WHERE kind = 'message.reaction' ORDER BY created_at DESC, id DESC",
      ).toArray().map(toActivityRow);
      for (const row of rows) {
        const old = row.data.reactions;
        if (!old) continue;
        const reactions = [...old].reverse().filter(r => {
          const key = JSON.stringify([row.data.roomId, row.refId, r.userId]);
          if (kept.has(key)) return false;
          kept.add(key);
          return true;
        }).reverse();
        if (reactions.length === old.length) continue;
        if (!reactions.length) sql.exec('DELETE FROM activity WHERE id = ?', row.id);
        else sql.exec('UPDATE activity SET data = ?, actor_user_id = ? WHERE id = ?',
          JSON.stringify({...row.data, reactions}), reactions[0]!.userId, row.id);
      }
      kv.put(marker, true);
    });
  }

  /**
   * Adds an activity row and tells every socket. Returns null, adding nothing, when an
   * unresolved row of the same (kind, refId) exists — a repeated `friend.request` instead moves that
   * row's date forward and broadcasts, returning its id — except `friend.accepted` and
   * `login.new`, which are never resolved and so would otherwise block every later one.
   */
  async activityAdd(i: ActivityAddInput): Promise<string | null> {
    const sql = this.ctx.storage.sql;
    if (i.refId !== null && DEDUPED_KINDS.has(i.kind)) {
      const dup = sql
        .exec<{ id: string }>(
          'SELECT id FROM activity WHERE kind = ? AND ref_id = ? AND resolution IS NULL LIMIT 1',
          i.kind,
          i.refId,
        )
        .toArray();
      if (dup.length > 0) {
        if (i.kind !== 'friend.request') return null;
        // The same person asks again (e.g. after a block they lifted): the open row is new again.
        // Keep the row, move its date forward, and tell the sockets once.
        sql.exec('UPDATE activity SET created_at = MAX(created_at, ?) WHERE id = ?', i.createdAt ?? Date.now(), dup[0]!.id);
        await this.deliver({ t: 'activity.changed' });
        this.pushActivityLater(dup[0]!.id);
        return dup[0]!.id;
      }
    }
    const id = this.insertActivity(i);
    // A row the prune dropped at once (older than the 200 newest) was never kept.
    if (id === null) return null;
    await this.deliver({ t: 'activity.changed' });
    this.pushActivityLater(id);
    return id;
  }

  private viewingSince(): number | undefined {
    for (const ws of this.openSockets()) {
      const state = ws.deserializeAttachment() as SocketState;
      if (state.activitySince !== undefined) return state.activitySince;
    }
  }

  /** Per-message groups stay separate across visits. Never invoke the push or unread paths. */
  async receiveReaction({ roomId, messageId, cursor, change }: ReactionNotice): Promise<void> {
    const { sql, kv } = this.ctx.storage;
    const key = 'reaction-cursor:' + roomId;
    const view = this.viewingSince();
    const seen = kv.get<number>(ACTIVITY_SEEN) ?? 0;
    const changed = this.ctx.storage.transactionSync(() => {
      if ((kv.get<number>(key) ?? 0) >= cursor) return false;
      kv.put(key, cursor);
      const rows = sql.exec<RawActivity>(
        "SELECT * FROM activity WHERE kind = 'message.reaction' AND ref_id = ? ORDER BY created_at DESC, id DESC",
        messageId,
      ).toArray().map(toActivityRow).filter(r => r.data.roomId === roomId);
      if (!change) {
        for (const row of rows) sql.exec('DELETE FROM activity WHERE id = ?', row.id);
        return rows.length > 0;
      }
      const same = (r: {userId: string; emoji: string}) => r.userId === change.actor;
      const existing = rows.find(row => row.data.reactions?.some(same));
      const current = existing?.data.reactions?.find(same);
      if (change.active) {
        // Editing an already-pruned activity must not create a fresh badge.
        if (current?.emoji === change.emoji || (!current && change.previous)) return false;
      } else if (current?.emoji !== change.emoji) return false;
      const target = existing ?? rows.find(r => r.createdAt > (view ?? seen));
      const reactions = (target?.data.reactions ?? []).filter(r => !same(r));
      if (change.active) reactions.push({userId: change.actor, emoji: change.emoji});
      const data: ActivityData = { roomId, reactions };
      if (!target) {
        const createdAt = Math.max(Date.now(), seen + 1);
        this.insertActivity({kind: 'message.reaction', actorUserId: change.actor, refId: messageId, data, createdAt});
        if (view !== undefined) kv.put(ACTIVITY_SEEN, createdAt);
      } else if (!reactions.length) {
        sql.exec('DELETE FROM activity WHERE id = ?', target.id);
      } else {
        sql.exec('UPDATE activity SET data = ?, actor_user_id = ? WHERE id = ?',
          JSON.stringify(data), reactions[0]!.userId, target.id);
      }
      return true;
    });
    if (changed) {
      const at = kv.get<number>(ACTIVITY_SEEN) ?? 0;
      if (at > seen) await this.deliver({ t: 'activity.seen', seenAt: at });
      await this.deliver({ t: 'activity.changed' });
    }
  }

  /** Inserts, prunes to the newest 200, and returns the id only if the row survived. */
  private insertActivity(i: ActivityAddInput): string | null {
    const sql = this.ctx.storage.sql;
    const id = uuidv7();
    sql.exec(
      'INSERT INTO activity (id, kind, actor_user_id, ref_id, data, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      i.kind,
      i.actorUserId,
      i.refId,
      JSON.stringify(i.data ?? {}),
      i.createdAt ?? Date.now(),
    );
    // An unresolved friend.request is never pruned, however old: it is still waiting for an answer.
    sql.exec(
      `DELETE FROM activity WHERE NOT (kind = 'friend.request' AND resolution IS NULL) AND id NOT IN
         (SELECT id FROM activity ORDER BY created_at DESC, id DESC LIMIT ${ACTIVITY_KEEP})`,
    );
    return sql.exec('SELECT 1 AS x FROM activity WHERE id = ?', id).toArray().length > 0 ? id : null;
  }

  /**
   * Adds the requests D1 still holds as pending, in one call. A requester is skipped when any
   * `friend.request` row for them (resolved or not) is at least as new as the relationship —
   * that covers an accept or block that landed between the caller's D1 read and now. An
   * open request is never pruned, so a full log does not keep an old one out. Broadcasts only if a row was added.
   */
  async activityBackfill(reqs: { requesterId: string; createdAt: number }[]): Promise<number> {
    const sql = this.ctx.storage.sql;
    let added = 0;
    for (const r of reqs) {
      const seen = sql
        .exec(
          'SELECT 1 AS x FROM activity WHERE kind = ? AND ref_id = ? AND created_at >= ? LIMIT 1',
          'friend.request',
          r.requesterId,
          r.createdAt,
        )
        .toArray();
      if (seen.length > 0) continue;
      const id = this.insertActivity({
        kind: 'friend.request',
        actorUserId: r.requesterId,
        refId: r.requesterId,
        createdAt: r.createdAt,
      });
      if (id !== null) added++;
    }
    if (added > 0) await this.deliver({ t: 'activity.changed' });
    return added;
  }

  /** Resolves every unresolved row of (kind, refId). Returns whether any changed. */
  async activityResolve(kind: ActivityKind, refId: string, resolution: ActivityResolution): Promise<boolean> {
    const res = this.ctx.storage.sql.exec(
      'UPDATE activity SET resolution = ?, resolved_at = ? WHERE kind = ? AND ref_id = ? AND resolution IS NULL',
      resolution,
      Date.now(),
      kind,
      refId,
    );
    if (res.rowsWritten === 0) return false;
    await this.deliver({ t: 'activity.changed' });
    return true;
  }

  /**
   * Newest first. `before` is a createdAt cursor (exclusive). With `openRequesters` (the users whose
   * request to me D1 still holds as pending), unresolved requests from anyone else are left out of
   * the page and of `unseen` alike, so pages stay full and the cursor and the count stay right.
   */
  async activityPage(
    before: number | null,
    limit: number,
    beforeId: string | null = null,
    openRequesters: readonly string[] | null = null,
  ): Promise<{ rows: ActivityRow[]; seenAt: number; unseen: number; hasMore: boolean }> {
    const sql = this.ctx.storage.sql;
    const seenAt = this.ctx.storage.kv.get<number>(ACTIVITY_SEEN) ?? 0;
    const open = openRequesters === null ? null : JSON.stringify(openRequesters);
    const raw = sql
      .exec<RawActivity>(
        `SELECT * FROM activity
          WHERE (created_at < ?1 OR (?3 IS NOT NULL AND created_at = ?1 AND id < ?3)) AND ${shownRow(4)}
          ORDER BY created_at DESC, id DESC LIMIT ?2`,
        before ?? Number.MAX_SAFE_INTEGER,
        limit + 1,
        beforeId,
        open,
      )
      .toArray();
    const unseen = sql
      .exec<{ n: number }>(`SELECT COUNT(*) AS n FROM activity WHERE created_at > ?1 AND ${shownRow(2)}`, seenAt, open)
      .one().n;
    return {
      rows: raw.slice(0, limit).map(toActivityRow),
      seenAt,
      unseen,
      hasMore: raw.length > limit,
    };
  }

  /** Moves the seen marker forward only, then tells every socket. */
  async activityMarkSeen(at: number): Promise<number> {
    const kv = this.ctx.storage.kv;
    const seenAt = Math.max(kv.get<number>(ACTIVITY_SEEN) ?? 0, at);
    kv.put(ACTIVITY_SEEN, seenAt);
    await this.deliver({ t: 'activity.seen', seenAt });
    return seenAt;
  }

  /**
   * PBKDF2 at 100k iterations costs ~20-30 ms CPU, over the 10 ms/request
   * Worker Free budget, so hashing runs here (30 s per RPC) instead.
   */
  hashPassword(password: string): Promise<string> {
    return hashPassword(password, PBKDF2_ITERATIONS);
  }

  verifyPassword(password: string, stored: string): Promise<boolean> {
    return verifyPassword(password, stored);
  }

  /**
   * Verifies against a lazily built dummy hash (same iteration count), so a
   * login for a missing or password-less account costs the same as a real one.
   */
  async verifyDummy(password: string): Promise<false> {
    this.dummyHash ??= hashPassword('dummy-password-never-matches', PBKDF2_ITERATIONS);
    await verifyPassword(password, await this.dummyHash);
    return false;
  }

  /** Accepts a device socket. The Worker has already checked session and Origin. */
  override async fetch(req: Request): Promise<Response> {
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }
    const userId = req.headers.get('X-User-Id');
    const sessionId = req.headers.get('X-Session-Id');
    if (!userId || !sessionId) return new Response('Bad request', { status: 400 });

    if (this.isRevoked(sessionId)) {
      // The Worker's session check raced a revoke. Hand back a socket that closes
      // at once with 4001 (not a plain 401, which a browser only sees as 1006), so
      // the device signs out instead of retrying. It is never a hibernatable socket,
      // so it neither counts as online nor receives anything.
      const refused = new WebSocketPair();
      refused[1].accept();
      refused[1].close(CLOSE_SESSION_REVOKED, 'session revoked');
      return new Response(null, { status: 101, webSocket: refused[0] });
    }

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    const state: SocketState = {
      sessionId,
      deviceLabel: req.headers.get('X-Device-Label') ?? 'Unknown device',
      visible: false,
      roomId: null,
      beatAt: Date.now(),
    };
    server.serializeAttachment(state);
    // First frame: the server's clock, so the device can correct its own for countdowns.
    server.send(JSON.stringify({ t: 'clock', now: Date.now() } satisfies ServerMsg));
    this.ctx.storage.kv.put('userId', userId);
    this.pruneOldRevocations();
    await this.syncOnline();
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const state = ws.deserializeAttachment() as SocketState | null;
    if (!state) {
      closeQuietly(ws, CLOSE_POLICY, 'no session');
      return;
    }
    // Checked on every frame: a socket whose close failed, or that slipped in
    // around a revoke, must never act for its session.
    if (this.isRevoked(state.sessionId)) {
      closeQuietly(ws, CLOSE_SESSION_REVOKED, 'session revoked');
      return;
    }
    const msg = parseClientMsg(data);
    if (!msg) {
      closeQuietly(ws, CLOSE_POLICY, 'invalid message');
      return;
    }
    state.beatAt = Date.now();
    if (msg.t === 'activity.view') {
      // All overlapping visits share the marker from before the first device opened Activity.
      if (msg.visible) state.activitySince = this.viewingSince() ?? this.ctx.storage.kv.get<number>(ACTIVITY_SEEN) ?? 0;
      else delete state.activitySince;
    }
    if (msg.t === 'presence') {
      if (!msg.visible) delete state.activitySince;
      state.visible = msg.visible;
      state.roomId = msg.roomId;
    }
    ws.serializeAttachment(state);
    if (msg.t === 'login.decide') await this.decideLogin(msg.requestId, msg.approve);
    if (msg.t === 'send') await this.routeSend(ws, msg);
    if (msg.t === 'edit' || msg.t === 'unsend') await this.routeChange(ws, msg);
    if (msg.t === 'hello') await this.routeHello(ws, msg.cursors);
    if (msg.t === 'read' || msg.t === 'delivered') await this.routeMark(msg);
    if (msg.t === 'typing') await this.routeTyping(msg.roomId);
  }

  /** Answers a hello with the missed events (or a reset) per room, on that socket only. */
  private async routeHello(ws: WebSocket, cursors: Record<string, number>): Promise<void> {
    const userId = this.ctx.storage.kv.get<string>('userId');
    if (!userId) return;
    // Only rooms D1 lists for this user are answered, so unknown ids never spawn a room object.
    let mine: Set<string>;
    try {
      const { results } = await this.env.DB.prepare('SELECT room_id FROM room_members WHERE user_id = ?')
        .bind(userId)
        .all<{ room_id: string }>();
      mine = new Set(results.map((r) => r.room_id));
    } catch {
      ws.close(1011, 'sync failed'); // the client reconnects and says hello again
      return;
    }
    // Every member room gets exactly one reply, sent as soon as that room resolves.
    await Promise.all(
      Object.entries(cursors)
        .filter(([roomId]) => mine.has(roomId))
        .map(async ([roomId, cursor]) => {
          let reply: ServerMsg;
          try {
            const room = this.env.CHAT_ROOM.get(this.env.CHAT_ROOM.idFromName(roomId));
            const r = await room.eventsSince(userId, cursor);
            reply = r.reset ? { t: 'reset', roomId } : { t: 'events', roomId, events: r.events };
          } catch {
            reply = { t: 'reset', roomId };
          }
          if (ws.readyState !== WS_OPEN) return;
          try {
            ws.send(JSON.stringify(reply));
          } catch {
            // Closed meanwhile, or the frame was refused (e.g. over the 1 MiB limit):
            // a reset still lets the device recover by reloading the room.
            if (reply.t === 'reset' || ws.readyState !== WS_OPEN) return;
            try {
              ws.send(JSON.stringify({ t: 'reset', roomId } satisfies ServerMsg));
            } catch {
              // socket closed meanwhile
            }
          }
        }),
    );
  }

  private async routeMark(msg: Extract<ClientMsg, { t: 'read' | 'delivered' }>): Promise<void> {
    const userId = this.ctx.storage.kv.get<string>('userId');
    if (!userId) return;
    try {
      await this.env.CHAT_ROOM.get(this.env.CHAT_ROOM.idFromName(msg.roomId)).mark(userId, msg.t, msg.seq);
    } catch {
      // not a member: ignore
    }
  }

  private async routeTyping(roomId: string): Promise<void> {
    const userId = this.ctx.storage.kv.get<string>('userId');
    if (!userId) return;
    try {
      await this.env.CHAT_ROOM.get(this.env.CHAT_ROOM.idFromName(roomId)).typing(userId);
    } catch {
      // ignore
    }
  }

  /** Forwards a send to its room and answers on the sending socket only. */
  private async routeSend(ws: WebSocket, msg: Extract<ClientMsg, { t: 'send' }>): Promise<void> {
    const userId = this.ctx.storage.kv.get<string>('userId');
    let reply: ServerMsg;
    try {
      if (!userId) throw new Error('no user');
      const room = this.env.CHAT_ROOM.get(this.env.CHAT_ROOM.idFromName(msg.roomId));
      const input: { id: string; text: string; replyToId?: string; attachments?: Attachment[]; silent?: boolean } = { id: msg.id, text: msg.text };
      if (typeof msg.replyToId === 'string') input.replyToId = msg.replyToId;
      if (msg.silent) input.silent = true;
      const fileIds = msg.attachmentIds ?? [];
      let flipped: string[] = [];
      if (fileIds.length > 0) {
        // One D1 query checks them all; any failure is the same `invalid`.
        const resolved = await resolveAttachments(this.env, userId, msg.roomId, msg.id, fileIds);
        if (!resolved) throw new Error('invalid attachments');
        input.attachments = resolved.files;
        // R35: attached BEFORE the room fans out, so a peer's first read already finds them servable.
        // Only the rows this call flips from `ready` are ours to undo; every file that was `ready` must be
        // flipped here, or a concurrent send took it first (one message per file).
        flipped = await markAttached(this.env, userId, msg.id, fileIds);
        const mine = new Set(flipped);
        const missed = resolved.readyIds.filter((id) => !mine.has(id));
        // Not flipped by us: fine only when an overlapping attempt of THIS message id flipped it meanwhile.
        if (missed.length > 0 && (await attachedTo(this.env, msg.id, missed)) !== missed.length) {
          await this.revertAttached(msg.id, flipped);
          throw new Error('attachment taken');
        }
      }
      let r: Awaited<ReturnType<typeof room.send>>;
      try {
        r = await room.send(userId, input);
      } catch (err) {
        // The room may have stored the message before the call failed (a lost response): its files must stay
        // attached. If it never did, they stay attached to a message that does not exist (a logged leak).
        if (fileIds.length > 0) {
          console.error(JSON.stringify({ event: 'send-threw-files-kept', files: fileIds.length, error: err instanceof Error ? err.message.slice(0, 200) : 'unknown' }));
        }
        throw err;
      }
      if (!r.ok) await this.revertAttached(msg.id, flipped);
      reply = r.ok
        ? { t: 'ack', id: msg.id, seq: r.seq, createdAt: r.createdAt }
        : { t: 'nack', id: msg.id, reason: r.reason };
    } catch {
      reply = { t: 'nack', id: msg.id, reason: 'invalid' };
    }
    try {
      ws.send(JSON.stringify(reply));
    } catch {
      // socket closed meanwhile
    }
  }

  /** The room refused the send: this message's files go back to `ready`, free to be sent again. */
  private async revertAttached(messageId: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    try {
      await revertAttachedRows(this.env, messageId, ids);
    } catch (err) {
      console.error(JSON.stringify({ event: 'revert-attached-failed', error: String(err) }));
    }
  }

  /** Forwards an edit or unsend; the ack carries the message's original seq and createdAt. */
  private async routeChange(
    ws: WebSocket,
    msg: Extract<ClientMsg, { t: 'edit' | 'unsend' }>,
  ): Promise<void> {
    const userId = this.ctx.storage.kv.get<string>('userId');
    let reply: ServerMsg;
    try {
      if (!userId) throw new Error('no user');
      const room = this.env.CHAT_ROOM.get(this.env.CHAT_ROOM.idFromName(msg.roomId));
      const r = msg.t === 'edit' ? await room.edit(userId, msg.id, msg.text) : await room.unsend(userId, msg.id);
      const info = r.ok ? await room.messageInfo(msg.id) : null;
      reply =
        r.ok && info
          ? { t: 'ack', id: msg.id, seq: info.seq, createdAt: info.createdAt }
          : { t: 'nack', id: msg.id, reason: r.ok ? 'not_found' : r.reason };
    } catch {
      reply = { t: 'nack', id: msg.id, reason: 'invalid' };
    }
    try {
      ws.send(JSON.stringify(reply));
    } catch {
      // socket closed meanwhile
    }
  }

  /**
   * Approves or denies a new-device login. Only a still-pending, unexpired
   * request that belongs to this hub's user can change; anything else is
   * ignored silently so a socket learns nothing about other requests.
   */
  private async decideLogin(requestId: string, approve: boolean): Promise<void> {
    const userId = this.ctx.storage.kv.get<string>('userId');
    if (!userId) return;
    const res = await this.env.DB.prepare(
      `UPDATE login_requests SET status = ?
        WHERE id = ? AND user_id = ? AND status = 'pending' AND expires_at > ?`,
    )
      .bind(approve ? 'approved' : 'denied', requestId, userId, Date.now())
      .run();
    if (res.meta.changes > 0) {
      try {
        await this.activityResolve('login.request', requestId, approve ? 'approved' : 'denied');
      } catch {
        // the decision is already in D1; the log is best effort
      }
    }
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      // 1005/1006 are reserved and cannot be sent in a Close frame.
      ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // already closed
    }
    await this.syncOnline(new Set([ws]));
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'error');
    } catch {
      // already closed
    }
    await this.syncOnline(new Set([ws]));
  }

  /** Sends to every open socket of this user; a revoked session's socket gets nothing. */
  async deliver(msg: ServerMsg): Promise<void> {
    // A friend's hub announces its online state here; keep it so presenceOf need not ask again.
    // (The bare key `online` is this hub's own announced state, a different thing.)
    if (msg.t === 'online') this.ctx.storage.kv.put(PRESENCE_PREFIX + msg.userId, { online: msg.online, at: Date.now() });
    const payload = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      const state = ws.deserializeAttachment() as SocketState | null;
      if (!state) continue;
      if (this.isRevoked(state.sessionId)) {
        closeQuietly(ws, CLOSE_SESSION_REVOKED, 'session revoked');
        continue;
      }
      try {
        ws.send(payload);
      } catch {
        // socket is going away; its close handler cleans up
      }
    }
  }

  async isOnline(): Promise<boolean> {
    return this.openSockets().length > 0;
  }

  /** Drops the cached online state of `userId`; called when a friendship with them begins or ends. */
  async forgetPresence(userId: string): Promise<void> {
    this.ctx.storage.kv.delete(PRESENCE_PREFIX + userId);
  }

  /**
   * Online state of the given users, from the cache `deliver` keeps. A user not cached yet, or
   * cached longer than PRESENCE_CACHE_TTL_MS ago, is asked once (their hub's `isOnline`) and
   * remembered, so a lost `online` delivery heals. A failed ask serves the old cached value
   * (offline when there is none) and does not touch the entry. Callers pass friends only:
   * presence is never shown for anyone else.
   */
  async presenceOf(ids: string[]): Promise<Record<string, boolean>> {
    const kv = this.ctx.storage.kv;
    const read = (id: string): { online: boolean; at: number } | undefined => {
      const v = kv.get<unknown>(PRESENCE_PREFIX + id);
      // An entry from before timestamps (a bare boolean) reads as stale, not as a hit.
      if (typeof v === 'boolean') return { online: v, at: 0 };
      const e = v as { online?: unknown; at?: unknown } | undefined;
      return e && typeof e.online === 'boolean' && typeof e.at === 'number'
        ? { online: e.online, at: e.at }
        : undefined;
    };
    const out: Record<string, boolean> = {};
    await Promise.all(
      [...new Set(ids)].map(async (id) => {
        const cached = read(id);
        if (cached && Date.now() - cached.at < PRESENCE_CACHE_TTL_MS) {
          out[id] = cached.online;
          return;
        }
        const asked = Date.now();
        try {
          const online = await this.env.USER_HUB.get(this.env.USER_HUB.idFromName(id)).isOnline();
          // A delivery that landed while we were asking is newer than our answer.
          const now = read(id);
          if (now && now.at >= asked) {
            out[id] = now.online;
            return;
          }
          kv.put(PRESENCE_PREFIX + id, { online, at: Date.now() });
          out[id] = online;
        } catch {
          out[id] = cached?.online ?? false;
        }
      }),
    );
    return out;
  }

  /**
   * Revokes the given sessions here too, then closes their sockets with 4001.
   * Only call it for sessions D1 has already revoked. The ids are stored first
   * (durably, so they survive hibernation): a socket whose close fails, or an
   * upgrade that raced the revoke, is refused on its next frame or at once.
   */
  async kickSessions(sessionIds: string[]): Promise<void> {
    const now = Date.now();
    for (const id of sessionIds) this.ctx.storage.kv.put(REVOKED_PREFIX + id, now);
    await this.pushDropSessions(sessionIds);
    const ids = new Set(sessionIds);
    await this.closeRevoked((s) => ids.has(s.sessionId));
  }

  /**
   * Revokes every session of this user, now and later (disabled or deleted
   * account), forgets the messages that wait for their time, and closes every
   * socket with 4001. Nothing re-enables an account today; a future "enable"
   * must delete the REVOKED_ALL marker.
   */
  async kickAll(): Promise<void> {
    this.ctx.storage.kv.put(REVOKED_ALL, Date.now());
    this.ctx.storage.sql.exec('DELETE FROM push_subs');
    await this.schedule.clear();
    await this.closeRevoked(() => true);
  }

  // ---- Restore (PITR) -----------------------------------------------------------------------

  /** Whether this is the hub of user `name` (the user id it stored when a device first connected). */
  async isTarget(name: string): Promise<boolean> {
    return this.ctx.storage.kv.get<string>('userId') === name;
  }

  /** Bookmark of this hub's state at `at` (epoch ms, last 30 days). Read-only. */
  async pitrBookmark(at: number): Promise<string> {
    return this.pitr.bookmarkForTime(at);
  }

  /** What the restore route records before arming, read-only: this session and a bookmark of now (the fallback undo). */
  async pitrBefore(): Promise<{ instance: string; before: string }> {
    return { instance: this.instance, before: await this.pitr.currentBookmark() };
  }

  /**
   * Arms a restore to `bookmark`, closes every socket with 1012 so each device reconnects and says
   * hello to the restored hub, and restarts the object right after replying (the restart completes
   * the restore). `instance` is the session the caller read with `pitrBefore`: an older one means
   * this hub restarted since, so nothing is armed. Asking again with the same bookmark answers the
   * same result.
   */
  async pitrRestore(bookmark: string, instance: string): Promise<ArmResult<{ undo: string; instance: string }>> {
    if (instance !== this.instance) return { ok: false, reason: 'restarted' };
    return this.restoreArm.arm(this.pitr, bookmark, (undo) => {
      for (const ws of this.ctx.getWebSockets()) closeQuietly(ws, CLOSE_SERVICE_RESTART, 'restoring');
      return { undo, instance: this.instance };
    });
  }

  /**
   * Run by the restore route on the restarted hub; `same_instance` while this is still the session
   * that armed the restore, `armed` while this session has a restore armed itself (the next session
   * must take the call). Scheduled messages come first, whatever happens to the rest: none that the restore
   * brought back may go out by itself. Session revocation follows D1: the restore may bring back the push
   * subscription of a session revoked since the bookmark, and a revoked device must not get pushes.
   * A failed D1 read is answered (`failed`), not thrown, so the route can report it and try again.
   */
  async afterRestore(
    oldInstance: string,
  ): Promise<
    { ok: true } | { ok: false; reason: 'same_instance' | 'armed' } | { ok: false; reason: 'failed'; detail: string }
  > {
    if (oldInstance === this.instance) return { ok: false, reason: 'same_instance' };
    if (this.restoreArm.active) return { ok: false, reason: 'armed' };
    await this.schedule.settleRestore();
    const userId = this.ctx.storage.kv.get<string>('userId');
    const subs = this.pushSubs();
    if (userId && subs.length > 0) {
      let live: Set<string>;
      try {
        const { results } = await this.env.DB.prepare(
          `SELECT s.id FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.user_id = ? AND s.revoked_at IS NULL AND u.disabled_at IS NULL`,
        )
          .bind(userId)
          .all<{ id: string }>();
        live = new Set(results.map((r) => r.id));
      } catch (err) {
        return { ok: false, reason: 'failed', detail: errorDetail(err) };
      }
      await this.pushDropSessions([...new Set(subs.map((s) => s.sessionId))].filter((id) => !live.has(id)));
    }
    return { ok: true };
  }

  // ---- Scheduled messages (the rules live in ./schedule.ts) ------------------------------------

  override async alarm(): Promise<void> {
    await this.schedule.run();
  }

  async scheduleList(roomId: string): Promise<ScheduledMessage[]> {
    return this.schedule.list(roomId);
  }

  // Each change says whose hub this is: one that never had a socket does not know yet (like `pushSubscribe`).

  async schedulePut(userId: string, i: ScheduleInput): Promise<ScheduleResult> {
    this.ctx.storage.kv.put('userId', userId);
    return this.schedule.put(i);
  }

  async schedulePatch(userId: string, roomId: string, id: string, change: { text?: string; sendAt?: number }): Promise<ScheduleResult> {
    this.ctx.storage.kv.put('userId', userId);
    return this.schedule.patch(roomId, id, change);
  }

  async scheduleCancel(userId: string, roomId: string, id: string): Promise<ScheduleResult> {
    this.ctx.storage.kv.put('userId', userId);
    return this.schedule.cancel(roomId, id);
  }

  async scheduleSendNow(userId: string, roomId: string, id: string): Promise<ScheduleResult> {
    this.ctx.storage.kv.put('userId', userId);
    return this.schedule.sendNow(roomId, id);
  }

  // ---- Web Push (spec 7.5) -------------------------------------------------------------------

  /**
   * Stores this session's subscription. A session holds one (the older ones are dropped), and an
   * endpoint that arrives under a new session is rebound to it. False for a revoked session, so a
   * kicked device cannot subscribe again. `userId` is only needed when no socket ever told the hub.
   */
  async pushSubscribe(sessionId: string, sub: PushSubscriptionKeys, userId?: string): Promise<boolean> {
    if (this.isRevoked(sessionId)) return false;
    if (!isPushEndpointAllowed(sub.endpoint)) throw new Error('invalid endpoint');
    if (userId) this.ctx.storage.kv.put('userId', userId);
    const sql = this.ctx.storage.sql;
    this.ctx.storage.transactionSync(() => {
      sql.exec(
        `INSERT INTO push_subs (endpoint, session_id, p256dh, auth, created_at, fails) VALUES (?1, ?2, ?3, ?4, ?5, 0)
         ON CONFLICT(endpoint) DO UPDATE SET session_id = ?2, p256dh = ?3, auth = ?4, fails = 0`,
        sub.endpoint,
        sessionId,
        sub.p256dh,
        sub.auth,
        Date.now(),
      );
      sql.exec('DELETE FROM push_subs WHERE session_id = ? AND endpoint != ?', sessionId, sub.endpoint);
    });
    return true;
  }

  async pushUnsubscribe(endpoint: string): Promise<void> {
    this.ctx.storage.sql.exec('DELETE FROM push_subs WHERE endpoint = ?', endpoint);
  }

  /** Forgets the subscriptions of sessions that are gone. */
  async pushDropSessions(ids: string[]): Promise<void> {
    for (const id of ids) this.ctx.storage.sql.exec('DELETE FROM push_subs WHERE session_id = ?', id);
  }

  /** Sends the test push to this session's own subscription, whatever its screen state. Returns how many it tried. */
  async pushTest(sessionId: string): Promise<number> {
    const rows = this.pushSubs().filter((s) => s.sessionId === sessionId);
    if (rows.length === 0) return 0;
    try {
      const badge = await this.loadBadge(this.ctx.storage.kv.get<string>('userId') ?? null);
      await this.sendPush(rows, testPush(badge));
    } catch (err) {
      console.error(JSON.stringify({ event: 'push-test-failed', error: err instanceof Error ? err.message.slice(0, 200) : 'unknown' }));
    }
    return rows.length;
  }

  /** Resolves when the activity pushes started so far have finished. For tests. */
  async pushIdle(): Promise<void> {
    while (this.pushing.size > 0) await Promise.allSettled([...this.pushing]);
  }

  /**
   * A room event for this user, from the room (it counts the unread). Tells every socket, remembers the
   * room's unread for the app badge, and for a new message from someone else sends a Web Push to the
   * devices that are off screen. Cheapest checks first: D1 is asked only when someone would get a push.
   * Nothing here throws: a failed push must not look like a failed delivery.
   */
  async onRoomEvent(roomId: string, event: RoomEvent, unread: number, preceding?: RoomEvent): Promise<void> {
    await this.deliver({ t: 'events', roomId, events: preceding ? [preceding, event] : [event], ...(preceding ? { livePair: true } : {}) });
    try {
      this.ctx.storage.sql.exec(
        // Monotonic by event cursor: a late, older event must not overwrite a newer unread.
        `INSERT INTO room_badge (room_id, unread, cursor) VALUES (?1, ?2, ?3)
         ON CONFLICT(room_id) DO UPDATE SET unread = ?2, cursor = ?3 WHERE excluded.cursor >= room_badge.cursor`,
        roomId,
        unread,
        event.cursor,
      );
      if (event.kind !== 'message.created') return;
      // Sent silently: it counts in the badge above, but no device is told.
      if (event.message.flags & SILENT) return;
      const userId = this.ctx.storage.kv.get<string>('userId');
      if (!userId || event.message.senderId === userId) return;
      const subs = this.pushSubs();
      if (subs.length === 0) return;
      const targets = new Set(pushTargets(this.deviceStates(), subs, roomId, Date.now()));
      if (targets.size === 0) return;
      const [rooms, sender] = await this.env.DB.batch([
        this.env.DB.prepare('SELECT room_id, notify FROM room_members WHERE user_id = ?').bind(userId),
        this.env.DB.prepare('SELECT profile_name FROM users WHERE id = ?').bind(event.message.senderId),
      ]);
      const mine = (rooms?.results ?? []) as { room_id: string; notify: string }[];
      if (mine.find((r) => r.room_id === roomId)?.notify !== 'all') return;
      const name = ((sender?.results ?? [])[0] as { profile_name: string } | undefined)?.profile_name ?? 'ข้อความใหม่';
      await this.sendPush(
        subs.filter((s) => targets.has(s.endpoint)),
        messagePush(name, event.message, this.badgeOf(mine)),
      );
    } catch (err) {
      console.error(JSON.stringify({ event: 'push-failed', error: err instanceof Error ? err.message.slice(0, 200) : 'unknown' }));
    }
  }

  /** Starts the push for a stored activity row without holding up whoever logged it. */
  private pushActivityLater(id: string): void {
    const p = this.pushActivity(id).finally(() => this.pushing.delete(p));
    this.pushing.add(p);
    this.ctx.waitUntil(p);
  }

  private async pushActivity(id: string): Promise<void> {
    try {
      const raw = this.ctx.storage.sql.exec<RawActivity>('SELECT * FROM activity WHERE id = ?', id).toArray()[0];
      if (!raw) return;
      const row = toActivityRow(raw);
      if (!PUSH_KINDS.has(row.kind)) return;
      const subs = this.pushSubs();
      if (subs.length === 0) return;
      // No room: a device on the chat list has roomId null too, so only on-screen sessions are skipped.
      const targets = new Set(pushTargets(this.deviceStates(), subs, null, Date.now()));
      if (targets.size === 0) return;
      const userId = this.ctx.storage.kv.get<string>('userId');
      const statements = [
        this.env.DB.prepare('SELECT room_id, notify FROM room_members WHERE user_id = ?').bind(userId ?? ''),
      ];
      if (row.actorUserId) statements.push(this.env.DB.prepare('SELECT profile_name FROM users WHERE id = ?').bind(row.actorUserId));
      const [rooms, actor] = await this.env.DB.batch(statements);
      const name = ((actor?.results ?? [])[0] as { profile_name: string } | undefined)?.profile_name ?? null;
      const payload = activityPush(row, name, this.badgeOf((rooms?.results ?? []) as { room_id: string; notify: string }[]));
      if (!payload) return;
      await this.sendPush(subs.filter((s) => targets.has(s.endpoint)), payload);
    } catch (err) {
      console.error(JSON.stringify({ event: 'push-activity-failed', error: err instanceof Error ? err.message.slice(0, 200) : 'unknown' }));
    }
  }

  private pushSubs(): PushSubRow[] {
    return this.ctx.storage.sql
      .exec<{ endpoint: string; session_id: string; p256dh: string; auth: string } & Record<string, SqlStorageValue>>(
        'SELECT endpoint, session_id, p256dh, auth FROM push_subs',
      )
      .toArray()
      .map((r) => ({ endpoint: r.endpoint, sessionId: r.session_id, p256dh: r.p256dh, auth: r.auth }));
  }

  /** One entry per open, non-revoked socket: what each device shows now. */
  private deviceStates(): DeviceState[] {
    const out: DeviceState[] = [];
    for (const ws of this.openSockets()) {
      const s = ws.deserializeAttachment() as SocketState | null;
      if (s) out.push({ sessionId: s.sessionId, visible: s.visible, roomId: s.roomId, beatAt: s.beatAt });
    }
    return out;
  }

  /** Unread messages summed over the rooms that are not muted, from what each room last reported. */
  private badgeOf(rooms: { room_id: string; notify: string }[]): number {
    const loud = new Set(rooms.filter((r) => r.notify === 'all').map((r) => r.room_id));
    let total = 0;
    for (const r of this.ctx.storage.sql.exec<{ room_id: string; unread: number } & Record<string, SqlStorageValue>>('SELECT room_id, unread FROM room_badge')) {
      if (loud.has(r.room_id)) total += r.unread;
    }
    return total;
  }

  /** The badge for a push that is not about one message. Without D1 it counts every room, not none. */
  private async loadBadge(userId: string | null): Promise<number> {
    if (userId) {
      try {
        const { results } = await this.env.DB.prepare('SELECT room_id, notify FROM room_members WHERE user_id = ?')
          .bind(userId)
          .all<{ room_id: string; notify: string }>();
        return this.badgeOf(results);
      } catch {
        // fall through
      }
    }
    return this.ctx.storage.sql.exec<{ n: number | null } & Record<string, SqlStorageValue>>('SELECT SUM(unread) AS n FROM room_badge').one().n ?? 0;
  }

  /** Sends to each subscription on its own: one failing endpoint never holds back the others. */
  private async sendPush(subs: PushSubRow[], payload: PushPayload): Promise<void> {
    await Promise.allSettled(subs.map((s) => this.sendOne(s, payload)));
  }

  private async sendOne(sub: PushSubRow, payload: PushPayload): Promise<void> {
    const sql = this.ctx.storage.sql;
    let res: Response;
    try {
      const req = await buildPushRequest(sub, payload, this.env, Date.now());
      res = await this.pushTransport(req);
    } catch (err) {
      // A malformed stored key or a network error: the subscription stays, and nothing quotes it.
      console.error(JSON.stringify({ event: 'push-send-failed', host: hostOf(sub.endpoint), error: safeError(err, sub) }));
      return;
    }
    try {
      await res.body?.cancel();
    } catch {
      // nothing to read
    }
    const status = res.status;
    if (status >= 200 && status < 300) {
      sql.exec('UPDATE push_subs SET fails = 0 WHERE endpoint = ? AND fails > 0', sub.endpoint);
    } else if (status === 404 || status === 410) {
      sql.exec('DELETE FROM push_subs WHERE endpoint = ?', sub.endpoint);
    } else if (status === 429 || status >= 500) {
      sql.exec('UPDATE push_subs SET fails = fails + 1 WHERE endpoint = ?', sub.endpoint);
      sql.exec('DELETE FROM push_subs WHERE endpoint = ? AND fails >= ?', sub.endpoint, PUSH_MAX_FAILS);
    } else {
      console.error(JSON.stringify({ event: 'push-rejected', host: hostOf(sub.endpoint), status }));
    }
  }

  /**
   * Drops `revoked:<id>` keys older than SESSION_IDLE_REVOKE_MS: D1 deleted that session long ago, so
   * its cookie no longer resolves. REVOKED_ALL stays: a disabled account never comes back.
   */
  private pruneOldRevocations(): void {
    const kv = this.ctx.storage.kv;
    const cutoff = Date.now() - SESSION_IDLE_REVOKE_MS;
    for (const [key, revokedAt] of [...kv.list<number>({ prefix: REVOKED_PREFIX })]) {
      if (revokedAt < cutoff) kv.delete(key);
    }
  }

  private isRevoked(sessionId: string): boolean {
    const kv = this.ctx.storage.kv;
    return kv.get(REVOKED_ALL) !== undefined || kv.get(REVOKED_PREFIX + sessionId) !== undefined;
  }

  /** Each close is isolated: one that throws leaves that socket refused, not the rest open. */
  private async closeRevoked(match: (s: SocketState) => boolean): Promise<void> {
    const kicked = new Set<WebSocket>();
    for (const ws of this.ctx.getWebSockets()) {
      const state = ws.deserializeAttachment() as SocketState | null;
      if (!state || !match(state)) continue;
      if (closeQuietly(ws, CLOSE_SESSION_REVOKED, 'session revoked')) kicked.add(ws);
    }
    try {
      await this.syncOnline(kicked);
    } catch {
      // The online fan-out is best effort; the revoke itself is already stored.
    }
  }

  /** Open sockets of sessions that are still valid. */
  private openSockets(exclude: ReadonlySet<WebSocket> = new Set()): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => {
      if (ws.readyState !== WS_OPEN || exclude.has(ws)) return false;
      const state = ws.deserializeAttachment() as SocketState | null;
      return state !== null && !this.isRevoked(state.sessionId);
    });
  }

  /**
   * Compares "has an open socket" with the last value announced (kept in
   * storage so it survives hibernation) and fans out only real transitions.
   */
  private async syncOnline(closing: ReadonlySet<WebSocket> = new Set()): Promise<void> {
    const online = this.openSockets(closing).length > 0;
    const announced = this.ctx.storage.kv.get<boolean>('online') ?? false;
    if (online === announced) return;
    this.ctx.storage.kv.put('online', online);

    const userId = this.ctx.storage.kv.get<string>('userId');
    if (!userId) return;
    const { results } = await this.env.DB.prepare(
      `SELECT CASE WHEN user_a = ?1 THEN user_b ELSE user_a END AS friend_id
         FROM relationships
        WHERE status = 'friends' AND (user_a = ?1 OR user_b = ?1)`,
    )
      .bind(userId)
      .all<{ friend_id: string }>();
    await Promise.allSettled(
      results.map((r) =>
        this.env.USER_HUB.get(this.env.USER_HUB.idFromName(r.friend_id)).deliver({
          t: 'online',
          userId,
          online,
        }),
      ),
    );
  }
}
