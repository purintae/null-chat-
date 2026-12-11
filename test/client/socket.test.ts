import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMsg, ServerMsg } from '@/shared/protocol';
import { ChatSocket } from '@/client/socket';

class FakeWS {
  static instances: FakeWS[] = [];
  static OPEN = 1;
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeWS.instances.push(this);
  }
  send(d: string) {
    this.sent.push(d);
  }
  close() {
    this.readyState = 3;
    this.onclose?.({ code: 1000 });
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  receive(m: ServerMsg) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  frames(): (ClientMsg | 'ping')[] {
    return this.sent.map((s) => (s === 'ping' ? 'ping' : (JSON.parse(s) as ClientMsg)));
  }
}

type Send = Extract<ClientMsg, { t: 'send' }>;
const chat = (id: string): Send => ({ t: 'send', roomId: 'r1', id, text: id });
const last = () => FakeWS.instances[FakeWS.instances.length - 1]!;

function setup() {
  const received: ServerMsg[] = [];
  const statuses: string[] = [];
  const infos: Array<{ code: number; permanent: boolean } | undefined> = [];
  const failed: string[] = [];
  const sock = new ChatSocket(
    'wss://x/api/socket',
    { onMessage: (m) => received.push(m), onStatus: (s, info) => {
        statuses.push(s);
        if (s === 'closed') infos.push(info);
      }, onSendFailed: (id) => failed.push(id) },
    { getCursors: () => ({ r1: 7 }) },
  );
  sock.connect();
  return { sock, received, statuses, failed, infos };
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeWS.instances = [];
  vi.stubGlobal('WebSocket', FakeWS);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ChatSocket', () => {
  it('sends hello with cursors on open', () => {
    const { statuses } = setup();
    last().open();
    expect(last().frames()[0]).toEqual({ t: 'hello', cursors: { r1: 7 } });
    expect(statuses).toEqual(['connecting', 'open']);
  });

  it('after reconnect sends hello first, then resends pending with the same ids', () => {
    const { sock } = setup();
    last().open();
    sock.sendChat(chat('m1'));
    sock.sendChat(chat('m2'));
    expect(last().frames().filter((f) => f !== 'ping').map((f) => (f as ClientMsg).t)).toEqual(['hello', 'send']);
    last().drop();
    vi.advanceTimersByTime(500);
    expect(FakeWS.instances).toHaveLength(2);
    last().open();
    const f = last().frames() as ClientMsg[];
    expect(f[0]).toEqual({ t: 'hello', cursors: { r1: 7 } });
    expect(f[1]).toEqual(chat('m1'));
    expect(f).toHaveLength(2); // m2 still waits for m1's ack
    last().receive({ t: 'ack', id: 'm1', seq: 1, createdAt: 1 });
    expect((last().frames() as ClientMsg[])[2]).toEqual(chat('m2'));
  });

  it('queue sends one at a time and preserves order', () => {
    const { sock } = setup();
    last().open();
    sock.sendChat(chat('m1'));
    sock.sendChat(chat('m2'));
    sock.sendChat(chat('m3'));
    const sends = () => (last().frames() as ClientMsg[]).filter((f) => f.t === 'send').map((f) => (f as Send).id);
    expect(sends()).toEqual(['m1']);
    last().receive({ t: 'ack', id: 'm1', seq: 1, createdAt: 1 });
    expect(sends()).toEqual(['m1', 'm2']);
    last().receive({ t: 'nack', id: 'm2', reason: 'too_long' });
    expect(sends()).toEqual(['m1', 'm2', 'm3']);
  });

  it('ack removes from pending; nack marks failed', () => {
    const { sock, received, failed } = setup();
    last().open();
    sock.sendChat(chat('m1'));
    last().receive({ t: 'ack', id: 'm1', seq: 1, createdAt: 1 });
    expect(sock.pendingIds()).toEqual([]);
    sock.sendChat(chat('m2'));
    last().receive({ t: 'nack', id: 'm2', reason: 'not_allowed' });
    expect(sock.pendingIds()).toEqual([]);
    expect(failed).toEqual(['m2']);
    expect(received.map((m) => m.t)).toEqual(['ack', 'nack']);
    vi.advanceTimersByTime(20_000);
    expect(failed).toEqual(['m2']); // timer cleared
  });

  it('no ack within 10s marks failed', () => {
    const { sock, failed } = setup();
    last().open();
    sock.sendChat(chat('m1'));
    sock.sendChat(chat('m2'));
    vi.advanceTimersByTime(9_999);
    expect(failed).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(failed).toEqual(['m1']);
    // queue moves on to the next message
    expect((last().frames() as ClientMsg[]).some((f) => f.t === 'send' && (f as Send).id === 'm2')).toBe(true);
  });

  it('ack clock restarts when the head is resent after a reconnect', () => {
    const { sock, failed } = setup();
    last().open();
    sock.sendChat(chat('m1'));
    vi.advanceTimersByTime(9_000);
    last().drop();
    vi.advanceTimersByTime(500);
    last().open(); // resent at t=9.5s
    vi.advanceTimersByTime(9_999);
    expect(failed).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(failed).toEqual(['m1']);
  });

  it('a head that stays offline for 10 s fails', () => {
    const { sock, failed } = setup();
    sock.sendChat(chat('m1'));
    vi.advanceTimersByTime(10_000);
    expect(failed).toEqual(['m1']);
  });

  it('an ack arriving late, or for an edit, is passed through and does not break the queue', () => {
    const { sock, received } = setup();
    last().open();
    sock.sendChat(chat('m1'));
    last().receive({ t: 'ack', id: 'm1', seq: 1, createdAt: 1 });
    last().receive({ t: 'ack', id: 'm1', seq: 1, createdAt: 1 });
    last().receive({ t: 'ack', id: 'other', seq: 4, createdAt: 1 });
    sock.sendChat(chat('m2'));
    expect(sock.pendingIds()).toEqual(['m2']);
    expect(received).toHaveLength(3);
  });

  it('reconnects with backoff 500, 1000, 2000 and resets after open', () => {
    setup();
    last().drop();
    vi.advanceTimersByTime(499);
    expect(FakeWS.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeWS.instances).toHaveLength(2);
    last().drop();
    vi.advanceTimersByTime(999);
    expect(FakeWS.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeWS.instances).toHaveLength(3);
    last().open();
    last().drop();
    vi.advanceTimersByTime(500);
    expect(FakeWS.instances).toHaveLength(4);
  });

  it('does not reconnect after the session is revoked', () => {
    setup();
    last().open();
    last().drop(4001);
    vi.advanceTimersByTime(60_000);
    expect(FakeWS.instances).toHaveLength(1);
  });

  it('reports the close code and whether it is permanent', () => {
    const { infos } = setup();
    last().open();
    last().drop(1006);
    vi.advanceTimersByTime(500);
    last().open();
    last().drop(4001);
    vi.advanceTimersByTime(60_000);
    expect(infos).toEqual([
      { code: 1006, permanent: false },
      { code: 4001, permanent: true },
    ]);
  });

  it('policy close 1008 is permanent too', () => {
    const { infos } = setup();
    last().open();
    last().drop(1008);
    expect(infos).toEqual([{ code: 1008, permanent: true }]);
  });

  it('an explicit close() does not pump the outbox or start an ack timer', () => {
    const { sock, failed } = setup();
    last().open();
    sock.sendChat(chat('m1'));
    const sentBefore = last().sent.length;
    const ws = last();
    sock.close();
    expect(ws.sent.length).toBe(sentBefore);
    vi.advanceTimersByTime(60_000);
    expect(failed).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('pings every 25 seconds while open', () => {
    setup();
    last().open();
    vi.advanceTimersByTime(25_000);
    expect(last().sent.filter((s) => s === 'ping')).toHaveLength(1);
    vi.advanceTimersByTime(25_000);
    expect(last().sent.filter((s) => s === 'ping')).toHaveLength(2);
  });

  it('sends presence on visibilitychange and when the room changes', () => {
    const { sock } = setup();
    last().open();
    sock.setActiveRoom('r1');
    expect((last().frames() as ClientMsg[]).at(-1)).toEqual({ t: 'presence', visible: true, roomId: 'r1' });
    document.dispatchEvent(new Event('visibilitychange'));
    expect((last().frames() as ClientMsg[]).at(-1)).toMatchObject({ t: 'presence', roomId: 'r1' });
  });

  it('resync sends hello for the given rooms', () => {
    const { sock } = setup();
    last().open();
    sock.resync({ r2: 3 });
    expect((last().frames() as ClientMsg[]).at(-1)).toEqual({ t: 'hello', cursors: { r2: 3 } });
  });
});
