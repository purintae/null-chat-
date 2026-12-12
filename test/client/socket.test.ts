import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMsg, ServerMsg } from '@/shared/protocol';
import { ChatSocket } from '@/client/socket';
import { clockOffset, resetClock } from '@/client/clock';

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
  pong() {
    this.onmessage?.({ data: 'pong' });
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

/** Every socket a test made; closed afterwards so its document listener cannot leak into the next test. */
const made: ChatSocket[] = [];

function setup(random: () => number = () => 0.5) {
  const received: ServerMsg[] = [];
  const statuses: string[] = [];
  const infos: Array<{ code: number; permanent: boolean } | undefined> = [];
  const failed: string[] = [];
  let openFailureChecks = 0;
  const sock = new ChatSocket(
    'wss://x/api/socket',
    {
      onMessage: (m) => received.push(m),
      onStatus: (s, info) => {
        statuses.push(s);
        if (s === 'closed') infos.push(info);
      },
      onSendFailed: (id) => failed.push(id),
      onOpenFailures: () => openFailureChecks++,
    },
    // random 0.5 → jitter factor exactly 1, so delays below are the plain backoff.
    { getCursors: () => ({ r1: 7 }), random },
  );
  sock.connect();
  made.push(sock);
  return { sock, received, statuses, failed, infos, openFailureChecks: () => openFailureChecks };
}

const sendIds = (ws: FakeWS) =>
  (ws.frames().filter((f) => f !== 'ping') as ClientMsg[]).filter((f) => f.t === 'send').map((f) => (f as Send).id);

beforeEach(() => {
  vi.useFakeTimers();
  FakeWS.instances = [];
  vi.stubGlobal('WebSocket', FakeWS);
});
afterEach(() => {
  for (const sock of made.splice(0)) sock.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ChatSocket', () => {
  it('feeds the clock frame to the server clock and does not pass it on', () => {
    resetClock();
    vi.setSystemTime(1_000);
    const { received } = setup(); // the upgrade request leaves at 1_000
    last().open();
    vi.setSystemTime(1_200);
    last().receive({ t: 'clock', now: 10_000 });
    expect(received).toEqual([]);
    expect(clockOffset()).toBe(8_900); // midpoint 1_100
  });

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
    expect(last().frames().filter((f) => f !== 'ping').map((f) => (f as ClientMsg).t)).toEqual(['hello', 'presence', 'send']);
    last().drop();
    vi.advanceTimersByTime(500);
    expect(FakeWS.instances).toHaveLength(2);
    last().open();
    const f = last().frames() as ClientMsg[];
    expect(f[0]).toEqual({ t: 'hello', cursors: { r1: 7 } });
    expect(f[1]).toEqual({ t: 'presence', visible: true, roomId: null }); // right after hello
    expect(f[2]).toEqual(chat('m1'));
    expect(f).toHaveLength(3); // m2 still waits for m1's ack
    last().receive({ t: 'ack', id: 'm1', seq: 1, createdAt: 1 });
    expect((last().frames() as ClientMsg[])[3]).toEqual(chat('m2'));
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

  it('no ack within 10 s reconnects once and resends the same id; a second timeout marks failed', () => {
    const { sock, failed, infos } = setup();
    last().open();
    sock.sendChat(chat('m1'));
    sock.sendChat(chat('m2'));
    vi.advanceTimersByTime(9_999);
    expect(failed).toEqual([]);
    vi.advanceTimersByTime(1);
    // The socket looked open but may be dead: drop it and reconnect instead of failing.
    expect(failed).toEqual([]);
    expect(infos).toEqual([{ code: 1006, permanent: false }]);
    vi.advanceTimersByTime(500);
    expect(FakeWS.instances).toHaveLength(2);
    last().open();
    expect(sendIds(last())).toEqual(['m1']);
    vi.advanceTimersByTime(9_999);
    expect(failed).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(failed).toEqual(['m1']);
    expect(FakeWS.instances).toHaveLength(2); // only one forced reconnect per message
    // queue moves on to the next message
    expect(sendIds(last())).toEqual(['m1', 'm2']);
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
    expect(FakeWS.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(failed).toEqual([]);
    vi.advanceTimersByTime(500);
    expect(FakeWS.instances).toHaveLength(3); // the forced reconnect, not a failure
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

  it('reconnects with backoff 500, 1000, 2000 and resets once open for 5 s', () => {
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
    vi.advanceTimersByTime(5_000);
    last().drop();
    vi.advanceTimersByTime(500);
    expect(FakeWS.instances).toHaveLength(4);
  });

  it('a quick accept-then-close does not reset the backoff (no 1011 loop)', () => {
    setup();
    last().drop();
    vi.advanceTimersByTime(500);
    last().drop();
    vi.advanceTimersByTime(1000);
    expect(FakeWS.instances).toHaveLength(3);
    last().open();
    vi.advanceTimersByTime(4_999);
    last().drop(1011);
    vi.advanceTimersByTime(1_999);
    expect(FakeWS.instances).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(FakeWS.instances).toHaveLength(4); // 2000 ms, the next step, not 500
  });

  it('adds up to ±20% jitter to each delay', () => {
    setup(() => 0);
    last().drop();
    vi.advanceTimersByTime(399);
    expect(FakeWS.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeWS.instances).toHaveLength(2); // 500 × 0.8

    FakeWS.instances = [];
    setup(() => 0.999_999);
    last().drop();
    vi.advanceTimersByTime(599);
    expect(FakeWS.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeWS.instances).toHaveLength(2); // 500 × 1.2
  });

  it('asks the app to check the session after two attempts in a row never opened', () => {
    const { openFailureChecks } = setup();
    last().drop(); // a refused upgrade (e.g. 401) reaches the browser as 1006
    expect(openFailureChecks()).toBe(0);
    vi.advanceTimersByTime(500);
    last().drop();
    expect(openFailureChecks()).toBe(1);
    vi.advanceTimersByTime(1000);
    last().open();
    last().drop(); // it opened: the count starts again
    vi.advanceTimersByTime(2000);
    last().drop();
    expect(openFailureChecks()).toBe(1);
    vi.advanceTimersByTime(5000);
    last().drop();
    expect(openFailureChecks()).toBe(2);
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
    last().pong();
    vi.advanceTimersByTime(25_000);
    expect(last().sent.filter((s) => s === 'ping')).toHaveLength(2);
    expect(FakeWS.instances).toHaveLength(1);
  });

  it('a missed pong drops the socket, reconnects and resends the head with the same id', () => {
    const { sock, statuses, failed } = setup();
    last().open();
    document.dispatchEvent(new Event('visibilitychange')); // pings at once when visible
    expect(last().sent.filter((s) => s === 'ping')).toHaveLength(1);
    vi.advanceTimersByTime(1_000);
    sock.sendChat(chat('m1'));
    vi.advanceTimersByTime(8_999);
    expect(statuses.at(-1)).toBe('open');
    vi.advanceTimersByTime(1); // 10 s without a pong
    expect(statuses.at(-1)).toBe('closed');
    vi.advanceTimersByTime(500);
    expect(FakeWS.instances).toHaveLength(2);
    last().open();
    expect(sendIds(last())).toEqual(['m1']);
    last().receive({ t: 'ack', id: 'm1', seq: 1, createdAt: 1 });
    expect(sock.pendingIds()).toEqual([]);
    expect(failed).toEqual([]);
  });

  it('a pong in time keeps the socket', () => {
    const { statuses } = setup();
    last().open();
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(9_000);
    last().pong();
    vi.advanceTimersByTime(15_000);
    expect(statuses).toEqual(['connecting', 'open']);
  });

  it('sends presence on visibilitychange and when the room changes', () => {
    const { sock } = setup();
    last().open();
    sock.setActiveRoom('r1');
    expect((last().frames() as ClientMsg[]).at(-1)).toEqual({ t: 'presence', visible: true, roomId: 'r1' });
    document.dispatchEvent(new Event('visibilitychange'));
    expect((last().frames() as ClientMsg[]).at(-1)).toMatchObject({ t: 'presence', roomId: 'r1' });
  });

  describe('presence heartbeat', () => {
    const presences = (ws: FakeWS) => (ws.frames().filter((f) => f !== 'ping') as ClientMsg[]).filter((f) => f.t === 'presence');
    const setVisibility = (v: 'visible' | 'hidden') =>
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(v);

    afterEach(() => vi.restoreAllMocks());

    /** Advances in 25 s steps, answering each ping, so the socket is never judged dead. */
    const beats = (n: number) => {
      for (let i = 0; i < n; i++) {
        vi.advanceTimersByTime(25_000);
        last().pong();
      }
    };

    it('resends the current presence every 25 s while visible', () => {
      setVisibility('visible');
      const { sock } = setup();
      last().open();
      sock.setActiveRoom('r1');
      const before = presences(last()).length;
      vi.advanceTimersByTime(24_999);
      expect(presences(last())).toHaveLength(before);
      vi.advanceTimersByTime(1);
      expect(presences(last())).toHaveLength(before + 1);
      expect(presences(last()).at(-1)).toEqual({ t: 'presence', visible: true, roomId: 'r1' });
      last().pong();
      beats(2);
      expect(presences(last())).toHaveLength(before + 3);
    });

    it('beats with roomId null on the chat list, so the device still counts as on screen', () => {
      setVisibility('visible');
      setup();
      last().open();
      // The open itself already said so, with no room active.
      expect(last().frames().slice(0, 2)).toEqual([
        { t: 'hello', cursors: { r1: 7 } },
        { t: 'presence', visible: true, roomId: null },
      ]);
      beats(1);
      expect(presences(last())).toEqual([
        { t: 'presence', visible: true, roomId: null },
        { t: 'presence', visible: true, roomId: null },
      ]);
    });

    it('sends nothing while hidden, and resumes when visible again', () => {
      const spy = setVisibility('hidden');
      setup();
      last().open();
      expect(presences(last())).toEqual([{ t: 'presence', visible: false, roomId: null }]); // the open only
      beats(4);
      expect(presences(last())).toHaveLength(1);
      spy.mockReturnValue('visible');
      beats(1);
      expect(presences(last())).toHaveLength(2);
    });

    it('stops with the socket: none after a close, and a reconnect does not double the beat', () => {
      setVisibility('visible');
      setup();
      const first = last();
      first.open();
      first.drop();
      vi.advanceTimersByTime(500);
      last().open();
      vi.advanceTimersByTime(25_000);
      expect(presences(first)).toHaveLength(1); // its open only, nothing after the drop
      expect(presences(last())).toHaveLength(2); // its open plus exactly one beat
    });
  });

  it('resync sends hello for the given rooms', () => {
    const { sock } = setup();
    last().open();
    sock.resync({ r2: 3 });
    expect((last().frames() as ClientMsg[]).at(-1)).toEqual({ t: 'hello', cursors: { r2: 3 } });
  });
});
