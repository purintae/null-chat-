import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { buildPushRequest, encryptPayload, vapidAuthHeader, type PushSubscriptionKeys } from '../../src/worker/push/webpush';

const utf8 = (s: string) => new TextEncoder().encode(s);
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

// RFC 8291 Appendix A example values (copied verbatim).
const RFC_PLAINTEXT = 'When I grow up, I want to be a watermelon';
const RFC_UA_PUBLIC = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const RFC_AUTH_SECRET = 'BTBZMqHH6r4Tts7J_aSIgg';
const RFC_AS_PRIVATE = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
const RFC_AS_PUBLIC = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const RFC_SALT = 'DGv6ra1nlYgDCS1FRnbzlw';
// The header (86 octets) and the ciphertext are separate base64url strings in the RFC; 86 is not a
// multiple of 3, so they must be joined as bytes, not as text.
const RFC_HEADER =
  'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const RFC_CIPHERTEXT =
  '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ';

const RFC_SUB: PushSubscriptionKeys = { endpoint: 'https://push.example.net/push/abc', p256dh: RFC_UA_PUBLIC, auth: RFC_AUTH_SECRET };

/** The RFC gives the server key pair as raw values; they are imported here as JWKs (x, y from the public point, d). */
async function rfcServerKeys(): Promise<CryptoKeyPair> {
  const pub = unb64url(RFC_AS_PUBLIC);
  const x = b64url(pub.slice(1, 33));
  const y = b64url(pub.slice(33, 65));
  const alg = { name: 'ECDH', namedCurve: 'P-256' };
  return {
    publicKey: await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x, y }, alg, true, []),
    privateKey: await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x, y, d: RFC_AS_PRIVATE }, alg, false, ['deriveBits']),
  };
}

const NOW = 1_800_000_000_000;

describe('web push encryption (RFC 8291)', () => {
  it('encrypts the RFC 8291 Appendix A example byte for byte', async () => {
    const out = await encryptPayload(utf8(RFC_PLAINTEXT), RFC_SUB, { salt: unb64url(RFC_SALT), serverKeys: await rfcServerKeys() });
    expect(out).toEqual(new Uint8Array([...unb64url(RFC_HEADER), ...unb64url(RFC_CIPHERTEXT)]));
  });

  it('uses a fresh salt and server key when none are injected', async () => {
    const a = await encryptPayload(utf8('hi'), RFC_SUB);
    const b = await encryptPayload(utf8('hi'), RFC_SUB);
    expect(b64url(a)).not.toBe(b64url(b));
    expect(new DataView(a.buffer, a.byteOffset).getUint32(16)).toBe(4096);
    expect(a[20]).toBe(65);
  });
});

describe('input validation', () => {
  const enc = (sub: Partial<PushSubscriptionKeys>) => encryptPayload(utf8('x'), { ...RFC_SUB, ...sub });
  it('rejects a bad p256dh by name', async () => {
    await expect(enc({ p256dh: b64url(new Uint8Array(33).fill(2)) })).rejects.toThrow('invalid p256dh');
    await expect(enc({ p256dh: b64url(new Uint8Array(65).fill(5)) })).rejects.toThrow('invalid p256dh');
    await expect(enc({ p256dh: '!!not base64!!' })).rejects.toThrow('invalid p256dh');
  });
  it('rejects a bad auth secret by name', async () => {
    await expect(enc({ auth: '' })).rejects.toThrow('invalid auth secret');
    await expect(enc({ auth: b64url(new Uint8Array(15)) })).rejects.toThrow('invalid auth secret');
    await expect(enc({ auth: '***' })).rejects.toThrow('invalid auth secret');
  });
  it('caps the plaintext at the RFC 8291 section 4 limit of 3993 octets', async () => {
    await expect(encryptPayload(new Uint8Array(3993), RFC_SUB)).resolves.toBeInstanceOf(Uint8Array);
    await expect(encryptPayload(new Uint8Array(3994), RFC_SUB)).rejects.toThrow('3993');
  });
});

describe('VAPID (RFC 8292)', () => {
  it('does not leak key material in errors', async () => {
    const secret = 'SUPERSECRETD';
    for (const bad of [`{"d":"${secret}"`, JSON.stringify({ kty: 'EC', crv: 'P-256', d: secret, x: secret, y: secret })]) {
      const err = await vapidAuthHeader('https://push.example.net/x', { ...env, VAPID_PRIVATE_JWK: bad }, NOW).then(
        () => null,
        (e: Error) => e,
      );
      expect(err).toBeInstanceOf(Error);
      expect(err!.message).not.toContain(secret);
      expect(err!.message).toMatch(/^VAPID_PRIVATE_JWK is not /);
      expect(err!.cause).toBeUndefined();
    }
  });

  it('JWT verifies with the public key and has aud, exp <= 24h and sub', async () => {
    const header = await vapidAuthHeader('https://push.example.net/push/abc?x=1', env, NOW);
    const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(header);
    expect(m).not.toBeNull();
    const [, h, p, s, k] = m!;
    expect(k).toBe(env.VAPID_PUBLIC_KEY);
    expect(JSON.parse(new TextDecoder().decode(unb64url(h)))).toEqual({ typ: 'JWT', alg: 'ES256' });
    const claims = JSON.parse(new TextDecoder().decode(unb64url(p)));
    expect(claims.aud).toBe('https://push.example.net');
    expect(claims.sub).toBe(env.VAPID_SUBJECT);
    expect(claims.exp).toBe(Math.floor(NOW / 1000) + 12 * 3600);
    expect(claims.exp).toBeLessThanOrEqual(Math.floor(NOW / 1000) + 24 * 3600);
    const sig = unb64url(s);
    expect(sig.length).toBe(64);
    const pub = await crypto.subtle.importKey('raw', unb64url(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, sig, utf8(`${h}.${p}`));
    expect(ok).toBe(true);
  });
});

describe('buildPushRequest', () => {
  it('sets TTL, Urgency, Content-Encoding and Authorization', async () => {
    const req = await buildPushRequest(RFC_SUB, { t: 'msg' }, env, NOW, 600);
    expect(req.method).toBe('POST');
    expect(req.url).toBe(RFC_SUB.endpoint);
    expect(req.headers.get('TTL')).toBe('600');
    expect(req.headers.get('Urgency')).toBe('high');
    expect(req.headers.get('Content-Encoding')).toBe('aes128gcm');
    expect(req.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(req.headers.get('Authorization')).toMatch(/^vapid t=.+, k=.+$/);
    const body = new Uint8Array(await req.arrayBuffer());
    expect(body.length).toBeGreaterThan(86 + 16);
  });

  it('defaults TTL to one day', async () => {
    const req = await buildPushRequest(RFC_SUB, {}, env, NOW);
    expect(req.headers.get('TTL')).toBe('86400');
  });
});
