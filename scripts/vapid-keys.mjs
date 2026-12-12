// Generates a VAPID key pair (ECDSA P-256) and prints two dotenv lines, so that
// `node scripts/vapid-keys.mjs > .dev.vars` works. Never commit the output.
const { subtle } = globalThis.crypto;
const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const raw = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
const jwk = await subtle.exportKey('jwk', pair.privateKey);
const b64url = (b) => Buffer.from(b).toString('base64url');
process.stdout.write(`VAPID_PUBLIC_KEY=${b64url(raw)}\nVAPID_PRIVATE_JWK=${JSON.stringify(jwk)}\n`);
