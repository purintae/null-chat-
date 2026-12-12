import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attachment } from '@/shared/files';
import type { LocalMessage } from '@/client/store';

const back = vi.fn();
let roomState: { order: string[]; messages: Map<string, LocalMessage> };
vi.mock('@/client/nav/NavProvider', () => ({ useNav: () => ({ back }) }));
vi.mock('@/client/session', () => ({ useSession: () => ({ me: { id: 'me' } }) }));
vi.mock('@/client/rooms', () => ({
  useRooms: () => ({ states: { r: roomState }, rooms: [{ id: 'r', peer: { username: 'mint-abc123', profileName: 'Mint' } }] }),
}));

const { Viewer } = await import('@/client/components/Viewer');

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

const att = (id: string, kind: Attachment['kind'] = 'image'): Attachment => ({
  id, kind, mime: kind === 'video' ? 'video/mp4' : 'image/jpeg', size: 10, name: null, width: 100, height: 50, durationMs: null, placeholder: null, hasThumb: true,
});
const msg = (id: string, seq: number, senderId: string, attachments: Attachment[]): LocalMessage =>
  ({
    id, roomId: 'r', seq, senderId, type: 'attachment', text: '', entities: [], attachmentIds: [], attachments, replyToId: null, forwardedFrom: null,
    threadId: null, flags: 0, linkPreview: null, createdAt: Date.now(), editedAt: null, deletedAt: null, status: 'sent',
  }) as LocalMessage;
const setRoom = (ms: LocalMessage[]) => (roomState = { order: ms.map((m) => m.id), messages: new Map(ms.map((m) => [m.id, m])) });

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  back.mockClear();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['x']), { status: 200 })));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  setRoom([msg('m1', 1, 'u1', [att('a'), att('b')]), msg('m2', 2, 'me', [att('c', 'video')])]);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const open = (id: string) => act(async () => root.render(<Viewer key={id} roomId="r" attachmentId={id} />));
const key = (k: string) => act(async () => void dispatchEvent(new KeyboardEvent('keydown', { key: k })));
const counter = () => host.querySelector('[aria-live="polite"]')?.textContent;

describe('Viewer', () => {
  it('is a modal dialog with the counter, the sender and the time', async () => {
    await open('b');
    const dialog = host.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(counter()).toContain('2 / 3');
    expect(counter()).toContain('รูปที่ 2 จาก 3');
    expect(host.textContent).toContain('Mint');
    expect(host.textContent).toContain('วันนี้');
  });

  it('puts focus on the close button, which closes', async () => {
    await open('a');
    const close = host.querySelector<HTMLButtonElement>('button[aria-label="ปิด"]')!;
    expect(document.activeElement).toBe(close);
    await act(async () => close.click());
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('Escape closes; the arrows change item, and stop at the ends', async () => {
    await open('a');
    await key('ArrowLeft');
    expect(counter()).toContain('1 / 3');
    await key('ArrowRight');
    expect(counter()).toContain('2 / 3');
    await key('ArrowRight');
    expect(counter()).toContain('3 / 3');
    await key('ArrowRight');
    expect(counter()).toContain('3 / 3');
    await key('Escape');
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('shows my own message as "คุณ"', async () => {
    await open('c');
    expect(host.textContent).toContain('คุณ');
  });

  it('a picture is the full file over its thumb, contained; a video has controls, the thumb as poster', async () => {
    await open('a');
    const full = [...host.querySelectorAll('img')].find((i) => i.getAttribute('src') === '/api/files/a')!;
    expect(full.className).toContain('object-contain');
    expect(host.querySelector('img[src="/api/files/a/thumb"]')).not.toBeNull();
    await open('c');
    const video = host.querySelector('video')!;
    expect(video.hasAttribute('controls')).toBe(true);
    expect(video.hasAttribute('playsinline')).toBe(true);
    expect(video.getAttribute('poster')).toBe('/api/files/c/thumb');
    expect(video.getAttribute('src')).toBe('/api/files/c');
  });

  it('the picture stage hands touches to our own gestures (no page zoom)', async () => {
    await open('a');
    expect((host.querySelector('[role="dialog"] > div') as HTMLElement).className).toContain('touch-none');
  });

  it('closes itself when nothing is left to show', async () => {
    setRoom([]);
    await open('a');
    expect(back).toHaveBeenCalled();
  });

  it('gives focus back to the tile that opened it', async () => {
    const tile = document.createElement('button');
    tile.setAttribute('data-attachment-id', 'b');
    document.body.append(tile);
    await open('b');
    expect(document.activeElement).not.toBe(tile);
    await act(async () => root.unmount());
    expect(document.activeElement).toBe(tile);
    tile.remove();
    root = createRoot(host);
  });
});
