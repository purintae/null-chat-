import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/client/api';
import { fileUrl } from '@/client/lib/media';
import { networkBack } from '@/client/lib/networkEpoch';
import { Avatar } from '@/client/ui/Avatar';

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const show = (p: Parameters<typeof Avatar>[0]) => act(async () => root.render(<Avatar {...p} />));
const img = () => host.querySelector('img');
/** The initial's circle: the element holding the letter. */
const initial = () => Array.from(host.querySelectorAll('span')).find((s) => s.textContent === 'J' && s.children.length === 0) ?? null;
const visible = (el: Element | null) => !!el && !el.className.split(/\s+/).includes('invisible');

describe('Avatar', () => {
  it('without avatarId: the initial and no <img>', async () => {
    await show({ name: 'Jean', size: 48 });
    expect(img()).toBeNull();
    expect(visible(initial())).toBe(true);
    await show({ name: 'Jean', size: 48, avatarId: null });
    expect(img()).toBeNull();
  });

  it('with avatarId: a decorative <img alt=""> from fileUrl, round and covering, over the initial until it loads', async () => {
    await show({ name: 'Jean', size: 96, avatarId: 'p1' });
    const el = img()!;
    expect(el).not.toBeNull();
    expect(el.getAttribute('alt')).toBe('');
    expect(el.getAttribute('src')).toBe(fileUrl('p1'));
    expect(el.className).toContain('rounded-full');
    expect(el.className).toContain('object-cover');
    expect(visible(initial())).toBe(true); // still loading: the initial shows
    await act(async () => void el.dispatchEvent(new Event('load')));
    expect(visible(initial())).toBe(false);
    expect(img()).toBe(el);
  });

  it('an image that fails to load gives the initial back, for that id; a new id tries again', async () => {
    await show({ name: 'Jean', size: 56, avatarId: 'p1' });
    await act(async () => void img()!.dispatchEvent(new Event('error')));
    expect(img()).toBeNull();
    expect(visible(initial())).toBe(true);
    await show({ name: 'Jean', size: 56, avatarId: 'p2' });
    expect(img()?.getAttribute('src')).toBe(fileUrl('p2'));
  });

  it('a photo that failed (offline) tries again once the network is back; one that loaded is left as it is', async () => {
    await show({ name: 'Jean', size: 48, avatarId: 'p1' });
    await act(async () => void img()!.dispatchEvent(new Event('error')));
    expect(img()).toBeNull();
    // The same list comes again with the same id: still the initial.
    await show({ name: 'Jean', size: 48, avatarId: 'p1' });
    expect(img()).toBeNull();
    await act(async () => void window.dispatchEvent(new Event('online')));
    const again = img()!;
    expect(again.getAttribute('src')).toBe(fileUrl('p1'));
    await act(async () => void again.dispatchEvent(new Event('load')));
    expect(visible(initial())).toBe(false);
    // Back again (the socket opened): the loaded photo is not fetched anew.
    await act(async () => networkBack());
    expect(img()).toBe(again);
    expect(visible(initial())).toBe(false);
  });

  it('keeps the online dot and its label', async () => {
    await show({ name: 'Jean', size: 40, avatarId: 'p1', online: true });
    expect(host.textContent).toContain('ออนไลน์');
    expect(host.querySelector('.bg-online')).not.toBeNull();
  });
});

describe('api profile photo', () => {
  it('setAvatar PUTs the blob as the body of /api/me/avatar and returns the id', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ avatarId: 'p9' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' });
    expect(await api.setAvatar(blob)).toEqual({ avatarId: 'p9' });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/me/avatar');
    expect(init.method).toBe('PUT');
    expect(init.body).toBe(blob);
    expect(new Headers(init.headers).get('content-type')).toBe('image/jpeg');
  });

  it('deleteAvatar sends DELETE /api/me/avatar and resolves on 204', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.deleteAvatar()).resolves.toBeUndefined();
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/me/avatar');
    expect(fetchMock.mock.calls[0]![1].method).toBe('DELETE');
  });
});
