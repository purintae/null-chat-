import { CLOSE_POLICY, CLOSE_SESSION_REVOKED, type ClientMsg, type ServerMsg } from '@/shared/protocol';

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
  /** A queued chat message got a nack or no ack within 10 s: show "send again". */
  onSendFailed?(id: string): void;
}

export interface SocketOpts {
  backoffMs?: number[];
  /** Current per-room cursors, sent in `hello` on every (re)connect. */
  getCursors?: () => Record<string, number>;
}

export const ACK_TIMEOUT_MS = 10_000;
export const PING_MS = 25_000;
export const DEFAULT_BACKOFF_MS = [500, 1000, 2000, 5000, 10000];

export function socketUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/api/socket`;
}

export class ChatSocket {
  private ws: WebSocket | null = null;
  private queue: SendMsg[] = [];
  private headOnWire = false;
  private ackTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private stopped = false;
  private activeRoom: string | null = null;
  private readonly backoff: number[];

  constructor(
    private readonly url: string,
    private readonly handlers: SocketHandlers,
    private readonly opts: SocketOpts = {},
  ) {
    this.backoff = opts.backoffMs ?? DEFAULT_BACKOFF_MS;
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

  private onVisibility = (): void => this.sendPresence();

  private open(): void {
    this.handlers.onStatus('connecting');
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.attempt = 0;
      this.headOnWire = false;
      this.handlers.onStatus('open');
      this.send({ t: 'hello', cursors: this.opts.getCursors?.() ?? {} });
      if (this.activeRoom !== null) this.sendPresence();
      this.startPing();
      this.pump();
    };
    ws.onmessage = (ev) => {
      let m: ServerMsg;
      try {
        m = JSON.parse(String(ev.data)) as ServerMsg;
      } catch {
        return;
      }
      this.onServer(m);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.stopPing();
      this.headOnWire = false;
      this.clearAck();
      const permanent = ev.code === CLOSE_SESSION_REVOKED || ev.code === CLOSE_POLICY;
      // Offline rule: a head that cannot be sent for 10 s from now fails.
      // After an explicit close() nothing more is sent, so no clock starts.
      if (!this.stopped) this.pump();
      this.handlers.onStatus('closed', { code: ev.code, permanent });
      if (this.stopped || permanent) return;
      const delay = this.backoff[Math.min(this.attempt, this.backoff.length - 1)]!;
      this.attempt++;
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.open();
      }, delay);
    };
  }

  private onServer(m: ServerMsg): void {
    if ((m.t === 'ack' || m.t === 'nack') && this.queue[0]?.id === m.id) {
      this.clearAck();
      this.queue.shift();
      this.headOnWire = false;
      if (m.t === 'nack') this.handlers.onSendFailed?.(m.id);
      this.handlers.onMessage(m);
      this.pump();
      return;
    }
    // Late/duplicate acks and acks for edit/unsend are not in the outbox.
    this.handlers.onMessage(m);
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
    this.queue.shift();
    this.headOnWire = false;
    this.handlers.onSendFailed?.(id);
    this.pump();
  }

  private clearAck(): void {
    if (this.ackTimer) clearTimeout(this.ackTimer);
    this.ackTimer = null;
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === 1) this.ws.send('ping');
    }, PING_MS);
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }
}
