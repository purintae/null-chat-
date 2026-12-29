import { ApiError } from '../api';
import { ATTACHMENTS_PER_MESSAGE, FILE_MAX_BYTES } from '@/shared/limits';
import type { ClientMsg } from '@/shared/protocol';
import type { PreparedFile } from './resize';

type SendMsg = Extract<ClientMsg, { t: 'send' }>;

export type FailReason = 'too_big' | 'storage_full' | 'upload_failed' | 'send_failed';

/** What one message with files is doing. `pct` is bytes sent / bytes of its files (thumbs are not counted). */
export type OutboxStatus =
  | { kind: 'preparing' }
  | { kind: 'uploading'; pct: number }
  | { kind: 'sending' }
  | { kind: 'failed'; reason: FailReason; retryable: boolean };

export interface OutboxEntry {
  /** The message id: the same through every retry, and the id of the pending message in the store. */
  id: string;
  roomId: string;
  text: string;
  replyToId?: string;
  silent?: boolean;
  files: PreparedFile[];
  status: OutboxStatus;
}

/** A file that was not attached, for "<ชื่อไฟล์> (<ขนาด>) ไม่ได้แนบไป". */
export interface Refusal {
  name: string | null;
  size: number;
  reason: 'too_big' | 'empty';
}

export interface EnqueueResult {
  /** The messages that were queued, in send order (pending messages to show now). */
  messages: OutboxEntry[];
  refused: Refusal[];
}

export interface OutboxDeps {
  upload(roomId: string, p: PreparedFile, onProgress: (sent: number, total: number) => void, signal: AbortSignal): Promise<string>;
  sendChat(m: SendMsg): void;
  /** A fresh message id (for the 2nd, 3rd... message of one pick). */
  newId(): string;
}

/** Groups of at most `size`, in order. No items still gives one empty group (a text-only message). */
export function splitFiles<T>(items: T[], size: number): T[][] {
  if (items.length === 0) return [[]];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

interface Internal {
  entry: OutboxEntry;
  /** Attachment ids of the files already up, by position; kept across retries. */
  uploaded: (string | null)[];
  ctl: AbortController | null;
}

const isAbort = (e: unknown): boolean => e instanceof DOMException && e.name === 'AbortError';

/**
 * The send queue for messages with files. In memory only (a queue that survives a reload is v1.x).
 * One file uploads at a time, across messages, so order is kept; a failed message does not block the rest.
 */
export class Outbox {
  private items = new Map<string, Internal>();
  private queue: string[] = [];
  private running = false;
  private listeners = new Set<(entries: OutboxEntry[]) => void>();
  private preparing = new Set<string>();

  constructor(private readonly deps: OutboxDeps) {}

  subscribe(fn: (entries: OutboxEntry[]) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get(id: string): OutboxEntry | undefined {
    return this.items.get(id)?.entry;
  }

  entries(): OutboxEntry[] {
    return [...this.items.values()].map((i) => i.entry);
  }

  /** The picker is still shrinking files: show the message as `preparing` until `enqueue` takes over. */
  beginPreparing(roomId: string, id: string, text: string): void {
    this.preparing.add(id);
    this.items.set(id, { entry: { id, roomId, text, files: [], status: { kind: 'preparing' } }, uploaded: [], ctl: null });
    this.emit();
  }

  /**
   * Queues the files. Files over FILE_MAX_BYTES (or empty) are refused before any upload; the rest go.
   * More than 10 files make several messages, each with its own id (`messageId` is the first's), and the text
   * rides with the first. After `beginPreparing(id)` that was cancelled meanwhile, nothing is queued.
   */
  enqueue(roomId: string, messageId: string, files: PreparedFile[], text: string, opts: { replyToId?: string; silent?: boolean } = {}): EnqueueResult {
    if (this.preparing.delete(messageId)) {
      if (!this.items.has(messageId)) return { messages: [], refused: [] };
      this.items.delete(messageId);
    }
    const refused: Refusal[] = [];
    const ok: PreparedFile[] = [];
    for (const f of files) {
      if (f.blob.size > FILE_MAX_BYTES) refused.push({ name: f.name, size: f.blob.size, reason: 'too_big' });
      else if (f.blob.size === 0) refused.push({ name: f.name, size: 0, reason: 'empty' });
      else ok.push(f);
    }
    const t = text.trim();
    const messages: OutboxEntry[] = [];
    if (ok.length > 0 || t !== '') {
      splitFiles(ok, ATTACHMENTS_PER_MESSAGE).forEach((group, i) => {
        const id = i === 0 ? messageId : this.deps.newId();
        const entry: OutboxEntry = {
          id,
          roomId,
          text: i === 0 ? t : '',
          ...(i === 0 && opts.replyToId ? { replyToId: opts.replyToId } : {}),
          ...(opts.silent ? { silent: true } : {}),
          files: group,
          status: { kind: 'uploading', pct: 0 },
        };
        this.items.set(id, { entry, uploaded: group.map(() => null), ctl: null });
        this.queue.push(id);
        messages.push(entry);
      });
    }
    this.emit();
    void this.pump();
    return { messages, refused };
  }

  /** Try again with the same message id. Files already up are not sent again. Not for `storage_full`. */
  retry(id: string): void {
    const it = this.items.get(id);
    if (!it || it.entry.status.kind !== 'failed' || !it.entry.status.retryable) return;
    this.set(it, { kind: 'uploading', pct: this.pct(it, 0) });
    this.queue.push(id);
    void this.pump();
  }

  /** Stop and forget. Rows already uploaded are left for the server's 24 h orphan cleanup. */
  cancel(id: string): void {
    const it = this.items.get(id);
    if (!it) return;
    this.items.delete(id);
    this.queue = this.queue.filter((q) => q !== id);
    it.ctl?.abort();
    this.emit();
  }

  /** The server acked the message: it is theirs now. */
  ack(id: string): void {
    if (this.items.delete(id)) this.emit();
  }

  /** The socket gave up on the send (nack, or no ack in time). Retry sends again with the files already up. */
  sendFailed(id: string): void {
    const it = this.items.get(id);
    if (it?.entry.status.kind === 'sending') this.set(it, { kind: 'failed', reason: 'send_failed', retryable: true });
  }

  private emit(): void {
    const all = this.entries();
    for (const l of this.listeners) l(all);
  }

  private set(it: Internal, status: OutboxStatus): void {
    it.entry = { ...it.entry, status };
    this.emit();
  }

  private pct(it: Internal, current: number): number {
    const total = it.entry.files.reduce((n, f) => n + f.blob.size, 0);
    if (total === 0) return 0;
    const done = it.entry.files.reduce((n, f, i) => n + (it.uploaded[i] ? f.blob.size : 0), 0);
    return Math.min(100, Math.round(((done + current) / total) * 100));
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (let id = this.queue.shift(); id !== undefined; id = this.queue.shift()) {
        const it = this.items.get(id);
        if (it) await this.run(it);
      }
    } finally {
      this.running = false;
    }
  }

  private async run(it: Internal): Promise<void> {
    const { roomId, files } = it.entry;
    for (let i = 0; i < files.length; i++) {
      if (it.uploaded[i]) continue;
      const ctl = new AbortController();
      it.ctl = ctl;
      let lastPct = -1;
      try {
        const file = files[i]!;
        it.uploaded[i] = await this.deps.upload(
          roomId,
          file,
          (sent) => {
            const pct = this.pct(it, sent);
            if (pct === lastPct || this.items.get(it.entry.id) !== it) return;
            lastPct = pct;
            this.set(it, { kind: 'uploading', pct });
          },
          ctl.signal,
        );
      } catch (e) {
        it.ctl = null;
        if (this.items.get(it.entry.id) !== it || isAbort(e)) return; // cancelled
        this.set(it, failure(e));
        return;
      }
      it.ctl = null;
      if (this.items.get(it.entry.id) !== it) return;
      this.set(it, { kind: 'uploading', pct: this.pct(it, 0) });
    }
    const { id, text, replyToId, silent } = it.entry;
    this.set(it, { kind: 'sending' });
    const ids = it.uploaded.filter((x): x is string => x !== null);
    this.deps.sendChat({ t: 'send', roomId, id, text, ...(ids.length > 0 ? { attachmentIds: ids } : {}), ...(replyToId ? { replyToId } : {}), ...(silent ? { silent } : {}) });
  }
}

function failure(e: unknown): OutboxStatus {
  if (e instanceof ApiError) {
    if (e.status === 507) return { kind: 'failed', reason: 'storage_full', retryable: false };
    if (e.status === 413 && e.error === 'too_large') return { kind: 'failed', reason: 'too_big', retryable: false };
  }
  return { kind: 'failed', reason: 'upload_failed', retryable: true };
}
