import { describe, expect, it } from 'vitest';
import { connBanner } from '@/client/lib/connection';

const base = { online: true, status: 'open' as const, failed: false, notOpenForMs: 0 };

describe('connBanner', () => {
  it('offline wins over failed', () => expect(connBanner({ ...base, online: false, failed: true })).toBe('offline'));
  it('failed', () => expect(connBanner({ ...base, status: 'closed', failed: true })).toBe('failed'));
  it('connecting only after 1000 ms', () => {
    expect(connBanner({ ...base, status: 'connecting', notOpenForMs: 999 })).toBeNull();
    expect(connBanner({ ...base, status: 'connecting', notOpenForMs: 1000 })).toBe('connecting');
  });
  it('closed while online counts as reconnecting', () => {
    expect(connBanner({ ...base, status: 'closed', notOpenForMs: 999 })).toBeNull();
    expect(connBanner({ ...base, status: 'closed', notOpenForMs: 1000 })).toBe('connecting');
  });
  it('open shows nothing', () => expect(connBanner({ ...base, notOpenForMs: 5000 })).toBeNull());
});
