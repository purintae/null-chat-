import { describe, expect, it } from 'vitest';
import { serveBuildAsset } from '../../src/worker/assets';

const ORIGIN = 'https://chat.test';

/** An ASSETS binding that answers every request with `res` (a fresh copy each time). */
function assetsAnswering(make: () => Response) {
  const seen: Request[] = [];
  const fetcher = {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(new Request(input, init));
      return make();
    },
    connect: () => {
      throw new Error('not used');
    },
  } as unknown as Fetcher;
  return { fetcher, seen };
}

const SPA_FALLBACK = () =>
  new Response('<!doctype html><html></html>', { status: 200, headers: { 'Content-Type': 'text/html', ETag: '"index"' } });

describe('build assets (/assets/*)', () => {
  it('a missing chunk is a real 404, not the SPA page with 200', async () => {
    const { fetcher } = assetsAnswering(SPA_FALLBACK);
    const res = await serveBuildAsset(new Request(`${ORIGIN}/assets/index-OLD.js`, { headers: { 'Sec-Fetch-Dest': 'script' } }), fetcher);
    expect(res.status).toBe(404);
    expect(res.headers.get('Content-Type') ?? '').not.toContain('text/html');
    // Never cached: the file may yet appear (a deploy in flight).
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('a revalidation that would answer 304 for the SPA page is a 404 too', async () => {
    const { fetcher } = assetsAnswering(() => new Response(null, { status: 304, headers: { 'Content-Type': 'text/html', ETag: '"index"' } }));
    const res = await serveBuildAsset(new Request(`${ORIGIN}/assets/index-OLD.js`, { headers: { 'If-None-Match': '"index"' } }), fetcher);
    expect(res.status).toBe(404);
  });

  it('a chunk that exists passes through untouched (304s included)', async () => {
    const js = assetsAnswering(() => new Response('export{}', { status: 200, headers: { 'Content-Type': 'text/javascript', ETag: '"a"' } }));
    const req = new Request(`${ORIGIN}/assets/index-NEW.js`);
    const res = await serveBuildAsset(req, js.fetcher);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('export{}');
    expect(js.seen[0]!.url).toBe(req.url);

    const notModified = assetsAnswering(() => new Response(null, { status: 304, headers: { 'Content-Type': 'text/css', ETag: '"b"' } }));
    expect((await serveBuildAsset(new Request(`${ORIGIN}/assets/index.css`), notModified.fetcher)).status).toBe(304);
  });
});
