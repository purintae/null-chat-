// Web Push for Cloudflare Workers with WebCrypto only: message encryption (RFC 8291, aes128gcm
// content coding of RFC 8188) and VAPID (RFC 8292). CPU heavy, so call it from a Durable Object.
import type { Env } from '../env';

export interface PushSubscriptionKeys {
  endpoint: string;
  /** The user agent public key (raw uncompressed P-256 point), base64url. */
  p256dh: string;
  /** The user agent auth secret (16 bytes), base64url. */
  auth: string;
}

const RECORD_SIZE = 4096;
const VAPID_LIFETIME_S = 12 * 60 * 60;
const enc = new TextEncoder();
// WebCrypto and Request bodies want ArrayBuffer-backed views, not Uint8Array<ArrayBufferLike>.
type Bytes = Uint8Array<ArrayBuffer>;

export function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(s: string): Bytes {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** RFC 8291 section 3 with a single record: the delimiter byte 0x02 ends the plaintext. */
export async function encryptPayload(
  plaintext: Uint8Array,
  sub: PushSubscriptionKeys,
  fixed?: { salt: Uint8Array; serverKeys: CryptoKeyPair },
): Promise<Bytes> {
  if (plaintext.length > RECORD_SIZE - 17 - 1) throw new Error('push payload too large for one record');
  const ecdh = { name: 'ECDH', namedCurve: 'P-256' } as const;
  const salt: Bytes = fixed ? new Uint8Array(fixed.salt) : crypto.getRandomValues(new Uint8Array(16));
  const serverKeys = fixed?.serverKeys ?? ((await crypto.subtle.generateKey(ecdh, true, ['deriveBits'])) as CryptoKeyPair);

  const uaPublic = fromBase64Url(sub.p256dh);
  const authSecret = fromBase64Url(sub.auth);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', serverKeys.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, ecdh, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, serverKeys.privateKey, 256));

  const ikm = await hkdf(authSecret, ecdhSecret, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const padded = concat(plaintext, new Uint8Array([2]));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, padded));

  // Header: salt (16) || rs (4, big endian) || idlen (1) || keyid (the server public key).
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  return concat(header, asPublic, ciphertext);
}

type VapidEnv = Pick<Env, 'VAPID_PUBLIC_KEY' | 'VAPID_PRIVATE_JWK' | 'VAPID_SUBJECT'>;

/** `Authorization` value for the push service: `vapid t=<ES256 JWT>, k=<public key>` (RFC 8292). */
export async function vapidAuthHeader(endpoint: string, env: VapidEnv, now: number): Promise<string> {
  const json = (o: object) => toBase64Url(enc.encode(JSON.stringify(o)));
  const signingInput = `${json({ typ: 'JWT', alg: 'ES256' })}.${json({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + VAPID_LIFETIME_S,
    sub: env.VAPID_SUBJECT,
  })}`;
  const key = await crypto.subtle.importKey(
    'jwk',
    JSON.parse(env.VAPID_PRIVATE_JWK) as JsonWebKey,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  // WebCrypto returns the IEEE P1363 form (r || s, 64 bytes), which is what JWS ES256 wants.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(signingInput)));
  return `vapid t=${signingInput}.${toBase64Url(sig)}, k=${env.VAPID_PUBLIC_KEY}`;
}

export async function buildPushRequest(
  sub: PushSubscriptionKeys,
  payload: object,
  env: VapidEnv,
  now: number,
  ttlSec = 86_400,
): Promise<Request> {
  const body = await encryptPayload(enc.encode(JSON.stringify(payload)), sub);
  return new Request(sub.endpoint, {
    method: 'POST',
    headers: {
      TTL: String(ttlSec),
      Urgency: 'high',
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      Authorization: await vapidAuthHeader(sub.endpoint, env, now),
    },
    body,
  });
}
