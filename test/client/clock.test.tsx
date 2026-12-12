import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNow } from '@/client/activity';
import { clockOffset, noteServerTime, resetClock, serverNow } from '@/client/clock';

beforeEach(() => resetClock());
afterEach(() => vi.useRealTimers());

describe('server clock', () => {
  it('is the device clock until a sample arrives', () => {
    expect(clockOffset()).toBe(0);
    vi.useFakeTimers();
    vi.setSystemTime(5_000);
    expect(serverNow()).toBe(5_000);
  });

  it('offset is server time minus the midpoint of the round trip', () => {
    noteServerTime(10_000, 1_000, 1_200); // midpoint 1_100
    expect(clockOffset()).toBe(8_900);
  });

  it('a later sample with a shorter round trip wins', () => {
    noteServerTime(10_000, 1_000, 1_200);
    noteServerTime(20_000, 5_000, 5_040); // midpoint 5_020, offset 14_980
    expect(clockOffset()).toBe(14_980);
    noteServerTime(99_000, 9_000, 9_500); // longer: ignored
    expect(clockOffset()).toBe(14_980);
  });

  it('a Date-header sample must beat the error of its whole second, not just the round trip', () => {
    noteServerTime(10_000, 1_000, 1_200); // socket: error 200
    noteServerTime(50_000, 2_000, 2_010, 1000); // header: round trip 10 but error 1010
    expect(clockOffset()).toBe(8_900);
  });

  it('a coarse sample is used when nothing better exists', () => {
    noteServerTime(10_500, 1_000, 1_100, 1000);
    expect(clockOffset()).toBe(9_450);
  });

  it('serverNow follows the device clock plus the offset', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    noteServerTime(1_060_000, 1_000_000, 1_000_000); // device is 60 s behind
    expect(serverNow()).toBe(1_060_000);
    vi.setSystemTime(1_005_000);
    expect(serverNow()).toBe(1_065_000);
  });

  it('countdown left = expiresAt - serverNow(), not Date.now()', async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    noteServerTime(1_060_000, 1_000_000, 1_000_000); // device 60 s behind the server
    const expiresAt = 1_090_000; // 30 s left on the server, 90 s by the device clock
    let left = 0;
    function Probe() {
      left = expiresAt - useNow(1000);
      return null;
    }
    const root = createRoot(document.createElement('div'));
    await act(async () => root.render(<Probe />));
    expect(left).toBe(30_000);
    await act(async () => void vi.advanceTimersByTime(1000));
    expect(left).toBe(29_000);
    await act(async () => root.unmount());
  });
});

describe('/api/me Date header', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is noted as a coarse sample at the middle of its second', async () => {
    const { api } = await import('@/client/api');
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2026-12-12T10:00:00Z') - 90_000); // device 90 s behind
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ user: { id: 'u' } }), { headers: { date: 'Sat, 12 Dec 2026 10:00:00 GMT' } })),
    );
    await api.me();
    // Instant round trip: server time is the header second plus 500 ms.
    expect(serverNow()).toBe(Date.parse('2026-12-12T10:00:00Z') + 500);
  });

  it('does not replace a better socket sample', async () => {
    const { api } = await import('@/client/api');
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    noteServerTime(11_000, 1_000, 1_000); // socket, zero error: offset 10_000
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { headers: { date: 'Sat, 12 Dec 2026 10:00:00 GMT' } })));
    await api.me();
    expect(clockOffset()).toBe(10_000);
  });
});
