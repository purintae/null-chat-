import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { AttachmentBody, UploadLine } from '@/client/components/AttachmentBubble';
import type { OutboxStatus } from '@/client/files/outbox';
import type { ViewAttachment } from '@/client/lib/media';

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

const view = (over: Partial<ViewAttachment> = {}): ViewAttachment => ({
  key: 'k', kind: 'image', mime: 'image/jpeg', size: 1_000_000, name: null, width: 1536, height: 2048, durationMs: null, placeholder: null,
  thumbUrl: '/api/files/a/thumb', fullUrl: '/api/files/a', id: 'a', ...over,
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 206, body: null })));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function show(files: ViewAttachment[], upload?: OutboxStatus, extra: { onOpenMedia?: (m: string, a: string) => void; onCancel?: () => void; words?: string[] } = {}) {
  await act(async () =>
    root.render(
      <AttachmentBody roomId="r1" messageId="m1" mine files={files} tabStop overlayTime={null} upload={upload} words={extra.words} onOpenMedia={extra.onOpenMedia ?? (() => undefined)} onCancel={extra.onCancel ?? (() => undefined)} />,
    ),
  );
}

it('holds a portrait picture box (262 x 349) before anything loads, and opens it on a tap', async () => {
  const open = vi.fn();
  await show([view()], undefined, { onOpenMedia: open });
  const box = host.firstElementChild as HTMLElement;
  expect(box.style.width).toBe('262px');
  expect(box.style.aspectRatio).toBe('262 / 349');
  const img = host.querySelector('img') as HTMLImageElement;
  expect(img.className).toContain('opacity-0');
  expect(img.className).toContain('motion-reduce:transition-none');
  await act(async () => (host.querySelector('button') as HTMLButtonElement).click());
  expect(open).toHaveBeenCalledWith('m1', 'a');
});

it('an album shows four cells and "+3" for seven', async () => {
  await show(Array.from({ length: 7 }, (_, i) => view({ key: `k${i}`, id: `a${i}` })));
  expect(host.querySelectorAll('button')).toHaveLength(4);
  expect(host.textContent).toContain('+3');
});

it('a video shows its length', async () => {
  await show([view({ kind: 'video', durationMs: 65_000 })]);
  expect(host.textContent).toContain('1:05');
});

it('a file is a download link with its size, type and "sent as file"', async () => {
  await show([view({ kind: 'file', mime: 'image/heic', name: 'IMG_2041.HEIC', size: 3_100_000, thumbUrl: null })]);
  const a = host.querySelector('a') as HTMLAnchorElement;
  expect(a.getAttribute('href')).toBe('/api/files/a');
  expect(a.hasAttribute('download')).toBe(true);
  expect(host.textContent).toContain('IMG_2041.HEIC');
  expect(host.textContent).toContain('3.1 MB · HEIC · ส่งเป็นไฟล์');
});

it("a found word is marked in a file's name, all of which then shows; nowhere else, and not once the file is gone", async () => {
  const pdf = view({ kind: 'file', mime: 'application/pdf', name: 'รายงานประชุม.PDF', thumbUrl: null });
  const marks = () => [...host.querySelectorAll('mark')].map((el) => el.textContent);
  const name = () => [...host.querySelectorAll('span')].find((el) => el.textContent === 'รายงานประชุม.PDF')!;
  await show([pdf]);
  expect(marks()).toEqual([]);
  expect(name().className).toContain('line-clamp-2');
  await show([pdf], undefined, { words: ['ประชุม', 'pdf'] });
  // The type beside the size says PDF too: that is no name.
  expect(marks()).toEqual(['ประชุม', 'PDF']);
  expect(name().className).not.toContain('line-clamp');
  expect(host.querySelector('a')!.getAttribute('aria-label')).toBe('ดาวน์โหลด รายงานประชุม.PDF');
  // Words that were found in the message's text leave the name as it is.
  await show([pdf], undefined, { words: ['สวัสดี'] });
  expect([marks().length, name().className.includes('line-clamp-2')]).toEqual([0, true]);

  await show([view({ kind: 'file', mime: 'application/pdf', name: null, thumbUrl: null })], undefined, { words: ['ไฟล์'] });
  expect([host.textContent!.includes('ไฟล์'), marks()]).toEqual([true, []]);
  await show([{ ...pdf, gone: true }], undefined, { words: ['ประชุม', 'ไฟล์'] });
  expect([host.textContent, marks()]).toEqual(['ไฟล์นี้ถูกลบแล้ว', []]);
});

it('a picture sent as a file opens in the viewer on a tap: no link, no fetch, the row keeps its look (R61)', async () => {
  const open = vi.fn();
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  await show([view({ kind: 'file', mime: 'image/png', name: 'IMG_0916.PNG', size: 3_100_000, thumbUrl: null, width: null, height: null, id: 'p1', fullUrl: '/api/files/p1' })], undefined, { onOpenMedia: open });
  expect(host.querySelector('a')).toBeNull();
  const row = host.querySelector('button') as HTMLButtonElement;
  expect(row.getAttribute('aria-label')).toBe('เปิดรูป IMG_0916.PNG');
  expect(row.getAttribute('data-attachment-id')).toBe('p1');
  expect(host.textContent).toContain('3.1 MB · PNG · ส่งเป็นไฟล์');
  fetchMock.mockClear();
  await act(async () => row.click());
  expect(open).toHaveBeenCalledWith('m1', 'p1');
  expect(fetchMock).not.toHaveBeenCalled();
});

it('a PDF row is still a download link, not a viewer opener', async () => {
  await show([view({ kind: 'file', mime: 'application/pdf', name: 'CV.pdf', thumbUrl: null })]);
  expect(host.querySelector('a')?.getAttribute('aria-label')).toBe('ดาวน์โหลด CV.pdf');
  expect(host.querySelector('button')).toBeNull();
});

it('a file opens beside the app (new tab, no download) in the iOS home-screen app', async () => {
  const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  try {
    await show([view({ kind: 'file', mime: 'application/pdf', name: 'CV.pdf', thumbUrl: null })]);
    const a = host.querySelector('a') as HTMLAnchorElement;
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener');
    expect(a.hasAttribute('download')).toBe(false);
  } finally {
    ua.mockRestore();
  }
});

it('elsewhere a file keeps download and has no target', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  await show([view({ kind: 'file', mime: 'application/pdf', name: 'CV.pdf', thumbUrl: null })]);
  const a = host.querySelector('a') as HTMLAnchorElement;
  expect(a.hasAttribute('download')).toBe(true);
  expect(a.hasAttribute('target')).toBe(false);
});

it('a file the server no longer has says so and is not a link', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 404, body: null })));
  await show([view({ kind: 'file', mime: 'application/pdf', name: 'gone-file.pdf', thumbUrl: null, id: 'gone', fullUrl: '/api/files/gone' })]);
  await act(async () => undefined);
  expect(host.textContent).toContain('ไฟล์นี้ถูกลบแล้ว');
  expect(host.querySelector('a')).toBeNull();
});

it('uploading: a ring with ✕ that cancels, only before the frame is sending', async () => {
  const cancel = vi.fn();
  await show([view({ id: null, fullUrl: null, thumbUrl: 'blob:x' })], { kind: 'uploading', pct: 64 }, { onCancel: cancel });
  const ring = host.querySelector('[role="progressbar"]') as HTMLElement;
  expect(ring.getAttribute('aria-valuenow')).toBe('64');
  await act(async () => (host.querySelector('button[aria-label="ยกเลิกการส่งไฟล์"]') as HTMLButtonElement).click());
  expect(cancel).toHaveBeenCalledTimes(1);
  await show([view({ id: null, fullUrl: null, thumbUrl: 'blob:x' })], { kind: 'sending' });
  expect(host.querySelector('button[aria-label="ยกเลิกการส่งไฟล์"]')).toBeNull();
});

it('a file going up shows a bar and "7.6 / 18.2 MB"', async () => {
  await show([view({ kind: 'file', id: null, fullUrl: null, thumbUrl: null, name: 'เมนู.pdf', mime: 'application/pdf', size: 18_200_000 })], { kind: 'uploading', pct: 42 });
  expect(host.textContent).toContain('7.6 / 18.2 MB');
});

it('the line under the bubble: progress, retry, and the full-storage refusal with no retry', async () => {
  const retry = vi.fn();
  const remove = vi.fn();
  await act(async () => root.render(<UploadLine upload={{ kind: 'uploading', pct: 64 }} onRetry={retry} onRemove={remove} />));
  expect(host.textContent).toBe('กำลังอัป 64%');
  await act(async () => root.render(<UploadLine upload={{ kind: 'failed', reason: 'upload_failed', retryable: true }} onRetry={retry} onRemove={remove} />));
  expect(host.textContent).toContain('อัปโหลดไม่สำเร็จ · แตะเพื่อลองใหม่');
  await act(async () => (host.querySelector('button') as HTMLButtonElement).click());
  expect(retry).toHaveBeenCalledTimes(1);
  await act(async () => root.render(<UploadLine upload={{ kind: 'failed', reason: 'storage_full', retryable: false }} onRetry={retry} onRemove={remove} />));
  expect(host.textContent).toContain('ส่งไม่ได้ · พื้นที่เก็บไฟล์ของแอปเต็ม');
  // No retry, but it can be removed.
  expect(host.textContent).not.toContain('แตะเพื่อลองใหม่');
  const buttons = host.querySelectorAll('button');
  expect(buttons).toHaveLength(1);
  expect(buttons[0]!.textContent).toBe('ลบ');
  await act(async () => buttons[0]!.click());
  expect(remove).toHaveBeenCalledTimes(1);
});

it('a retryable failure offers both retry and remove', async () => {
  const remove = vi.fn();
  await act(async () => root.render(<UploadLine upload={{ kind: 'failed', reason: 'send_failed', retryable: true }} onRetry={() => undefined} onRemove={remove} />));
  const buttons = host.querySelectorAll('button');
  expect(buttons).toHaveLength(2);
  await act(async () => buttons[1]!.click());
  expect(remove).toHaveBeenCalledTimes(1);
});

it('the ✕ is not inside the progressbar (VoiceOver drops a progressbar\'s children)', async () => {
  await show([view({ id: null, fullUrl: null, thumbUrl: 'blob:x' })], { kind: 'uploading', pct: 10 });
  const bar = host.querySelector('[role="progressbar"]') as Element;
  const cancel = host.querySelector('button[aria-label="ยกเลิกการส่งไฟล์"]') as Element;
  expect(bar.contains(cancel)).toBe(false);
  expect(cancel).not.toBeNull();
});

// ---- the bubble itself ----
import { MessageItem } from '@/client/components/MessageItem';
import type { LocalMessage } from '@/client/store';

const noActions = { reply: false, copy: false, edit: false, unsend: false };
async function bubble(over: Partial<LocalMessage>, upload?: OutboxStatus) {
  const message = {
    id: 'm1', roomId: 'r', seq: 1, senderId: 'me', type: 'attachment', text: '', entities: [], attachmentIds: [], attachments: [], replyToId: null, forwardedFrom: null,
    threadId: null, flags: 0, linkPreview: null, createdAt: 1, editedAt: null, deletedAt: null, status: 'sent',
    localAttachments: [{ localId: 'l', kind: 'image', mime: 'image/jpeg', size: 1, name: null, width: 1536, height: 2048, durationMs: null, placeholder: null, previewUrl: 'blob:x' }],
    ...over,
  } as LocalMessage;
  await act(async () =>
    root.render(
      <MessageItem message={message} mine groupStart showStatus={false} status={null} reply={null} highlighted={false} actions={noActions} lifted={false} editing={false} tabStop
        upload={upload} onRetry={() => undefined} onCancel={() => undefined} onOpenMedia={() => undefined} onJumpToReply={() => undefined} onOpenMenu={() => undefined}
        onSwipeReply={() => undefined} onFocused={() => undefined} />,
    ),
  );
  return host.querySelector('[data-msg-id]') as HTMLElement;
}

it('a captioned picture keeps the bubble at the picture width, so a long caption wraps inside it', async () => {
  const el = await bubble({ text: 'ร้านเดิมเลย '.repeat(40) });
  expect(el.className).toContain('w-[262px]');
  expect(el.className).toContain('max-w-full');
});

it('the time sits on a picture only when nothing is going up', async () => {
  await bubble({});
  expect(host.querySelector('[data-msg-id] time')).not.toBeNull();
  await bubble({ status: 'sending' }, { kind: 'uploading', pct: 5 });
  expect(host.querySelector('[data-msg-id] time')).toBeNull();
  await bubble({ status: 'sending' }, { kind: 'preparing' });
  expect(host.querySelector('[data-msg-id] time')).toBeNull();
});

it('the upload ring is 48 px across with a 3 px stroke (Figma P6: r 22.5 in the 56 box)', async () => {
  await show([view({ id: null, fullUrl: null, thumbUrl: 'blob:x' })], { kind: 'uploading', pct: 64 });
  const circles = host.querySelectorAll('[role="progressbar"] circle');
  expect(circles).toHaveLength(2);
  for (const c of circles) {
    expect(c.getAttribute('r')).toBe('22.5');
    expect(c.getAttribute('stroke-width')).toBe('3');
  }
});

it('a tile carries its attachment id, so the viewer can give focus back to it', async () => {
  await show([view({ id: 'att9' })]);
  expect(host.querySelector('button')?.getAttribute('data-attachment-id')).toBe('att9');
});

// ---- iOS home-screen app: a file opens through the share sheet ----
vi.mock('@/client/ui/toast', async (orig) => ({ ...(await orig<object>()), toast: vi.fn() }));
import { toast as toastMock } from '@/client/ui/toast';

async function iosFile(share: ReturnType<typeof vi.fn>, canShare = true) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  Object.assign(navigator, { share, canShare: () => canShare });
  const fetchMock = vi.fn(async () => new Response('pdf', { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(window, 'open').mockReturnValue(null);
  vi.mocked(toastMock).mockClear();
  await show([view({ kind: 'file', mime: 'application/pdf', name: 'CV.pdf', thumbUrl: null })]);
  fetchMock.mockClear();
  return { fetchMock, a: host.querySelector('a') as HTMLAnchorElement };
}
const tap = (a: HTMLElement) => act(async () => { a.click(); await new Promise((r) => setTimeout(r, 0)); });
const err = (name: string) => Object.assign(new Error(name), { name });
afterEach(() => {
  vi.restoreAllMocks();
  delete (navigator as { share?: unknown }).share;
  delete (navigator as { canShare?: unknown }).canShare;
});

it('iOS app: a tap fetches once and shares a File named like the attachment', async () => {
  const share = vi.fn(async () => undefined);
  const { fetchMock, a } = await iosFile(share);
  await tap(a);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const files = (share.mock.calls[0] as unknown as [{ files: File[] }])[0].files;
  expect(files[0]).toBeInstanceOf(File);
  expect(files[0]!.name).toBe('CV.pdf');
  expect(files[0]!.type).toBe('application/pdf');
});

it('iOS app: a refused share toasts, and the next tap shares the kept file without fetching', async () => {
  const share = vi.fn().mockRejectedValueOnce(err('NotAllowedError')).mockResolvedValue(undefined);
  const { fetchMock, a } = await iosFile(share);
  await tap(a);
  expect(toastMock).toHaveBeenCalledWith('ไฟล์พร้อมแล้ว แตะอีกครั้งเพื่อเปิด', expect.anything());
  await tap(a);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(share).toHaveBeenCalledTimes(2);
});

it('iOS app: closing the sheet does nothing more', async () => {
  const share = vi.fn(async () => { throw err('AbortError'); });
  const { a } = await iosFile(share);
  await tap(a);
  expect(toastMock).not.toHaveBeenCalled();
  expect(window.open).not.toHaveBeenCalled();
});

it('iOS app: when files cannot be shared it says so and opens nothing', async () => {
  const share = vi.fn();
  const { a } = await iosFile(share, false);
  await tap(a);
  expect(share).not.toHaveBeenCalled();
  expect(toastMock).toHaveBeenCalledWith('เครื่องนี้เปิดไฟล์นี้ไม่ได้', expect.anything());
  expect(window.open).not.toHaveBeenCalled();
});

it('iOS app: a failed fetch shows an error toast and opens nothing', async () => {
  const share = vi.fn();
  const { fetchMock, a } = await iosFile(share);
  fetchMock.mockImplementation(async () => new Response('', { status: 500 }));
  await tap(a);
  expect(toastMock).toHaveBeenCalledWith('เปิดไฟล์ไม่ได้ ลองอีกครั้ง', expect.anything());
  expect(window.open).not.toHaveBeenCalled();
  expect(share).not.toHaveBeenCalled();
});

it('iOS app: leaving during a pending fetch aborts it and neither shares nor toasts', async () => {
  const share = vi.fn(async () => undefined);
  const { fetchMock, a } = await iosFile(share);
  let release!: (r: Response) => void;
  let signal: AbortSignal | undefined;
  fetchMock.mockImplementation(((_u: string, init?: RequestInit) => { signal = init?.signal ?? undefined; return new Promise<Response>((r) => (release = r)); }) as never);
  await act(async () => a.click());
  await act(async () => root.render(<div />));
  expect(signal?.aborted).toBe(true);
  await act(async () => { release(new Response('x')); await new Promise((r) => setTimeout(r, 0)); });
  expect(share).not.toHaveBeenCalled();
  expect(toastMock).not.toHaveBeenCalled();
});

it('iOS app: a tap still fetches and shares under StrictMode', async () => {
  const share = vi.fn(async () => undefined);
  const { fetchMock, a: first } = await iosFile(share);
  await act(async () =>
    root.render(
      <StrictMode>
        <AttachmentBody roomId="r1" messageId="m1" mine files={[view({ kind: 'file', mime: 'application/pdf', name: 'CV.pdf', thumbUrl: null })]} tabStop overlayTime={null} upload={undefined} onOpenMedia={() => undefined} onCancel={() => undefined} />
      </StrictMode>,
    ),
  );
  expect(first).toBeTruthy();
  await tap(host.querySelector('a') as HTMLAnchorElement);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(share).toHaveBeenCalledTimes(1);
});

it('iOS app: the kept file is shared inside the second tap itself', async () => {
  const share = vi.fn().mockRejectedValueOnce(err('NotAllowedError')).mockResolvedValue(undefined);
  const { a } = await iosFile(share);
  await tap(a);
  act(() => a.click());
  expect(share).toHaveBeenCalledTimes(2);
});

it('iOS app: the row is busy while fetching and a second tap does nothing', async () => {
  const share = vi.fn(async () => undefined);
  const { fetchMock, a } = await iosFile(share);
  let release!: (r: Response) => void;
  fetchMock.mockImplementation(() => new Promise<Response>((r) => (release = r)));
  await act(async () => a.click());
  expect(a.getAttribute('aria-busy')).toBe('true');
  await act(async () => a.click());
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await act(async () => { release(new Response('x')); await new Promise((r) => setTimeout(r, 0)); });
  expect(a.hasAttribute('aria-busy')).toBe(false);
});

it('elsewhere a tap on a file row fetches nothing', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const f = vi.fn();
  vi.stubGlobal('fetch', f);
  await show([view({ kind: 'file', mime: 'application/pdf', name: 'CV.pdf', thumbUrl: null })]);
  f.mockClear();
  const a = host.querySelector('a') as HTMLAnchorElement;
  let prevented: boolean | null = null;
  const seen = (e: Event) => {
    prevented = e.defaultPrevented;
    e.preventDefault(); // only after reading: keep jsdom from navigating
  };
  document.addEventListener('click', seen, { once: true });
  await act(async () => a.click());
  expect(prevented).toBe(false);
  expect(f).not.toHaveBeenCalled();
});
