import { describe, expect, it } from 'vitest';
import {
  clearCreated,
  CREATED_KEY,
  initialAddUsername,
  installSteps,
  loadCreated,
  PUSH_PROMPT_DISMISSED_KEY,
  pushPromptDismissed,
  dismissPushPrompt,
  saveCreated,
  shouldOfferPush,
  signedInView,
  signedOutView,
  type CreatedFlag,
} from '@/client/lib/onboarding';
import { installSkipped, INSTALL_SKIP_KEY, skipInstall } from '@/client/lib/platform';
import { readSignin } from '@/client/lib/signin';
import { safeStorage } from '@/client/lib/storage';
import type { Route } from '@/client/nav/routes';

const CHATS: Route = { name: 'tab', tab: 'chats' };
const ADD: Route = { name: 'addLink', username: 'jean-k3x9pq' };
const SAFARI = { ios: true, standalone: false };
const APP = { ios: true, standalone: true };
const DESKTOP = { ios: false, standalone: false };

/** A Map-backed Storage, or one that throws on every call (Safari private mode, a full quota). */
function memory(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
}
const broken = {
  getItem: () => {
    throw new Error('denied');
  },
  setItem: () => {
    throw new Error('denied');
  },
  removeItem: () => {
    throw new Error('denied');
  },
};

describe('signedOutView (spec 4.3 B, 6.1, 6.3)', () => {
  it('iPhone Safari, not skipped: the install guide first', () => {
    expect(signedOutView(CHATS, SAFARI, false)).toBe('gate');
    expect(signedOutView({ name: 'tab', tab: 'more' }, SAFARI, false)).toBe('gate');
    expect(signedOutView({ name: 'room', roomId: 'r' }, SAFARI, false)).toBe('gate');
  });
  it('after "ใช้ใน Safari ต่อ", in the app, or on a computer: sign-up', () => {
    expect(signedOutView(CHATS, SAFARI, true)).toBe('start');
    expect(signedOutView(CHATS, APP, false)).toBe('start');
    expect(signedOutView(CHATS, DESKTOP, false)).toBe('start');
  });
  it('/add/:username: the landing only in iPhone Safari before skipping, otherwise the usual order', () => {
    expect(signedOutView(ADD, SAFARI, false)).toBe('addLanding');
    expect(signedOutView(ADD, SAFARI, true)).toBe('start');
    expect(signedOutView(ADD, APP, false)).toBe('start');
    expect(signedOutView(ADD, DESKTOP, false)).toBe('start');
  });
  it('/signin and /signin/wait open as they are, gate or not', () => {
    for (const p of [SAFARI, APP, DESKTOP])
      for (const skipped of [true, false]) {
        expect(signedOutView({ name: 'signin' }, p, skipped)).toBe('signin');
        expect(signedOutView({ name: 'signinWait' }, p, skipped)).toBe('signinWait');
      }
  });
  it('/install is the guide as a page on any device', () => {
    for (const p of [SAFARI, APP, DESKTOP]) expect(signedOutView({ name: 'install' }, p, false)).toBe('installPage');
  });
});

describe('signedInView: the "ได้ username" screen and its password page', () => {
  const password: Route = { name: 'more', page: 'password' };
  it('right after signing up: Created, its password page, then Created again', () => {
    expect(signedInView(true, CHATS)).toBe('created');
    expect(signedInView(true, password)).toBe('password');
    expect(signedInView(true, CHATS)).toBe('created'); // back from the password page
    expect(signedInView(true, ADD)).toBe('created'); // signed up from a link
  });
  it('another more page is not the password page', () => {
    expect(signedInView(true, { name: 'more', page: 'profile' })).toBe('created');
  });
  it('after "เข้าใช้งาน" (or any other sign-in): the shell, the password route included', () => {
    expect(signedInView(false, CHATS)).toBe('shell');
    expect(signedInView(false, password)).toBe('shell');
  });
});

describe('the created flag in sessionStorage', () => {
  it('round-trips, with or without an /add/ link', () => {
    const s = memory();
    expect(loadCreated(s)).toBeNull();
    const flag: CreatedFlag = { addUsername: 'jean-k3x9pq' };
    saveCreated(s, flag);
    expect(loadCreated(s)).toEqual(flag);
    saveCreated(s, { addUsername: null });
    expect(loadCreated(s)).toEqual({ addUsername: null });
    clearCreated(s);
    expect(loadCreated(s)).toBeNull();
  });
  it('reads junk as no link, or as nothing', () => {
    const s = memory();
    s.setItem(CREATED_KEY, '{"addUsername":42}');
    expect(loadCreated(s)).toEqual({ addUsername: null });
    s.setItem(CREATED_KEY, 'not json');
    expect(loadCreated(s)).toBeNull();
    s.setItem(CREATED_KEY, 'null');
    expect(loadCreated(s)).toBeNull();
  });
  it('storage that throws is no flag, and never throws itself', () => {
    expect(loadCreated(broken)).toBeNull();
    expect(() => saveCreated(broken, { addUsername: null })).not.toThrow();
    expect(() => clearCreated(broken)).not.toThrow();
  });
});

describe('initialAddUsername: which /add/ link waits to be sent', () => {
  it('not just signed up: the link in the URL', () => {
    expect(initialAddUsername(null, 'jean-k3x9pq')).toBe('jean-k3x9pq');
    expect(initialAddUsername(null, null)).toBeNull();
  });
  it('just signed up from a link (a reload of Created): that link, whatever the URL', () => {
    expect(initialAddUsername({ addUsername: 'jean-k3x9pq' }, null)).toBe('jean-k3x9pq');
    expect(initialAddUsername({ addUsername: 'jean-k3x9pq' }, 'other-abcdef')).toBe('jean-k3x9pq');
  });
  it('just signed up without one: a link opened later in the tab is not taken (it would go out unasked)', () => {
    expect(initialAddUsername({ addUsername: null }, 'other-abcdef')).toBeNull();
  });
});

describe('safeStorage: storage the browser blocks', () => {
  /** A window whose storage properties throw on read, as with site data blocked (SecurityError). */
  const blocked = Object.defineProperties({}, {
    sessionStorage: { get: () => { throw new DOMException('denied', 'SecurityError'); } },
    localStorage: { get: () => { throw new DOMException('denied', 'SecurityError'); } },
  });

  it('a throwing getter gives a stand-in that keeps nothing, so the screens read a first visit', () => {
    const session = safeStorage('session', blocked);
    const local = safeStorage('local', blocked);
    expect(loadCreated(session)).toBeNull();
    expect(readSignin(session)).toEqual({ username: '', request: null });
    expect(installSkipped(local)).toBe(false);
    expect(() => {
      saveCreated(session, { addUsername: null });
      clearCreated(session);
      skipInstall(local);
    }).not.toThrow();
    expect(installSkipped(local)).toBe(false); // nothing was kept
  });
  it('a working storage is the real one', () => {
    const real = memory();
    expect(safeStorage('local', { localStorage: real })).toBe(real);
    expect(safeStorage('session', globalThis)).toBe(sessionStorage);
  });
});

describe('"ใช้ใน Safari ต่อ" is remembered', () => {
  it('sets the key to 1 and reads it back', () => {
    const s = memory();
    expect(installSkipped(s)).toBe(false);
    skipInstall(s);
    expect(s.getItem(INSTALL_SKIP_KEY)).toBe('1');
    expect(installSkipped(s)).toBe(true);
  });
  it('storage that throws reads as not skipped, and never throws', () => {
    expect(installSkipped(broken)).toBe(false);
    expect(() => skipInstall(broken)).not.toThrow();
  });
});

describe('installSteps (D1)', () => {
  it('Safari: share, add to home screen, open it and sign up', () => {
    expect(installSteps(false, 'new')).toEqual([
      { icon: 'share', text: 'แตะปุ่มแชร์ที่แถบล่างของ Safari' },
      { icon: 'add', text: 'เลือก "เพิ่มไปยังหน้าจอโฮม"' },
      { icon: 'phone', text: 'เปิด Null[Chat] จากหน้าจอโฮม แล้วสมัครในนั้น' },
    ]);
  });
  it('another app\'s browser changes step 1 only', () => {
    const steps = installSteps(true, 'new');
    expect(steps[0]).toEqual({ icon: 'ellipsis', text: 'แตะ ••• แล้วเลือกเปิดใน Safari' });
    expect(steps.slice(1)).toEqual(installSteps(false, 'new').slice(1));
  });
  it('someone with an account signs in in the app instead of signing up', () => {
    expect(installSteps(false, 'existing')[2]!.text).toBe('เปิด Null[Chat] จากหน้าจอโฮม แล้วกด "มีบัญชีอยู่แล้ว"');
    expect(installSteps(false, 'signedIn')[2]!.text).toBe('เปิด Null[Chat] จากหน้าจอโฮม กด "มีบัญชีอยู่แล้ว" แล้วกดอนุญาตจากที่นี่');
    expect(installSteps(false, 'signedIn').slice(0, 2)).toEqual(installSteps(false, 'new').slice(0, 2));
  });
});

describe('the enable-notifications banner', () => {
  it('is offered only where push can be turned on, is off, and was not dismissed', () => {
    expect(shouldOfferPush({ support: 'ok', on: false, dismissed: false })).toBe(true);
    expect(shouldOfferPush({ support: 'ok', on: false, dismissed: true })).toBe(false);
    expect(shouldOfferPush({ support: 'ok', on: true, dismissed: false })).toBe(false);
    for (const support of ['needs-install', 'unsupported', 'denied'] as const)
      expect(shouldOfferPush({ support, on: false, dismissed: false })).toBe(false);
  });

  it('remembers the dismissal in storage, and reads a refusing storage as not dismissed', () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    expect(pushPromptDismissed(storage)).toBe(false);
    dismissPushPrompt(storage);
    expect(mem.get(PUSH_PROMPT_DISMISSED_KEY)).toBe('1');
    expect(pushPromptDismissed(storage)).toBe(true);
    const bad = {
      getItem: () => {
        throw new Error('no');
      },
      setItem: () => {
        throw new Error('no');
      },
    };
    expect(pushPromptDismissed(bad)).toBe(false);
    expect(() => dismissPushPrompt(bad)).not.toThrow();
  });
});
