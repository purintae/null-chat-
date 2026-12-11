import { PROFILE_NAME_MAX, USERNAME_BASE_MAX, USERNAME_SUFFIX_LENGTH } from './limits';

export type NameError = 'not_english' | 'length' | 'must_start_letter';

export const USERNAME_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';

const ALLOWED_CHARS = /^[A-Za-z '.-]+$/;
const FIRST_CHAR_LETTER = /^[A-Za-z]/;

/** Trim, collapse internal whitespace, then check the rules in order. */
export function validateProfileName(
  raw: string,
): { ok: true; value: string } | { ok: false; error: NameError } {
  const value = raw.trim().replace(/\s+/g, ' ');
  if (value.length === 0 || value.length > PROFILE_NAME_MAX) {
    return { ok: false, error: 'length' };
  }
  if (!ALLOWED_CHARS.test(value)) {
    return { ok: false, error: 'not_english' };
  }
  if (!FIRST_CHAR_LETTER.test(value)) {
    return { ok: false, error: 'must_start_letter' };
  }
  return { ok: true, value };
}

/**
 * Username base from an already-validated profile name: first word only,
 * lowercased, with `'` and `.` removed, repeated `-` collapsed, edge `-`
 * trimmed, then cut to USERNAME_BASE_MAX.
 */
export function deriveUsernameBase(profileName: string): string {
  const firstWord = profileName.split(' ')[0] ?? '';
  const cleaned = firstWord
    .replace(/['.]/g, '')
    .toLowerCase()
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, USERNAME_BASE_MAX)
    .replace(/-+$/, '');
  return cleaned;
}

/**
 * Random suffix of USERNAME_SUFFIX_LENGTH chars from USERNAME_ALPHABET.
 * Rejection sampling avoids modulo bias: bytes >= 248 (= 8 * 31) are discarded.
 */
export function randomSuffix(): string {
  const limit = 256 - (256 % USERNAME_ALPHABET.length);
  let out = '';
  const buf = new Uint8Array(16);
  while (out.length < USERNAME_SUFFIX_LENGTH) {
    crypto.getRandomValues(buf);
    for (const byte of buf) {
      if (byte < limit && out.length < USERNAME_SUFFIX_LENGTH) {
        out += USERNAME_ALPHABET[byte % USERNAME_ALPHABET.length];
      }
    }
  }
  return out;
}

export function normalizeUsername(input: string): string {
  return input.trim().toLowerCase();
}

/**
 * What a person types or pastes into "add friend": a username, an `@username`,
 * or the "ลิงก์ของฉัน" URL (`…/add/<username>`). Returns the normalized username.
 */
export function usernameFromInput(input: string): string {
  let s = input.trim();
  const at = s.indexOf('/add/');
  if (at !== -1) {
    s = s.slice(at + '/add/'.length).split(/[/?#]/)[0] ?? '';
    try {
      s = decodeURIComponent(s);
    } catch {
      /* keep the raw segment; the format check rejects it */
    }
  }
  if (s.startsWith('@')) s = s.slice(1);
  return normalizeUsername(s);
}

const USERNAME_RE = new RegExp(
  `^[a-z]+(?:-[a-z]+)*-[${USERNAME_ALPHABET}]{6}$`,
);

/**
 * Shape check only (`<first word>-<6-char suffix>`): says nothing about whether
 * the account exists, so it can be shown to the user without an existence oracle.
 */
export function isUsernameFormat(username: string): boolean {
  if (!USERNAME_RE.test(username)) return false;
  const base = username.slice(0, -7);
  return base.length >= 1 && base.length <= 20;
}
