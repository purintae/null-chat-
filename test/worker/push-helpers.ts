import { env, runInDurableObject, SELF } from 'cloudflare:test';
import type { UserHub } from '../../src/worker/do/userhub';
import type { PushPayload } from '../../src/worker/push/payload';
import { ORIGIN, type signup } from './helpers';

type U = Awaited<ReturnType<typeof signup>>;

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const utf8 = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;

export interface TestSub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  priv: CryptoKey;
  authBytes: Bytes;
  pub: Bytes;
}

let counter = 0;
/** A subscription as a browser would make it: a real P-256 key pair and a 16 byte auth secret. */
export async function newSub(host = 'fcm.googleapis.com'): Promise<TestSub> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const authBytes = crypto.getRandomValues(new Uint8Array(16));
  return {
    endpoint: `https://${host}/send/${++counter}`,
    keys: { p256dh: b64url(pub), auth: b64url(authBytes) },
    priv: pair.privateKey,
    authBytes,
    pub,
  };
}

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, len: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}

/** RFC 8291 decryption, to read what the push service would hand the service worker. */
export async function decrypt(body: Uint8Array, sub: TestSub): Promise<PushPayload> {
  const salt = body.slice(0, 16);
  const asPublic = body.slice(21, 21 + body[20]!);
  const cipher = body.slice(21 + body[20]!);
  const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, sub.priv, 256));
  const info = new Uint8Array([...utf8.encode('WebPush: info\0'), ...sub.pub, ...asPublic]);
  const ikm = await hkdf(sub.authBytes, secret, info, 32);
  const cek = await hkdf(salt, ikm, utf8.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, utf8.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aes, cipher));
  let end = plain.length;
  while (end > 0 && plain[end - 1] === 0) end--;
  return JSON.parse(new TextDecoder().decode(plain.slice(0, end - 1))) as PushPayload;
}

export const hubOf = (u: U | string) => env.USER_HUB.get(env.USER_HUB.idFromName(typeof u === 'string' ? u : u.user.id));

export const send = (method: string, path: string, body: unknown, cookie?: string): Promise<Response> =>
  SELF.fetch(`${ORIGIN}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
export const subscribe = (cookie: string, s: TestSub) => send('PUT', '/api/push/subscription', { endpoint: s.endpoint, keys: s.keys }, cookie);

/** Replaces the hub's transport: records every request and answers with `respond(request)`. */
export interface Sent {
  url: string;
  auth: string | null;
  body: Uint8Array;
}
export async function capture(u: U | string, respond: (r: Sent) => number = () => 201): Promise<Sent[]> {
  const sent: Sent[] = [];
  await runInDurableObject(hubOf(u), (inst: UserHub) => {
    inst.pushTransport = async (r) => {
      // The body belongs to the hub's context: read it here, not from the test.
      const one = { url: r.url, auth: r.headers.get('Authorization'), body: new Uint8Array(await r.arrayBuffer()) };
      sent.push(one);
      return new Response(null, { status: respond(one) });
    };
  });
  return sent;
}
