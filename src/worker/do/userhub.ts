import { DurableObject } from 'cloudflare:workers';
import { PBKDF2_ITERATIONS } from '../../shared/limits';
import {
  CLOSE_POLICY,
  CLOSE_SESSION_REVOKED,
  type ClientMsg,
  type ServerMsg,
} from '../../shared/protocol';
import { hashPassword, verifyPassword } from '../auth/password';
import type { Env } from '../env';

/** Per-socket state, kept in the hibernation-safe attachment. */
interface SocketState {
  sessionId: string;
  deviceLabel: string;
  visible: boolean;
  roomId: string | null;
  beatAt: number;
}

const WS_OPEN = 1;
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
      return isStr(m.roomId) && isStr(m.id) && isStr(m.text) ? (v as ClientMsg) : null;
    case 'edit':
      return isStr(m.roomId) && isStr(m.id) && isStr(m.text) ? (v as ClientMsg) : null;
    case 'unsend':
      return isStr(m.roomId) && isStr(m.id) ? (v as ClientMsg) : null;
    case 'read':
    case 'delivered':
      return isStr(m.roomId) && isCursor(m.seq) ? (v as ClientMsg) : null;
    case 'typing':
      return isStr(m.roomId) ? (v as ClientMsg) : null;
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

export class UserHub extends DurableObject<Env> {
  private dummyHash: Promise<string> | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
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
    this.ctx.storage.kv.put('userId', userId);
    await this.syncOnline();
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const msg = parseClientMsg(data);
    if (!msg) {
      ws.close(CLOSE_POLICY, 'invalid message');
      return;
    }
    const state = ws.deserializeAttachment() as SocketState;
    state.beatAt = Date.now();
    if (msg.t === 'presence') {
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
            // socket closed meanwhile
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
      const input: { id: string; text: string; replyToId?: string } = { id: msg.id, text: msg.text };
      if (typeof msg.replyToId === 'string') input.replyToId = msg.replyToId;
      const r = await room.send(userId, input);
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
    await this.env.DB.prepare(
      `UPDATE login_requests SET status = ?
        WHERE id = ? AND user_id = ? AND status = 'pending' AND expires_at > ?`,
    )
      .bind(approve ? 'approved' : 'denied', requestId, userId, Date.now())
      .run();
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

  /** Sends to every open socket of this user. */
  async deliver(msg: ServerMsg): Promise<void> {
    const payload = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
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

  /** Closes the sockets of the given (revoked) sessions with code 4001. */
  async kickSessions(sessionIds: string[]): Promise<void> {
    const ids = new Set(sessionIds);
    const kicked = new Set<WebSocket>();
    for (const ws of this.ctx.getWebSockets()) {
      const state = ws.deserializeAttachment() as SocketState | null;
      if (state && ids.has(state.sessionId)) {
        ws.close(CLOSE_SESSION_REVOKED, 'session revoked');
        kicked.add(ws);
      }
    }
    if (kicked.size > 0) await this.syncOnline(kicked);
  }

  private openSockets(exclude: ReadonlySet<WebSocket> = new Set()): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => ws.readyState === WS_OPEN && !exclude.has(ws));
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
