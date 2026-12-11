import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '@/worker/auth/password';

describe('password hashing', () => {
  it('hash then verify round-trips', async () => {
    const h = await hashPassword('correct horse', 1000);
    expect(h).toMatch(/^pbkdf2\$1000\$[\w-]+\$[\w-]+$/);
    expect(await verifyPassword('correct horse', h)).toBe(true);
    expect(await verifyPassword('wrong horse', h)).toBe(false);
  });

  it('same password hashes differently (salted)', async () => {
    expect(await hashPassword('abcdefgh', 1000)).not.toBe(await hashPassword('abcdefgh', 1000));
  });

  it('rejects malformed stored values', async () => {
    expect(await verifyPassword('x', 'garbage')).toBe(false);
    expect(await verifyPassword('x', 'pbkdf2$abc$aaaa$bbbb')).toBe(false);
  });
});
