import { isInlineMime, sniffMime, type LinkPreview } from '../../shared/files';
import {
  PREVIEW_IMAGE_MAX_BYTES,
  PREVIEW_MAX_HTML_BYTES,
  PREVIEW_MAX_REDIRECTS,
  PREVIEW_TIMEOUT_MS,
} from '../../shared/limits';

/**
 * Link preview (spec 7.6): find the first link, fetch the page under SSRF guards, read its tags. Runs in the
 * ChatRoom of the message (the Worker's 10 ms CPU is too tight for the parse: Task 1's spike). Nothing here
 * resolves DNS: a public name that points inside is an accepted gap (the Worker cannot reach a private network
 * without a Tunnel, and Cloudflare refuses direct-IP fetches).
 */

const TITLE_MAX = 200;
const DESCRIPTION_MAX = 300;
const SITE_NAME_MAX = 100;
const IMAGE_URL_MAX = 2048;
const IMAGE_EDGE_MAX = 100_000;
const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const USER_AGENT = 'Mozilla/5.0 (compatible; NullChatLinkPreview/1.0)';
const HTML_ACCEPT = 'text/html,application/xhtml+xml;q=0.9';
/** Only what `sniffMime` knows: a CDN that answers AVIF would leave the preview without a picture. */
const IMAGE_ACCEPT = 'image/webp,image/png,image/jpeg,image/gif;q=0.9';

/** What a page says about itself. The picture is still a URL here: the room fetches and stores it. */
export type FetchedPreview = Omit<LinkPreview, 'image'> & {
  imageUrl: string | null;
  /** From `og:image:width` / `og:image:height` when the picture is the og one and they are sane. */
  imageWidth: number | null;
  imageHeight: number | null;
};

// ---- finding the link ---------------------------------------------------------------------------------

const LINK_RE = /https?:\/\/[^\s<>"]+/gi;
const TRAILING = /[.,;:!?'"’”)\]}*]$/;
const count = (s: string, ch: string): number => s.split(ch).length - 1;

/** Drops sentence punctuation after a link, but keeps a `)` or `]` that closes one opened inside it. Linear. */
function trimLink(raw: string): string {
  const open = { ')': count(raw, '('), ']': count(raw, '[') };
  const close = { ')': count(raw, ')'), ']': count(raw, ']') };
  let end = raw.length;
  while (end > 0) {
    const last = raw[end - 1]!;
    if (!TRAILING.test(last)) break;
    if (last === ')' || last === ']') {
      if (open[last] >= close[last]) break;
      close[last]--;
    }
    end--;
  }
  return raw.slice(0, end);
}

/** The first http(s) link in a message's text, normalised; null when there is none. */
export function firstUrl(text: string): string | null {
  for (const m of text.matchAll(LINK_RE)) {
    try {
      const u = new URL(trimLink(m[0]));
      if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== '') return u.href;
    } catch {
      // not a URL after all: try the next one
    }
  }
  return null;
}

// ---- hosts ------------------------------------------------------------------------------------------

/** [network, prefix length] of IPv4 ranges that are not the public internet. */
const V4_BLOCKED: readonly [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, and 255.255.255.255
];
/** Names that only mean something inside a network (RFC 6761/6762, ICANN's never-delegated, common LAN suffixes). */
const INTERNAL_TLDS: ReadonlySet<string> = new Set([
  'localhost', 'local', 'localdomain', 'internal', 'intranet', 'lan', 'home', 'corp', 'arpa', 'test', 'invalid',
]);

const v4Number = (dotted: string): number => dotted.split('.').reduce((n, p) => n * 256 + Number(p), 0);

function isBlockedV4(dotted: string): boolean {
  const ip = v4Number(dotted);
  return V4_BLOCKED.some(([net, len]) => Math.floor(ip / 2 ** (32 - len)) === Math.floor(v4Number(net) / 2 ** (32 - len)));
}

/** The eight 16-bit groups of a canonical (URL-serialised, so hex only) IPv6 address. */
function v6Groups(addr: string): number[] | null {
  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const part = (s: string | undefined): number[] => (s ? s.split(':').map((g) => parseInt(g, 16)) : []);
  const head = part(halves[0]);
  const tail = part(halves[1]);
  const groups = halves.length === 2 ? [...head, ...Array<number>(8 - head.length - tail.length).fill(0), ...tail] : head;
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}

/**
 * Only global unicast (2000::/3) is allowed, minus the ranges that are not a host on the internet or that
 * carry an IPv4 address inside (6to4, Teredo, documentation). Loopback, unique and link local, multicast,
 * IPv4-mapped and NAT64 all fall outside 2000::/3.
 */
function isBlockedV6(addr: string): boolean {
  const g = v6Groups(addr);
  if (!g) return true;
  const [a, b] = [g[0]!, g[1]!];
  if (a < 0x2000 || a > 0x3fff) return true;
  if (a === 0x2001 && b < 0x200) return true; // 2001::/23 IETF protocol assignments (Teredo among them)
  if (a === 0x2001 && b === 0x0db8) return true; // documentation
  if (a === 0x2002) return true; // 6to4
  if (a === 0x3fff && b < 0x1000) return true; // documentation
  return false;
}

/**
 * Whether a host (as in `URL.hostname`, IPv6 in brackets) must not be fetched. The host is first read the way
 * `fetch` reads it: the URL parser turns 2130706433, 0x7f000001, 017700000001 and 127.1 into 127.0.0.1.
 */
export function isBlockedHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  if (h === '' || /[/\\@?#\s]/.test(h) || (h.includes(':') && !h.startsWith('['))) return true;
  let name: string;
  try {
    name = new URL(`http://${h}/`).hostname.replace(/\.+$/, '');
  } catch {
    return true;
  }
  if (name.startsWith('[')) return isBlockedV6(name.slice(1, -1));
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) return isBlockedV4(name);
  const labels = name.split('.');
  return labels.length < 2 || INTERNAL_TLDS.has(labels.at(-1)!);
}

/** A URL that may be fetched: http(s), port 80 or 443, no credentials, a public host. Fragment dropped. */
function checkedUrl(raw: string, base?: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw, base);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.port !== '' && u.port !== '80' && u.port !== '443') return null;
  if (u.username !== '' || u.password !== '') return null;
  if (isBlockedHost(u.hostname)) return null;
  u.hash = '';
  return u;
}

// ---- fetching under the guards ------------------------------------------------------------------------

interface Deadline {
  signal: AbortSignal;
  /** Rejects when the time is up; raced against every step so even a fetch that ignores the signal stops. */
  expired: Promise<never>;
}

function deadline(): Deadline {
  const signal = AbortSignal.timeout(PREVIEW_TIMEOUT_MS);
  const expired = new Promise<never>((_, reject) =>
    signal.addEventListener('abort', () => reject(new Error('preview timeout')), { once: true }),
  );
  expired.catch(() => undefined);
  return { signal, expired };
}

const discard = (res: Response): Promise<void> => res.body?.cancel().catch(() => undefined) ?? Promise.resolve();

/**
 * GET `start`, following redirects by hand (at most PREVIEW_MAX_REDIRECTS), checking every hop before it is
 * fetched. No cookies or credentials: none are set, and Workers has no cookie jar. The final response, or null.
 */
async function guardedGet(
  start: string,
  fetchImpl: typeof fetch,
  accept: string,
  d: Deadline,
): Promise<{ res: Response; url: URL } | null> {
  let url = checkedUrl(start);
  for (let hop = 0; url; hop++) {
    const res = await Promise.race([
      fetchImpl(url.href, {
        method: 'GET',
        redirect: 'manual',
        signal: d.signal,
        headers: { Accept: accept, 'Accept-Language': 'th,en;q=0.8', 'User-Agent': USER_AGENT },
      }),
      d.expired,
    ]);
    if (!REDIRECTS.has(res.status)) return { res, url };
    await discard(res);
    const location = res.headers.get('Location');
    if (hop >= PREVIEW_MAX_REDIRECTS || location === null) return null;
    url = checkedUrl(location, url.href);
  }
  return null;
}

/**
 * Reads a body up to `cap` bytes and stops the download there. `cut`: the first `cap` bytes (a page);
 * `whole`: null when there is more (a picture cut short is useless).
 */
async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  cap: number,
  mode: 'cut' | 'whole',
  d: Deadline,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < cap || mode === 'whole') {
      const { done, value } = await Promise.race([reader.read(), d.expired]);
      if (done) break;
      if (total + value.byteLength > cap) {
        if (mode === 'whole') return null;
        chunks.push(value.subarray(0, cap - total));
        total = cap;
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

const mediaType = (res: Response): string => (res.headers.get('Content-Type') ?? '').split(';')[0]!.trim().toLowerCase();
const is2xx = (res: Response): boolean => res.status >= 200 && res.status < 300;

// ---- reading the tags ---------------------------------------------------------------------------------

const META_KEYS: ReadonlySet<string> = new Set([
  'og:title', 'og:description', 'og:site_name', 'og:image', 'og:image:url', 'og:image:secure_url', 'og:image:width',
  'og:image:height', 'twitter:title', 'twitter:description', 'twitter:image', 'twitter:image:src', 'description',
]);

/** The `<meta>` values we use (first one of each key wins) and the first `<title>`'s text, all still raw. */
async function readTags(page: Uint8Array<ArrayBuffer>, contentType: string | null): Promise<{ meta: Map<string, string>; title: string | null }> {
  const meta = new Map<string, string>();
  let titles = 0;
  let title = '';
  const rewriter = new HTMLRewriter()
    .on('meta', {
      element(e) {
        const content = e.getAttribute('content');
        if (content === null) return;
        for (const attr of ['property', 'name']) {
          const key = e.getAttribute(attr)?.trim().toLowerCase();
          if (key && META_KEYS.has(key) && !meta.has(key)) meta.set(key, content);
        }
      },
    })
    .on('title', {
      element() {
        titles++;
      },
      text(t) {
        if (titles === 1) title += t.text;
      },
    });
  await rewriter.transform(new Response(page, { headers: { 'Content-Type': contentType ?? 'text/html' } })).arrayBuffer();
  return { meta, title: titles > 0 ? title : null };
}

const NAMED: Readonly<Record<string, string>> = {
  amp: '&', AMP: '&', lt: '<', LT: '<', gt: '>', GT: '>', quot: '"', QUOT: '"', apos: "'", nbsp: ' ',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»',
  middot: '·', bull: '•', copy: '©', reg: '®', trade: '™', times: '×', euro: '€',
};

/** HTML character references, once. Unknown names stay as they are. */
function decodeEntities(s: string): string {
  return s.replace(/&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/g, (whole, ref: string) => {
    if (ref[0] !== '#') return NAMED[ref] ?? whole;
    const n = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
    return n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : '�';
  });
}

/** Decoded, whitespace (and control characters) collapsed, cut to `max` code points; null when empty. */
function cleanText(raw: string | null | undefined, max: number): string | null {
  if (raw == null) return null;
  const s = decodeEntities(raw).replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim();
  const points = Array.from(s);
  const cut = points.length > max ? points.slice(0, max).join('').trimEnd() : s;
  return cut === '' ? null : cut;
}

const firstText = (max: number, ...raws: (string | null | undefined)[]): string | null => {
  for (const r of raws) {
    const t = cleanText(r, max);
    if (t !== null) return t;
  }
  return null;
};

/** A picture URL resolved against the page it came from; only http(s). */
function imageHref(raw: string | undefined, page: URL): string | null {
  const s = raw === undefined ? '' : decodeEntities(raw).trim();
  if (s === '' || s.length > IMAGE_URL_MAX) return null;
  try {
    const u = new URL(s, page);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

const edge = (raw: string | undefined): number | null => {
  const s = raw?.trim() ?? '';
  const n = /^\d{1,6}$/.test(s) ? Number(s) : NaN;
  return n >= 1 && n <= IMAGE_EDGE_MAX ? n : null;
};

function toPreview(url: string, page: URL, tags: { meta: Map<string, string>; title: string | null }): FetchedPreview {
  const m = tags.meta;
  const og = imageHref(m.get('og:image'), page) ?? imageHref(m.get('og:image:url'), page) ?? imageHref(m.get('og:image:secure_url'), page);
  const imageUrl = og ?? imageHref(m.get('twitter:image'), page) ?? imageHref(m.get('twitter:image:src'), page);
  return {
    url,
    title: firstText(TITLE_MAX, m.get('og:title'), m.get('twitter:title'), tags.title),
    description: firstText(DESCRIPTION_MAX, m.get('og:description'), m.get('twitter:description'), m.get('description')),
    siteName: firstText(SITE_NAME_MAX, m.get('og:site_name')),
    imageUrl,
    imageWidth: og ? edge(m.get('og:image:width')) : null,
    imageHeight: og ? edge(m.get('og:image:height')) : null,
  };
}

// ---- the two fetches ----------------------------------------------------------------------------------

/**
 * The preview of `url` (the message's link, which `url` in the result keeps), or null: a blocked or malformed
 * URL, a blocked hop, too many redirects, a non-2xx answer, something that is not HTML, a timeout or a network
 * error. A 2xx page with no tags is still a preview (all nulls). Reads at most PREVIEW_MAX_HTML_BYTES.
 */
export async function fetchLinkPreview(url: string, fetchImpl: typeof fetch): Promise<FetchedPreview | null> {
  const d = deadline();
  try {
    const got = await guardedGet(url, fetchImpl, HTML_ACCEPT, d);
    if (!got) return null;
    const type = mediaType(got.res);
    if (!is2xx(got.res) || (type !== 'text/html' && type !== 'application/xhtml+xml')) {
      await discard(got.res);
      return null;
    }
    const page = await readCapped(got.res.body, PREVIEW_MAX_HTML_BYTES, 'cut', d);
    if (!page) return null;
    return toPreview(url, got.url, await Promise.race([readTags(page, got.res.headers.get('Content-Type')), d.expired]));
  } catch {
    return null;
  }
}

/**
 * A preview's picture under the same guards: 2xx, at most PREVIEW_IMAGE_MAX_BYTES, and bytes that sniff as an
 * image the browser may show inline (never SVG). Null otherwise.
 */
export async function fetchPreviewImage(url: string, fetchImpl: typeof fetch): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const d = deadline();
  try {
    const got = await guardedGet(url, fetchImpl, IMAGE_ACCEPT, d);
    if (!got) return null;
    const declared = Number(got.res.headers.get('Content-Length') ?? '0');
    if (!is2xx(got.res) || declared > PREVIEW_IMAGE_MAX_BYTES) {
      await discard(got.res);
      return null;
    }
    const bytes = await readCapped(got.res.body, PREVIEW_IMAGE_MAX_BYTES, 'whole', d);
    if (!bytes || bytes.byteLength === 0) return null;
    const mime = sniffMime(bytes);
    return mime !== null && mime.startsWith('image/') && isInlineMime(mime) ? { bytes, mime } : null;
  } catch {
    return null;
  }
}
