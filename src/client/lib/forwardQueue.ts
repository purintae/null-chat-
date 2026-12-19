import { FORWARD_CONCURRENCY, FORWARD_TIMEOUT_MS, type ForwardResult } from '@/shared/forward';

export type Delivery = 'queued' | 'sending' | 'sent' | 'failed' | 'unknown';
export type Phase = 'running' | 'waiting' | 'stopped' | 'offline' | 'retry' | 'complete' | 'missing' | 'expired';
export interface Progress {
  rows: Map<string, Delivery>;
  phase: Phase;
  until: number;
  total: number;
  done: number;
  retried: boolean;
  reduced: boolean;
}

/** A session is ephemeral. The server keys each retry by (token, destination room). */
export class ForwardQueue {
  private rows = new Map<string, Delivery>();
  private phase: Phase = 'stopped';
  private round = new Set<string>();
  private attempts = new Map<string, number>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private wake?: ReturnType<typeof setTimeout>;
  private until = 0;
  private disposed = false;
  private retried = false;
  private reduced = false;
  private online = true;

  constructor(
    rooms: string[],
    private send: (id: string) => Promise<ForwardResult>,
    private notify: (p: Progress) => void,
    private receipt?: (id: string) => Promise<{ sent: boolean }>,
  ) {
    for (const id of rooms) this.rows.set(id, 'queued');
  }

  private emit() {
    if (this.disposed) return;
    let done = 0;
    for (const id of this.round) {
      const state = this.rows.get(id);
      if (state && state !== 'queued' && state !== 'sending') done++;
    }
    this.notify({
      rows: new Map(this.rows),
      phase: this.phase,
      until: this.until,
      done,
      total: this.round.size,
      retried: this.retried,
      reduced: this.reduced,
    });
  }

  private pause(phase: Phase) {
    clearTimeout(this.wake);
    this.phase = phase;
    this.emit();
  }

  stop() {
    if (this.phase === 'running' || this.phase === 'waiting') this.pause('stopped');
  }

  connection(online: boolean) {
    this.online = online;
    if (!online && (!this.round.size || this.phase === 'waiting' || this.phase === 'running')) this.pause('offline');
  }

  remove(id: string) {
    if (!['stopped', 'offline'].includes(this.phase) || this.rows.get(id) === 'sent') return;
    this.rows.delete(id);
    this.round.delete(id);
    this.reduced = true;
    this.emit();
  }

  resume() {
    if (this.disposed || !this.online || Date.now() < this.until || !['stopped', 'offline', 'retry'].includes(this.phase)) return;
    this.round.clear();
    for (const [id, state] of this.rows) {
      if (state === 'sent') continue;
      if (state === 'unknown' || state === 'failed') this.retried = true;
      if (state !== 'sending') this.rows.set(id, 'queued');
      this.round.add(id);
    }
    this.phase = 'running';
    this.pump();
  }

  private pump() {
    if (this.disposed) return;
    if (this.rows.size && [...this.rows.values()].every((s) => s === 'sent')) return this.pause('complete');
    if (this.phase !== 'running') return this.emit();
    let active = [...this.rows.values()].filter((s) => s === 'sending').length;
    for (const [id, status] of this.rows) {
      if (active >= FORWARD_CONCURRENCY) break;
      if (status !== 'queued') continue;
      active++;
      this.rows.set(id, 'sending');
      this.dispatch(id);
    }
    if (!active) this.phase = 'retry';
    this.emit();
  }

  private async checkOutstanding() {
    if (!this.receipt) return;
    for (const [id, state] of this.rows) {
      if (this.disposed) return;
      if (state !== 'unknown' && state !== 'sending') continue;
      const reply = await this.receipt(id).catch(() => null);
      // Absence is not proof of failure. An in-flight request can still commit.
      if (!this.disposed && reply?.sent) {
        this.rows.set(id, 'sent');
        this.emit();
      }
    }
  }

  private dispatch(id: string) {
    const version = (this.attempts.get(id) ?? 0) + 1;
    this.attempts.set(id, version);
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (this.rows.get(id) !== 'sending' || this.attempts.get(id) !== version) return;
      this.rows.set(id, 'unknown');
      this.pump();
    }, FORWARD_TIMEOUT_MS);
    this.timers.add(timer);
    const settle = (result: ForwardResult) => {
      clearTimeout(timer);
      this.timers.delete(timer);
      if (this.disposed || this.phase === 'complete' || this.rows.get(id) === 'sent') return;
      // A late success wins even after stop, removal, timeout or another attempt.
      if (result.status === 'sent') this.rows.set(id, 'sent');
      else if (!this.rows.has(id) || this.attempts.get(id) !== version) return;
      else if (result.status === 'expired' || result.status === 'missing') {
        this.rows.set(id, 'failed');
        const check = result.status === 'missing' && this.phase !== 'missing';
        this.pause(result.status);
        if (check) void this.checkOutstanding();
        return;
      } else if (result.status === 'wait') {
        this.rows.set(id, 'queued');
        this.until = Math.max(this.until, Date.now() + result.retryAfterMs);
        if (this.phase === 'running' || this.phase === 'waiting') {
          this.pause('waiting');
          this.wake = setTimeout(
            () => {
              if (this.disposed || this.phase !== 'waiting' || !this.online) return;
              this.phase = 'running';
              this.pump();
            },
            Math.max(0, this.until - Date.now()),
          );
          return;
        }
      } else this.rows.set(id, result.status);
      this.pump();
    };
    this.send(id).then(settle, () => settle({ status: 'unknown' }));
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.wake);
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }
}
