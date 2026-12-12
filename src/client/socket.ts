import { PRESENCE_BEAT_MS } from '@/shared/limits';
import { CLOSE_POLICY, CLOSE_SESSION_REVOKED, type ClientMsg, type ServerMsg } from '@/shared/protocol';
import { noteServerTime } from './clock';

export type SocketStatus = 'connecting' | 'open' | 'closed';
type SendMsg = Extract<ClientMsg, { t: 'send' }>;

/** Why the socket closed. `permanent` means it will not reconnect (revoked session or policy close). */
export interface CloseInfo {
  code: number;
  permanent: boolean;
}

export interface SocketHandlers {
  onMessage(m: ServerMsg): void;
  /** `info` is present only with 'closed'. */
  onStatus(s: SocketStatus, info?: CloseInfo): void;
  /** A queued chat message got a nack, or no ack even after one forced reconnect: show "send again". */
  onSendFailed?(id: string): void;
  /**
   * Two or more attempts in a row closed without ever opening. A refused upgrade
   * (e.g. a revoked session's 401) reaches the browser only as 1006, so the app
   * should check the session over HTTP.
   */
  onOpenFailures?(): void;
}

export interface SocketOpts {
  backoffMs?: number[];
  /** Current per-room cursors, sent in `hello` on every (re)connect. */
  getCursors?: () => Record<string, number>;
  /** Source of the backoff jitter, [0, 1). Defaults to Math.random. */
  random?: () => number;
}

export const ACK_TIMEOUT_MS = 10_000;
export const PING_MS = 25_000;
/** A ping without a pong for this long means the socket is dead. */
export const PONG_TIMEOUT_MS = 10_000;
/** The backoff resets only after a socket stayed open this long. */
export const STABLE_MS = 5_000;
export const DEFAULT_BACKOFF_MS = [500, 1000, 2000, 5000, 10000];
/** Each delay is scaled by a random factor in [1 - JITTER, 1 + JITTER). */
export const JITTER = 0.2;
/** Reported for a socket this client dropped itself (dead: no pong or no ack). */
const CLOSE_DROPPED = 1006;

export function socketUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/api/socket`;
}

export class ChatSocket {
  private ws: WebSocket | null = null;
  private queue: SendMsg[] = [];
  private headOnWire = false;
  /** The head that already had its one forced reconnect after an ack timeout. */
  private forcedFor: string | null = null;
  private ackTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private beatTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;
  private stableTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private failedOpens = 0;
  private stopped = false;
  private activeRoom: string | null = null;
  private readonly backoff: number[];
  private readonly random: () => number;

  constructor(
    private readonly url: string,
    private readonly handlers: SocketHandlers,
    private readonly opts: SocketOpts = {},
  ) {
    this.backoff = opts.backoffMs ?? DEFAULT_BACKOFF_MS;
    this.random = opts.random ?? Math.random;
  }

  connect(): void {
    this.stopped = false;
    document.addEventListener('visibilitychange', this.onVisibility);
    this.open();
  }

  close(): void {
    this.stopped = true;
    document.removeEventListener('visibilitychange', this.onVisibility);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.clearAck();
    this.stopPing();
    this.clearStable();
    this.ws?.close();
  }

  /** Fire-and-forget; dropped when offline (`hello` re-syncs on reconnect). */
  send(m: ClientMsg): void {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m));
  }

  /** Queue a chat message. One is on the wire at a time, which keeps per-sender order. */
  sendChat(m: SendMsg): void {
    this.queue.push(m);
    this.pump();
  }

  pendingIds(): string[] {
    return this.queue.map((m) => m.id);
  }

  /** Ask the server to replay events for stale rooms. */
  resync(cursors: Record<string, number>): void {
    this.send({ t: 'hello', cursors });
  }

  setActiveRoom(roomId: string | null): void {
    this.activeRoom = roomId;
    this.sendPresence();
  }

  private sendPresence(): void {
    this.send({ t: 'presence', visible: document.visibilityState !== 'hidden', roomId: this.activeRoom });
  }

  /** Back in view, the socket may have died in the background: check it at once. */
  private onVisibility = (): void => {
    if (document.visibilityState !== 'hidden') this.ping();
    this.sendPresence();
  };

  private open(): void {
    this.handlers.onStatus('connecting');
    const sentAt = Date.now();
    const ws = new WebSocket(this.url);
    this.ws = ws;
    let opened = false;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      opened = true;
      this.failedOpens = 0;
      this.headOnWire = false;
      // A server that accepts and then closes at once must not reset the backoff.
      this.stableTimer = setTimeout(() => {
        this.stableTimer = null;
        this.attempt = 0;
      }, STABLE_MS);
      this.handlers.onStatus('open');
      this.send({ t: 'hello', cursors: this.opts.getCursors?.() ?? {} });
      // Always: a device on the chat list (no room) is on screen too, and the server must know at once.
      this.sendPresence();
      this.startPing();
      this.pump();
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      if (ev.data === 'pong') {
        this.clearPong();
        return;
      }
      let m: ServerMsg;
      try {
        m = JSON.parse(String(ev.data)) as ServerMsg;
      } catch {
        return;
      }
      if (m.t === 'clock') {
        noteServerTime(m.now, sentAt, Date.now());
        return;
      }
      this.onServer(m);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.afterClose(ev.code, opened);
    };
  }

  /** Gives up on a socket that looks open but answers nothing, and reconnects. */
  private drop(): void {
    const ws = this.ws;
    if (!ws) return;
    this.ws = null; // its own close event is ignored from here on
    try {
      ws.close();
    } catch {
      // already closing
    }
    this.afterClose(CLOSE_DROPPED, true);
  }

  private afterClose(code: number, opened: boolean): void {
    this.stopPing();
    this.clearStable();
    this.headOnWire = false;
    this.clearAck();
    const permanent = code === CLOSE_SESSION_REVOKED || code === CLOSE_POLICY;
    // Offline rule: a head that cannot be sent for 10 s from now fails.
    // After an explicit close() nothing more is sent, so no clock starts.
    if (!this.stopped) this.pump();
    this.handlers.onStatus('closed', { code, permanent });
    if (this.stopped || permanent) return;
    if (!opened && ++this.failedOpens >= 2) this.handlers.onOpenFailures?.();
    const base = this.backoff[Math.min(this.attempt, this.backoff.length - 1)]!;
    const delay = Math.round(base * (1 - JITTER + 2 * JITTER * this.random()));
    this.attempt++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, delay);
  }

  private onServer(m: ServerMsg): void {
    if ((m.t === 'ack' || m.t === 'nack') && this.queue[0]?.id === m.id) {
      this.clearAck();
      this.shiftHead();
      if (m.t === 'nack') this.handlers.onSendFailed?.(m.id);
      this.handlers.onMessage(m);
      this.pump();
      return;
    }
    // Late/duplicate acks and acks for edit/unsend are not in the outbox.
    this.handlers.onMessage(m);
  }

  private shiftHead(): void {
    this.queue.shift();
    this.headOnWire = false;
    this.forcedFor = null;
  }

  private pump(): void {
    const head = this.queue[0];
    if (!head) return;
    // Offline, the clock runs from when a message becomes head.
    if (!this.ackTimer) this.ackTimer = setTimeout(() => this.onAckTimeout(head.id), ACK_TIMEOUT_MS);
    if (this.headOnWire || !this.ws || this.ws.readyState !== 1) return;
    this.headOnWire = true;
    // On the wire: the 10 s clock restarts and governs from here.
    this.clearAck();
    this.ackTimer = setTimeout(() => this.onAckTimeout(head.id), ACK_TIMEOUT_MS);
    this.send(head);
  }

  private onAckTimeout(id: string): void {
    this.ackTimer = null;
    if (this.queue[0]?.id !== id) return;
    if (this.headOnWire && this.forcedFor !== id) {
      // Sent on this socket and never answered: the socket may be dead. Reconnect
      // once; the head goes out again with the same id (the server dedupes it).
      this.forcedFor = id;
      this.drop();
      return;
    }
    this.shiftHead();
    this.handlers.onSendFailed?.(id);
    this.pump();
  }

  private clearAck(): void {
    if (this.ackTimer) clearTimeout(this.ackTimer);
    this.ackTimer = null;
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => this.ping(), PING_MS);
    // A ping is answered without waking the server, so it cannot say "still on screen". Presence can:
    // while visible, say it again, or the server treats this device as off screen after PRESENCE_STALE_MS.
    this.beatTimer = setInterval(() => {
      if (document.visibilityState === 'visible') this.sendPresence();
    }, PRESENCE_BEAT_MS);
  }

  /** Sends a ping; without any pong within PONG_TIMEOUT_MS the socket is dropped. */
  private ping(): void {
    if (!this.ws || this.ws.readyState !== 1) return;
    this.ws.send('ping');
    this.pongTimer ??= setTimeout(() => {
      this.pongTimer = null;
      this.drop();
    }, PONG_TIMEOUT_MS);
  }

  private clearPong(): void {
    if (this.pongTimer) clearTimeout(this.pongTimer);
    this.pongTimer = null;
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    if (this.beatTimer) clearInterval(this.beatTimer);
    this.beatTimer = null;
    this.clearPong();
  }

  private clearStable(): void {
    if (this.stableTimer) clearTimeout(this.stableTimer);
    this.stableTimer = null;
  }
}
