import { DurableObject } from 'cloudflare:workers';
import { PBKDF2_ITERATIONS } from '../../shared/limits';
import { hashPassword, verifyPassword } from '../auth/password';
import type { Env } from '../env';

export class UserHub extends DurableObject<Env> {
  private dummyHash: Promise<string> | undefined;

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
}
