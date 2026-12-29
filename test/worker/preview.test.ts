import { env, runInDurableObject } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PREVIEW_IMAGE_MAX_BYTES, PREVIEW_MAX_HTML_BYTES } from '../../src/shared/limits';
import { findLinks } from '../../src/shared/links';
import type { RoomEvent } from '../../src/shared/protocol';
import type { ChatRoom } from '../../src/worker/do/chatroom';
import { storePreviewImage, storageUsed } from '../../src/worker/files/service';
import { fetchLinkPreview, fetchPreviewImage, firstUrl, isBlockedHost } from '../../src/worker/preview/fetch';
import { attRow, befriend, clearR2, fillStorage, getRaw, JPEG, nextEvents, PNG, type U } from './files-helpers';
import { openSocket, signup } from './helpers';

beforeEach(clearR2);

// ---- a stand-in for the network: tests never touch the real one ------------------------------------

type Route = () => Response | Promise<Response>;
interface FakeNet {
  fetch: typeof fetch;
  calls: string[];
  inits: (RequestInit | undefined)[];
}

/** Each URL answers from its route, built when called (so in the caller's context); anything else is a 404 page. */
function fakeNet(routes: Record<string, Route>): FakeNet {
  const calls: string[] = [];
  const inits: (RequestInit | undefined)[] = [];
  const f = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    inits.push(init);
    const route = routes[url];
    return route ? route() : new Response('<title>Not found</title>', { status: 404, headers: { 'Content-Type': 'text/html' } });
  };
  return { fetch: f as typeof fetch, calls, inits };
}

const html =
  (head: string, status = 200): Route =>
  () =>
    new Response(`<!doctype html><html><head>${head}</head><body><p>hi</p></body></html>`, {
      status,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
const redirect =
  (location: string, status = 302): Route =>
  () =>
    new Response(null, { status, headers: { Location: location } });
const image =
  (bytes: Uint8Array, type = 'image/png'): Route =>
  () =>
    new Response(bytes as BodyInit, { headers: { 'Content-Type': type } });

// ---- host and URL rules ------------------------------------------------------------------------------

describe('isBlockedHost', () => {
  it.each(['localhost', '127.0.0.1', '10.0.0.5', '172.16.1.1', '192.168.1.1', '169.254.169.254', '100.64.0.1',
    '0.0.0.0', '[::1]', '[fc00::1]', '[fe80::1]', '[::ffff:127.0.0.1]', '2130706433', '0x7f000001', '017700000001',
    'printer.local', 'db.internal'])('blocks %s', (h) => expect(isBlockedHost(h)).toBe(true));

  it.each(['127.1', '0177.0.0.1', '127.0.0.1.', 'LOCALHOST', 'localhost.', 'app.localhost', 'intranet', '[::]',
    '[::ffff:7f00:1]', '[64:ff9b::a00:1]', '[2002:a00:1::]', '[2001:db8::1]', '[ff02::1]', '224.0.0.1',
    '255.255.255.255', '198.18.0.1', '172.31.255.255', 'router.lan', 'nas.home.arpa', '', 'a@b.example.com',
    'example.com:8080', '::1'])('also blocks %s', (h) => expect(isBlockedHost(h)).toBe(true));

  it.each(['example.com', 'th.wikipedia.org', 'www.example.co.th', '8.8.8.8', '172.32.0.1', '[2606:4700:4700::1111]'])(
    'allows %s',
    (h) => expect(isBlockedHost(h)).toBe(false),
  );
});

describe('firstUrl', () => {
  it('finds the first http(s) link and leaves trailing punctuation out', () => {
    expect(firstUrl('ดูนี่ https://example.com/a?b=1, แล้วก็ http://two.example.org')).toBe('https://example.com/a?b=1');
    expect(firstUrl('(see https://en.wikipedia.org/wiki/Foo_(bar)).')).toBe('https://en.wikipedia.org/wiki/Foo_(bar)');
    expect(firstUrl('go to https://example.com.')).toBe('https://example.com/');
    expect(firstUrl('"https://example.com/q"')).toBe('https://example.com/q');
    expect(firstUrl('HTTPS://Example.COM/Path')).toBe('https://example.com/Path');
    expect(firstUrl(`https://example.com/${')'.repeat(3980)}`)).toBe('https://example.com/');
    expect(firstUrl('no links: ftp://x.example.com, example.com, mailto:a@b.c')).toBeNull();
    expect(firstUrl('')).toBeNull();
  });

  it('ends the host at the first non-ASCII character; the path and query keep Unicode', () => {
    expect(firstUrl('ดู https://example.comครับ')).toBe('https://example.com/');
    expect(firstUrl('ดู https://example.com:8080ครับ')).toBe('https://example.com:8080/');
    expect(firstUrl('ดู https://example.comครับ/path')).toBe('https://example.com/');
    expect(firstUrl('ดู https://example.com.ครับ')).toBe('https://example.com/');
    expect(firstUrl('https://th.wikipedia.org/wiki/กรุงเทพมหานคร')).toBe(new URL('https://th.wikipedia.org/wiki/กรุงเทพมหานคร').href);
    expect(firstUrl('https://example.com/?q=ไทย')).toBe(new URL('https://example.com/?q=ไทย').href);
    // Documented ambiguity: Thai touching a path stays in the link (it may be part of it).
    expect(firstUrl('https://x.com/aนะ')).toBe(new URL('https://x.com/aนะ').href);
  });

  it('findLinks gives each link with its span in the text, by the same rule (for linkifying)', () => {
    const text = 'ดู https://example.comครับ และ (https://th.wikipedia.org/wiki/กรุงเทพมหานคร). ftp://no.example.com';
    const links = findLinks(text);
    expect(links.map((l) => text.slice(l.start, l.end))).toEqual(['https://example.com', 'https://th.wikipedia.org/wiki/กรุงเทพมหานคร']);
    expect(links.map((l) => l.href)).toEqual(['https://example.com/', new URL('https://th.wikipedia.org/wiki/กรุงเทพมหานคร').href]);
    expect(findLinks('no links')).toEqual([]);
  });
});

// ---- fetching a page ---------------------------------------------------------------------------------

describe('fetchLinkPreview', () => {
  it('follows at most 3 redirects and checks each hop (redirect to 127.0.0.1 → null)', async () => {
    const three = fakeNet({
      'https://a.example.com/0': redirect('/1'),
      'https://a.example.com/1': redirect('https://b.example.org/2', 301),
      'https://b.example.org/2': redirect('/3', 308),
      'https://b.example.org/3': html('<meta property="og:title" content="End">'),
    });
    expect(await fetchLinkPreview('https://a.example.com/0', three.fetch)).toMatchObject({ url: 'https://a.example.com/0', title: 'End' });
    expect(three.calls).toEqual(['https://a.example.com/0', 'https://a.example.com/1', 'https://b.example.org/2', 'https://b.example.org/3']);
    for (const init of three.inits) {
      expect(init?.redirect).toBe('manual');
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(new Headers(init?.headers).get('Cookie')).toBeNull();
    }

    const four = fakeNet({
      'https://a.example.com/0': redirect('/1'),
      'https://a.example.com/1': redirect('/2'),
      'https://a.example.com/2': redirect('/3'),
      'https://a.example.com/3': redirect('/4'),
      'https://a.example.com/4': html('<title>Too far</title>'),
    });
    expect(await fetchLinkPreview('https://a.example.com/0', four.fetch)).toBeNull();
    expect(four.calls).toHaveLength(4);

    for (const target of ['http://127.0.0.1/admin', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data/',
      'http://2130706433/', 'http://printer.local/', 'file:///etc/passwd', 'https://example.com:8443/']) {
      const net = fakeNet({ 'https://c.example.com/': redirect(target), [target]: html('<title>inside</title>') });
      expect(await fetchLinkPreview('https://c.example.com/', net.fetch), target).toBeNull();
      expect(net.calls, target).toEqual(['https://c.example.com/']);
    }
  });

  it('only http/https on ports 80/443; non-HTML → null; stops reading after PREVIEW_MAX_HTML_BYTES', async () => {
    const ok = html('<title>ok</title>');
    const net = fakeNet({ 'http://example.com/': ok, 'https://example.com/': ok, 'https://example.com:8443/': ok, 'http://example.com:8080/': ok });
    for (const bad of ['ftp://example.com/', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,<title>x</title>',
      'http://example.com:8080/', 'https://example.com:8443/', 'https://user:pw@example.com/', 'http://127.0.0.1/',
      'http://localhost/', 'not a url']) {
      expect(await fetchLinkPreview(bad, net.fetch), bad).toBeNull();
    }
    expect(net.calls).toEqual([]);
    expect(await fetchLinkPreview('http://example.com:80/', net.fetch)).toMatchObject({ title: 'ok' });
    expect(await fetchLinkPreview('https://example.com:443/', net.fetch)).toMatchObject({ title: 'ok' });

    const kinds = fakeNet({
      'https://example.com/doc.pdf': () => new Response('%PDF-1.7', { headers: { 'Content-Type': 'application/pdf' } }),
      'https://example.com/pic.png': image(PNG()),
      'https://example.com/plain': () => new Response('<title>x</title>', { headers: { 'Content-Type': 'text/plain' } }),
      'https://example.com/untyped': () => new Response(new TextEncoder().encode('<title>x</title>')),
      'https://example.com/404': html('<title>Not here</title>', 404),
      'https://example.com/500': html('<title>Oops</title>', 500),
      'https://example.com/xhtml': () =>
        new Response('<html><head><title>X</title></head></html>', { headers: { 'Content-Type': 'application/xhtml+xml' } }),
      'https://example.com/bare': html(''),
    });
    for (const path of ['doc.pdf', 'pic.png', 'plain', 'untyped', '404', '500']) {
      expect(await fetchLinkPreview(`https://example.com/${path}`, kinds.fetch), path).toBeNull();
    }
    expect(await fetchLinkPreview('https://example.com/xhtml', kinds.fetch)).toMatchObject({ title: 'X' });
    // A page that says nothing about itself is still a preview: the card shows the hostname.
    expect(await fetchLinkPreview('https://example.com/bare', kinds.fetch)).toEqual({
      url: 'https://example.com/bare',
      title: null,
      description: null,
      siteName: null,
      imageUrl: null,
      imageWidth: null,
      imageHeight: null,
    });

    // An endless page: <title> early, og:title only past the cap. Reading must stop at the cap.
    const CHUNK = 8192;
    let pulled = 0;
    let cancelled = false;
    const big = fakeNet({
      'https://example.com/big': () => {
        const enc = new TextEncoder();
        const body = new ReadableStream<Uint8Array>(
          {
            pull(c) {
              const s =
                pulled === 0
                  ? '<html><head><title>Early</title>'
                  : pulled >= PREVIEW_MAX_HTML_BYTES
                    ? '<meta property="og:title" content="Late">'.padEnd(CHUNK, ' ')
                    : ' '.repeat(CHUNK);
              const bytes = enc.encode(s);
              pulled += bytes.length;
              c.enqueue(bytes);
            },
            cancel() {
              cancelled = true;
            },
          },
          { highWaterMark: 0 },
        );
        return new Response(body, { headers: { 'Content-Type': 'text/html' } });
      },
    });
    expect(await fetchLinkPreview('https://example.com/big', big.fetch)).toMatchObject({ title: 'Early' });
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThanOrEqual(PREVIEW_MAX_HTML_BYTES + 4 * CHUNK);
  });

  it('reads og:* then twitter:* then <title>, decodes entities, trims title 200 / description 300', async () => {
    const net = fakeNet({
      'https://p.example.com/og': html(`<title>Plain</title><meta name="twitter:title" content="Tw"><meta property="og:title" content="Og">
        <meta name="description" content="Meta desc"><meta name="twitter:description" content="Tw desc">
        <meta property="og:description" content="Og desc"><meta property="og:site_name" content="Site">
        <meta name="twitter:image" content="https://cdn.example.com/tw.png"><meta property="og:image" content="/og.png">
        <meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">`),
      'https://p.example.com/tw': html(`<title>Plain</title><meta name="twitter:title" content="Tw">
        <meta name="twitter:description" content="Tw desc"><meta name="description" content="Meta desc">
        <meta name="twitter:image" content="https://cdn.example.com/tw.png">`),
      'https://p.example.com/title': html('<title>  Plain\n   title </title><meta name="description" content="Meta desc">'),
      'https://p.example.com/empty-og': html('<meta property="og:title" content="  "><title>Fallback</title>'),
      'https://p.example.com/entities': html(`<title>Tom &amp; Jerry &#8212; &#x41;&lt;3&gt; &quot;q&quot; &#39;s&nbsp;end</title>
        <meta property="og:description" content="Fish &amp;amp; chips &copy; 2026 &unknown;">`),
      'https://p.example.com/long': html(`<meta property="og:title" content="${'ก'.repeat(250)}">
        <meta property="og:description" content="${'ข'.repeat(400)}"><meta property="og:image" content="/i.png">
        <meta property="og:image:width" content="wide"><meta property="og:image:height" content="0">`),
      'https://p.example.com/moved': redirect('https://q.example.org/deep/page'),
      'https://q.example.org/deep/page': html('<meta property="og:image" content="img/x.png">'),
      'https://p.example.com/script-image': html('<meta property="og:image" content="javascript:alert(1)">'),
    });
    expect(await fetchLinkPreview('https://p.example.com/og', net.fetch)).toEqual({
      url: 'https://p.example.com/og',
      title: 'Og',
      description: 'Og desc',
      siteName: 'Site',
      imageUrl: 'https://p.example.com/og.png',
      imageWidth: 1200,
      imageHeight: 630,
    });
    expect(await fetchLinkPreview('https://p.example.com/tw', net.fetch)).toMatchObject({
      title: 'Tw',
      description: 'Tw desc',
      siteName: null,
      imageUrl: 'https://cdn.example.com/tw.png',
      imageWidth: null,
      imageHeight: null,
    });
    expect(await fetchLinkPreview('https://p.example.com/title', net.fetch)).toMatchObject({ title: 'Plain title', description: 'Meta desc' });
    expect(await fetchLinkPreview('https://p.example.com/empty-og', net.fetch)).toMatchObject({ title: 'Fallback' });
    expect(await fetchLinkPreview('https://p.example.com/entities', net.fetch)).toMatchObject({
      title: 'Tom & Jerry — A<3> "q" \'s end',
      description: 'Fish &amp; chips © 2026 &unknown;',
    });
    const long = await fetchLinkPreview('https://p.example.com/long', net.fetch);
    expect(Array.from(long!.title!)).toHaveLength(200);
    expect(Array.from(long!.description!)).toHaveLength(300);
    expect(long).toMatchObject({ imageUrl: 'https://p.example.com/i.png', imageWidth: null, imageHeight: null });
    // A relative og:image resolves against the page it came from (after redirects); url stays the link.
    expect(await fetchLinkPreview('https://p.example.com/moved', net.fetch)).toMatchObject({
      url: 'https://p.example.com/moved',
      imageUrl: 'https://q.example.org/deep/img/x.png',
    });
    expect(await fetchLinkPreview('https://p.example.com/script-image', net.fetch)).toMatchObject({ imageUrl: null });
  });
});

describe('fetchLinkPreview text cleaning', () => {
  it('strips C1 controls and bidi marks from title, description and site name', async () => {
    const net = fakeNet({
      'https://b.example.com/': html(`<title>a\u202Egnp.exe\u202C b</title>
        <meta property="og:description" content="x&#x200F;y&#x2066;z&#x2069; \u0085w\u009b">
        <meta property="og:site_name" content="\u200ESite\u202A\u202B\u202D\u2067\u2068">`),
    });
    expect(await fetchLinkPreview('https://b.example.com/', net.fetch)).toMatchObject({
      title: 'agnp.exe b',
      description: 'xyz w',
      siteName: 'Site',
    });
  });
});

describe('fetchPreviewImage', () => {
  it('follows the same rules, must sniff as an inline image and stay within PREVIEW_IMAGE_MAX_BYTES', async () => {
    const big = new Uint8Array(PREVIEW_IMAGE_MAX_BYTES + 1).fill(7);
    big.set(JPEG(4));
    const max = new Uint8Array(PREVIEW_IMAGE_MAX_BYTES).fill(7);
    max.set(JPEG(4));
    const net = fakeNet({
      'https://i.example.com/a.png': image(PNG(40)),
      'https://i.example.com/lying.png': image(JPEG(40), 'image/png'),
      'https://i.example.com/a.svg': () => new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', { headers: { 'Content-Type': 'image/svg+xml' } }),
      'https://i.example.com/page': html('<title>not a picture</title>'),
      'https://i.example.com/big.jpg': image(big, 'image/jpeg'),
      'https://i.example.com/max.jpg': image(max, 'image/jpeg'),
      'https://i.example.com/inside': redirect('http://10.0.0.5/pic.png'),
      'http://10.0.0.5/pic.png': image(PNG()),
    });
    expect(await fetchPreviewImage('https://i.example.com/a.png', net.fetch)).toEqual({ bytes: PNG(40), mime: 'image/png' });
    expect(await fetchPreviewImage('https://i.example.com/lying.png', net.fetch)).toMatchObject({ mime: 'image/jpeg' });
    expect((await fetchPreviewImage('https://i.example.com/max.jpg', net.fetch))?.bytes.byteLength).toBe(PREVIEW_IMAGE_MAX_BYTES);
    for (const path of ['a.svg', 'page', 'big.jpg', 'inside', 'missing.png']) {
      expect(await fetchPreviewImage(`https://i.example.com/${path}`, net.fetch), path).toBeNull();
    }
    expect(net.calls).not.toContain('http://10.0.0.5/pic.png');
    expect(await fetchPreviewImage('http://127.0.0.1/a.png', net.fetch)).toBeNull();
  });
});

// ---- the room ----------------------------------------------------------------------------------------

const SITE = 'https://site.example.com/';
const PIC = 'https://site.example.com/pic.png';
const page = (title: string, img = '/pic.png'): Route =>
  html(`<meta property="og:title" content="${title}"><meta property="og:site_name" content="Site">
    <meta property="og:image" content="${img}"><meta property="og:image:width" content="640"><meta property="og:image:height" content="480">`);

const roomStub = (roomId: string) => env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
const uuid = (): string => crypto.randomUUID();
const r2Keys = async (): Promise<string[]> => (await env.FILES.list()).objects.map((o) => o.key);

async function pair(): Promise<{ a: U; b: U; roomId: string }> {
  const a = await signup('Alice');
  const b = await signup('Bob');
  return { a, b, roomId: await befriend(a, b) };
}

/** Puts a fake network into the room; `routes` gets the room itself, so a route can act on it mid-fetch. */
async function useNet(roomId: string, routes: (room: ChatRoom) => Record<string, Route>): Promise<FakeNet> {
  let net!: FakeNet;
  await runInDurableObject(roomStub(roomId), (room: ChatRoom) => {
    net = fakeNet(routes(room));
    room.previewFetch = net.fetch;
  });
  return net;
}

async function storedEvents(roomId: string): Promise<{ kind: string; payload: string }[]> {
  return runInDurableObject(roomStub(roomId), (_i, state) =>
    state.storage.sql
      .exec('SELECT kind, payload FROM events ORDER BY cursor')
      .toArray()
      .map((r) => ({ kind: r.kind as string, payload: r.payload as string })),
  );
}
const kinds = async (roomId: string): Promise<string[]> => (await storedEvents(roomId)).map((e) => e.kind);
const previews = async (roomId: string) =>
  (await storedEvents(roomId))
    .filter((e) => e.kind === 'message.preview')
    .map((e) => (JSON.parse(e.payload) as Extract<RoomEvent, { kind: 'message.preview' }>).preview);
const linkPreviewColumn = (roomId: string, id: string) =>
  runInDurableObject(roomStub(roomId), (_i, state) =>
    state.storage.sql.exec('SELECT link_preview FROM messages WHERE id = ?', id).one().link_preview,
  );

describe('link preview in the room', () => {
  it('a sent message with a link gets one message.preview event; the image is stored as a preview attachment', async () => {
    const { a, b, roomId } = await pair();
    const c = await signup('Carol');
    const net = await useNet(roomId, () => ({ [SITE]: page('Hello'), [PIC]: image(PNG(100)) }));
    const sb = await openSocket(b.cookie);
    const room = roomStub(roomId);
    const id = uuid();
    expect(await room.send(a.user.id, { id, text: `ดูนี่ ${SITE} นะ` })).toMatchObject({ ok: true });
    await room.previewIdle();

    expect(await kinds(roomId)).toEqual(['message.created', 'message.preview']);
    const [preview] = await previews(roomId);
    expect(preview).toEqual({
      url: SITE,
      title: 'Hello',
      description: null,
      siteName: 'Site',
      image: { id: expect.any(String), width: 640, height: 480 },
    });
    const imageId = preview!.image!.id;
    expect(await attRow(imageId)).toMatchObject({
      purpose: 'preview',
      kind: 'image',
      status: 'attached',
      room_id: roomId,
      uploader_id: a.user.id,
      message_id: id,
      mime: 'image/png',
      size: PNG(100).length,
      width: 640,
      height: 480,
      deleted_at: null,
    });
    expect(await r2Keys()).toEqual([`m/${roomId}/${imageId}`]);
    expect(await storageUsed(env)).toBe(PNG(100).length);
    expect(net.calls).toEqual([SITE, PIC]);

    // The peer gets it as a plain delivery; history and the stored column carry it.
    let seen: RoomEvent | undefined;
    for (let i = 0; i < 5 && !seen; i++) seen = (await nextEvents(sb)).events.find((e) => e.kind === 'message.preview');
    expect(seen).toMatchObject({ kind: 'message.preview', id, preview });
    expect((await room.history(b.user.id, {}))!.at(-1)!.linkPreview).toEqual(preview);
    expect(JSON.parse((await linkPreviewColumn(roomId, id)) as string)).toEqual(preview);

    // The picture is served like any image, to members only.
    const file = await getRaw(`/api/files/${imageId}`, b.cookie);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(PNG(100));
    expect((await getRaw(`/api/files/${imageId}`, c.cookie)).status).toBe(404);

    // No link: nothing is fetched. A link with no preview (404): no event.
    await room.send(a.user.id, { id: uuid(), text: 'no link here' });
    await room.send(a.user.id, { id: uuid(), text: 'https://site.example.com/missing' });
    await room.previewIdle();
    expect(net.calls).toEqual([SITE, PIC, 'https://site.example.com/missing']);
    expect((await kinds(roomId)).filter((k) => k === 'message.preview')).toHaveLength(1);
    sb.ws.close(1000);
  });

  it('a preview at the storage block keeps its text but no picture', async () => {
    const { a, roomId } = await pair();
    await fillStorage(300_000_000 - 10);
    await useNet(roomId, () => ({ [SITE]: page('Full'), [PIC]: image(PNG(100)) }));
    const room = roomStub(roomId);
    await room.send(a.user.id, { id: uuid(), text: SITE });
    await room.previewIdle();
    expect(await previews(roomId)).toEqual([{ url: SITE, title: 'Full', description: null, siteName: 'Site', image: null }]);
    expect(await r2Keys()).toEqual([]);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM attachments WHERE purpose = 'preview'").first()).toEqual({ n: 0 });
  });

  it('at the storage block the picture is not even fetched', async () => {
    const { a, roomId } = await pair();
    await fillStorage(300_000_000);
    const net = await useNet(roomId, () => ({ [SITE]: page('Full'), [PIC]: image(PNG(100)) }));
    const room = roomStub(roomId);
    await room.send(a.user.id, { id: uuid(), text: SITE });
    await room.previewIdle();
    expect(net.calls).toEqual([SITE]);
    expect(await previews(roomId)).toEqual([{ url: SITE, title: 'Full', description: null, siteName: 'Site', image: null }]);
  });

  it('editing to a different link replaces the preview; editing the link out sets preview null', async () => {
    const { a, roomId } = await pair();
    const net = await useNet(roomId, () => ({
      'https://one.example.com/': page('One', 'https://one.example.com/1.png'),
      'https://one.example.com/1.png': image(PNG(10)),
      'https://two.example.com/': page('Two', '/2.png'),
      'https://two.example.com/2.png': image(JPEG(20)),
    }));
    const room = roomStub(roomId);
    const id = uuid();
    const imageOf = async (n: number) => (await previews(roomId))[n]!.image!.id;
    const gone = async (imageId: string) => {
      await vi.waitFor(async () => expect(await r2Keys()).not.toContain(`m/${roomId}/${imageId}`), { timeout: 3000 });
      expect(await attRow(imageId)).toMatchObject({ deleted_at: expect.any(Number) });
    };

    await room.send(a.user.id, { id, text: 'https://one.example.com/' });
    await room.previewIdle();
    const one = await imageOf(0);

    // The same first link: nothing is fetched again and no event.
    expect(await room.edit(a.user.id, id, 'still https://one.example.com/ here')).toEqual({ ok: true });
    await room.previewIdle();
    expect(net.calls).toHaveLength(2);
    expect(await kinds(roomId)).toEqual(['message.created', 'message.preview', 'message.edited']);

    // A different link: one event with the new preview; the old picture is deleted.
    await room.edit(a.user.id, id, 'now https://two.example.com/');
    await room.previewIdle();
    expect(await kinds(roomId)).toEqual(['message.created', 'message.preview', 'message.edited', 'message.edited', 'message.preview']);
    expect((await previews(roomId))[1]).toMatchObject({ url: 'https://two.example.com/', title: 'Two', image: { width: 640, height: 480 } });
    const two = await imageOf(1);
    await gone(one);
    expect(await attRow(two)).toMatchObject({ mime: 'image/jpeg', deleted_at: null });
    expect((await room.history(a.user.id, {}))!.at(-1)!.linkPreview).toMatchObject({ title: 'Two' });

    // A different link that has no preview: the old one is replaced with null.
    await room.edit(a.user.id, id, 'https://gone.example.com/');
    await room.previewIdle();
    expect((await previews(roomId))[2]).toBeNull();
    await gone(two);

    // The link back, then edited out: preview null in the same breath as the edit, picture deleted.
    await room.edit(a.user.id, id, 'https://two.example.com/');
    await room.previewIdle();
    const three = await imageOf(3);
    const before = (await kinds(roomId)).length;
    await room.edit(a.user.id, id, 'no link any more');
    expect((await kinds(roomId)).slice(before)).toEqual(['message.edited', 'message.preview']);
    expect((await previews(roomId))[4]).toBeNull();
    await gone(three);
    expect(await linkPreviewColumn(roomId, id)).toBeNull();
    expect((await room.history(a.user.id, {}))!.at(-1)!.linkPreview).toBeNull();
    expect(await storageUsed(env)).toBe(0);

    // Nothing left to clear: an edit without a link adds no preview event.
    await room.edit(a.user.id, id, 'still none');
    await room.previewIdle();
    expect((await kinds(roomId)).slice(before)).toEqual(['message.edited', 'message.preview', 'message.edited']);
  });

  it('unsend clears link_preview, scrubs message.preview events and deletes the preview image', async () => {
    const { a, b, roomId } = await pair();
    await useNet(roomId, () => ({ [SITE]: page('SECRET-TITLE'), [PIC]: image(PNG(60)) }));
    const room = roomStub(roomId);
    const id = uuid();
    await room.send(a.user.id, { id, text: `look ${SITE}` });
    await room.previewIdle();
    const imageId = (await previews(roomId))[0]!.image!.id;
    expect((await getRaw(`/api/files/${imageId}`, b.cookie)).status).toBe(200);

    expect(await room.unsend(a.user.id, id)).toEqual({ ok: true });
    expect(await linkPreviewColumn(roomId, id)).toBeNull();
    const events = await storedEvents(roomId);
    expect(events.map((e) => e.kind)).toEqual(['message.created', 'message.preview', 'message.deleted']);
    for (const e of events) expect(e.payload).not.toMatch(/SECRET|site\.example\.com/);
    expect(JSON.parse(events[1]!.payload)).toMatchObject({ kind: 'message.preview', id, preview: null });
    expect(JSON.parse(events[0]!.payload)).toMatchObject({ message: { id, linkPreview: null } });
    expect((await room.history(a.user.id, {}))!.at(-1)).toMatchObject({ id, linkPreview: null });

    await vi.waitFor(async () => expect(await r2Keys()).toEqual([]), { timeout: 3000 });
    expect(await attRow(imageId)).toMatchObject({ deleted_at: expect.any(Number) });
    expect(await storageUsed(env)).toBe(0);
    expect((await getRaw(`/api/files/${imageId}`, b.cookie)).status).toBe(404);
  });

  it('an edit that removes the link reaches each member as one frame: edited, then preview', async () => {
    const { a, b, roomId } = await pair();
    await useNet(roomId, () => ({ [SITE]: page('Soon gone'), [PIC]: image(PNG(10)) }));
    const room = roomStub(roomId);
    const id = uuid();
    await room.send(a.user.id, { id, text: SITE });
    await room.previewIdle();
    const sb = await openSocket(b.cookie);
    await room.edit(a.user.id, id, 'no link now');
    const frame = await nextEvents(sb);
    expect(frame.events.map((e) => e.kind)).toEqual(['message.edited', 'message.preview']);
    expect(frame.events[1]!.cursor).toBe(frame.events[0]!.cursor + 1);
    sb.ws.close(1000);
  });

  it('unsend also deletes preview pictures link_preview does not name (a restart mid-preview can leave one)', async () => {
    const { a, roomId } = await pair();
    await useNet(roomId, () => ({ [SITE]: page('Kept'), [PIC]: image(PNG(60)) }));
    const room = roomStub(roomId);
    const id = uuid();
    await room.send(a.user.id, { id, text: SITE });
    await room.previewIdle();
    const named = (await previews(roomId))[0]!.image!.id;
    const pic = (roomId2: string, bytes: Uint8Array) =>
      storePreviewImage(env, { roomId: roomId2, uploaderId: a.user.id, messageId: id, bytes, mime: 'image/png', width: null, height: null });
    const stray = (await pic(roomId, PNG(30)))!;
    // The same message id in another room is another message.
    const elsewhere = (await pic('another-room', PNG(20)))!;
    expect(await r2Keys()).toHaveLength(3);

    expect(await room.unsend(a.user.id, id)).toEqual({ ok: true });
    await vi.waitFor(async () => expect(await r2Keys()).toEqual([`m/another-room/${elsewhere}`]), { timeout: 3000 });
    expect(await attRow(named)).toMatchObject({ deleted_at: expect.any(Number) });
    expect(await attRow(stray)).toMatchObject({ deleted_at: expect.any(Number) });
    expect((await attRow(elsewhere))?.deleted_at).toBeNull();
    expect(await storageUsed(env)).toBe(PNG(20).length);
  });

  it('a preview that finishes after unsend is dropped (no event, no R2 object)', async () => {
    const { a, roomId } = await pair();
    const room = roomStub(roomId);

    // Unsent while the picture was being fetched: what the preview stored is removed again.
    const id = uuid();
    await useNet(roomId, (r) => ({
      [SITE]: page('Late'),
      [PIC]: async () => {
        await r.unsend(a.user.id, id);
        return new Response(PNG(50) as BodyInit, { headers: { 'Content-Type': 'image/png' } });
      },
    }));
    await room.send(a.user.id, { id, text: SITE });
    await room.previewIdle();
    expect(await kinds(roomId)).toEqual(['message.created', 'message.deleted']);
    expect(await linkPreviewColumn(roomId, id)).toBeNull();
    expect(await r2Keys()).toEqual([]);
    const rows = await env.DB.prepare("SELECT deleted_at FROM attachments WHERE purpose = 'preview'").all<{ deleted_at: number | null }>();
    expect(rows.results).toHaveLength(1);
    expect(rows.results[0]!.deleted_at).toEqual(expect.any(Number));
    expect(await storageUsed(env)).toBe(0);

    // Unsent while the page was being fetched: the picture is never fetched.
    const id2 = uuid();
    const net = await useNet(roomId, (r) => ({
      [SITE]: async () => {
        await r.unsend(a.user.id, id2);
        return page('Late')();
      },
      [PIC]: image(PNG(50)),
    }));
    await room.send(a.user.id, { id: id2, text: SITE });
    await room.previewIdle();
    expect(net.calls).toEqual([SITE]);
    expect((await kinds(roomId)).filter((k) => k === 'message.preview')).toEqual([]);

    // Edited to another link while the first was being fetched: the first result is dropped.
    const id3 = uuid();
    await useNet(roomId, (r) => ({
      'https://one.example.com/': async () => {
        await r.edit(a.user.id, id3, 'https://two.example.com/');
        return page('One', 'https://one.example.com/1.png')();
      },
      'https://one.example.com/1.png': image(PNG(10)),
      'https://two.example.com/': page('Two', '/2.png'),
      'https://two.example.com/2.png': image(PNG(20)),
    }));
    await room.send(a.user.id, { id: id3, text: 'https://one.example.com/' });
    await room.previewIdle();
    expect((await previews(roomId)).map((p) => p?.title)).toEqual(['Two']);
    expect(await r2Keys()).toHaveLength(1);
  });
});
