import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/client/api';
import { Outbox, splitFiles, type OutboxEntry } from '@/client/files/outbox';
import type { PreparedFile } from '@/client/files/resize';
import { FILE_MAX_BYTES } from '@/shared/limits';

const pf = (name: string, size = 10, over: Partial<PreparedFile> = {}): PreparedFile => ({
  kind: 'file',
  blob: new Blob([new Uint8Array(Math.min(size, 64))]),
  thumb: null,
  placeholder: null,
  width: null,
  height: null,
  durationMs: null,
  name,
  mime: 'application/octet-stream',
  ...over,
});
/** A prepared file that claims a size without allocating it. */
const big = (name: string, size: number): PreparedFile => ({ ...pf(name), blob: { size, type: '' } as Blob });

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function setup(uploadImpl?: (p: PreparedFile, n: number) => Promise<string>) {
  let n = 0;
  let idn = 0;
  const upload = vi.fn(async (_room: string, p: PreparedFile, onProgress: (s: number, t: number) => void, _sig: AbortSignal) => {
    const i = n++;
    onProgress(p.blob.size, p.blob.size);
    return uploadImpl ? uploadImpl(p, i) : `att-${p.name}`;
  });
  const sent: unknown[] = [];
  const changes: OutboxEntry[][] = [];
  const box = new Outbox({
    upload,
    sendChat: (m) => sent.push(m),
    newId: () => `msg-${++idn}`,
  });
  box.subscribe((e) => changes.push(e));
  return { box, upload, sent, changes };
}

describe('splitFiles', () => {
  it('splits into groups of at most 10, in order', () => {
    const files = Array.from({ length: 23 }, (_, i) => i);
    const groups = splitFiles(files, 10);
    expect(groups.map((g) => g.length)).toEqual([10, 10, 3]);
    expect(groups.flat()).toEqual(files);
  });
  it('gives one empty group for no files', () => {
    expect(splitFiles([], 10)).toEqual([[]]);
  });
});

describe('outbox', () => {
  it('a file over FILE_MAX_BYTES is refused before upload with reason too_big; the rest go', async () => {
    const { box, upload, sent } = setup();
    const r = box.enqueue('r1', 'm1', [big('huge.mov', FILE_MAX_BYTES + 1), pf('ok.txt')], 'hi');
    expect(r.refused).toEqual([{ name: 'huge.mov', size: FILE_MAX_BYTES + 1, reason: 'too_big' }]);
    expect(r.messages).toHaveLength(1);
    await flush();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([{ t: 'send', roomId: 'r1', id: 'm1', text: 'hi', attachmentIds: ['att-ok.txt'] }]);
  });

  it('refuses an empty file the server would reject', () => {
    const { box } = setup();
    const r = box.enqueue('r1', 'm1', [pf('e', 0)], '');
    expect(r.refused[0]).toMatchObject({ name: 'e', reason: 'empty' });
    expect(r.messages).toHaveLength(0);
  });

  it('more than 10 files are split into messages of 10, text on the first, each its own id', async () => {
    const { box, sent } = setup();
    const files = Array.from({ length: 12 }, (_, i) => pf(`f${i}`));
    const r = box.enqueue('r1', 'm1', files, 'caption', { replyToId: 'q' });
    expect(r.messages.map((m) => [m.id, m.files.length, m.text])).toEqual([
      ['m1', 10, 'caption'],
      ['msg-1', 2, ''],
    ]);
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect((sent[0] as { attachmentIds: string[] }).attachmentIds).toHaveLength(10);
    expect(sent[1]).toMatchObject({ id: 'msg-1', text: '', attachmentIds: ['att-f10', 'att-f11'] });
    expect(sent[0]).toMatchObject({ replyToId: 'q' });
  });

  it('a silent pick is silent in every message and in a retry; an ordinary one says nothing', async () => {
    const { box, sent } = setup();
    box.enqueue('r1', 'm1', Array.from({ length: 11 }, (_, i) => pf(`f${i}`)), '', { silent: true });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent).toMatchObject([{ id: 'm1', silent: true }, { id: 'msg-1', silent: true }]);
    box.sendFailed('m1');
    box.retry('m1');
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2]).toEqual(sent[0]);
    box.enqueue('r1', 'm2', [pf('a')], '');
    await vi.waitFor(() => expect(sent).toHaveLength(4));
    expect(sent[3]).not.toHaveProperty('silent');
  });

  it('reports uploading pct (blob bytes only) then sending, and drops the entry on ack', async () => {
    const { box, changes } = setup();
    box.enqueue('r1', 'm1', [pf('a', 30), pf('b', 10)], '');
    await vi.waitFor(() => expect(box.get('m1')?.status.kind).toBe('sending'));
    const pcts = changes.flat().filter((e) => e.status.kind === 'uploading').map((e) => (e.status as { pct: number }).pct);
    expect(pcts).toContain(75);
    expect(Math.max(...pcts)).toBeLessThanOrEqual(100);
    box.ack('m1');
    expect(box.get('m1')).toBeUndefined();
  });

  it('upload failure -> failed; retry reuses the same messageId and skips files already uploaded', async () => {
    let failB = true;
    const { box, upload, sent } = setup(async (p) => {
      if (p.name === 'b' && failB) throw new ApiError(0, 'network');
      return `att-${p.name}`;
    });
    box.enqueue('r1', 'm1', [pf('a'), pf('b')], 'x');
    await vi.waitFor(() => expect(box.get('m1')?.status.kind).toBe('failed'));
    expect(box.get('m1')?.status).toEqual({ kind: 'failed', reason: 'upload_failed', retryable: true });
    expect(sent).toHaveLength(0);
    failB = false;
    upload.mockClear();
    box.retry('m1');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(upload.mock.calls.map((c) => c[1].name)).toEqual(['b']);
    expect(sent[0]).toMatchObject({ id: 'm1', attachmentIds: ['att-a', 'att-b'] });
  });

  it('507 storage_full -> failed storage_full, not retryable, and retry does nothing', async () => {
    const { box, upload } = setup(async () => {
      throw new ApiError(507, 'storage_full');
    });
    box.enqueue('r1', 'm1', [pf('a')], '');
    await vi.waitFor(() => expect(box.get('m1')?.status.kind).toBe('failed'));
    expect(box.get('m1')?.status).toEqual({ kind: 'failed', reason: 'storage_full', retryable: false });
    upload.mockClear();
    box.retry('m1');
    await flush();
    expect(upload).not.toHaveBeenCalled();
  });

  it('a failed socket send is retryable without uploading again', async () => {
    const { box, upload, sent } = setup();
    box.enqueue('r1', 'm1', [pf('a')], 't');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    box.sendFailed('m1');
    expect(box.get('m1')?.status).toEqual({ kind: 'failed', reason: 'send_failed', retryable: true });
    upload.mockClear();
    box.retry('m1');
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(upload).not.toHaveBeenCalled();
    expect(sent[1]).toEqual(sent[0]);
  });

  it('cancel aborts the in-flight upload and drops the message', async () => {
    let signal: AbortSignal | undefined;
    const upload = vi.fn((_r: string, _p: PreparedFile, _o: unknown, s: AbortSignal) => {
      signal = s;
      return new Promise<string>((_res, rej) => s.addEventListener('abort', () => rej(new DOMException('x', 'AbortError'))));
    });
    const sent: unknown[] = [];
    const box = new Outbox({ upload, sendChat: (m) => sent.push(m), newId: () => 'z' });
    box.enqueue('r1', 'm1', [pf('a')], '');
    await flush();
    box.cancel('m1');
    expect(signal?.aborted).toBe(true);
    await flush();
    expect(box.get('m1')).toBeUndefined();
    expect(sent).toHaveLength(0);
  });

  it('cancel of a queued message means it is never uploaded', async () => {
    const { box, upload } = setup();
    box.enqueue('r1', 'm1', [pf('a')], '');
    box.enqueue('r1', 'm2', [pf('b')], '');
    box.cancel('m2');
    await flush();
    await flush();
    expect(upload.mock.calls.map((c) => c[1].name)).toEqual(['a']);
  });
});
