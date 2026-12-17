import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '@/shared/types';

/**
 * The admin code, the last way in (spec v1 7.1): on the waiting screen as before (D6), and since
 * F13 also on "มีบัญชีอยู่แล้ว" under its two ways, so someone with no device and no password left
 * gets in without asking a device first. The code goes with the username typed above.
 */
const loginCode = vi.fn();
const requestLogin = vi.fn();
const loginPassword = vi.fn();
const pollLogin = vi.fn(async (_id: string, _secret: string) => ({ status: 'pending' }));
vi.mock('@/client/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/client/api')>()),
  api: {
    loginCode: (u: string, c: string) => loginCode(u, c),
    requestLogin: (u: string) => requestLogin(u),
    loginPassword: (u: string, p: string) => loginPassword(u, p),
    pollLogin: (id: string, secret: string) => pollLogin(id, secret),
  },
}));
const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { dismiss: vi.fn() }));
vi.mock('@/client/ui/toast', () => ({ toast: toastMock, failedToast: vi.fn() }));

const { HaveAccount } = await import('@/client/screens/HaveAccount');
const { Waiting } = await import('@/client/screens/Waiting');
const { ApiError } = await import('@/client/api');
const { writeSignin } = await import('@/client/lib/signin');

const USER: Me = { id: 'u1', username: 'jean-k3x9pq', profileName: 'Jean', isAdmin: false, hasPassword: false, avatarId: null };
const FOLD = 'ไม่เหลือเครื่องไหนแล้ว? ใช้โค้ดจาก admin';
const onSignedIn = vi.fn();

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
  sessionStorage.clear();
  for (const f of [loginCode, requestLogin, loginPassword, onSignedIn, toastMock.dismiss]) f.mockReset();
  loginCode.mockImplementation(async () => ({ user: USER }));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const text = (el: Element) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const buttons = () => Array.from(document.querySelectorAll('button'));
const button = (label: string) => buttons().find((b) => text(b) === label || b.getAttribute('aria-label') === label) ?? null;
const codeField = () => document.getElementById('admin-code') as HTMLInputElement;

async function type(id: string, value: string) {
  const input = document.getElementById(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function press(label: string) {
  await act(async () => button(label)!.click());
  await settle();
}
/**
 * Enter in a field, as a browser does it: the keydown, and unless that was prevented, the form's
 * implicit submission, which clicks its first enabled submit button (happy-dom does neither part).
 */
async function enterIn(id: string) {
  const input = document.getElementById(id) as HTMLInputElement;
  input.focus();
  await act(async () => {
    const key = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    if (input.dispatchEvent(key)) input.form!.querySelector<HTMLButtonElement>('button[type="submit"]:not(:disabled)')?.click();
  });
  await settle();
}
async function haveAccount() {
  await act(async () => root.render(<HaveAccount onBack={() => {}} onSignedIn={onSignedIn} onWait={() => {}} />));
}

describe('"มีบัญชีอยู่แล้ว": the admin code under the two ways (F13)', () => {
  it('the fold sits under the two ways, folded', async () => {
    await haveAccount();
    const labels = buttons().filter((b) => !b.closest('[hidden]')).map(text);
    expect(labels.slice(-3)).toEqual(['ขออนุญาตจากเครื่องที่ใช้อยู่', 'ใส่รหัสผ่าน', FOLD]);
    expect(codeField().closest('form')!.hidden).toBe(true);
  });

  it('its words are one item beside the chevron, so a narrow screen breaks them between phrases, never inside a word', async () => {
    await haveAccount();
    const fold = button(FOLD)!;
    expect(fold.children).toHaveLength(2);
    expect(text(fold.children[0]!)).toBe(FOLD);
    expect(fold.children[1]!.tagName.toLowerCase()).toBe('svg');
    // Two phrases: on two lines it reads "ไม่เหลือเครื่องไหนแล้ว?" over "ใช้โค้ดจาก admin".
    expect(Array.from(fold.children[0]!.children, text)).toEqual(['ไม่เหลือเครื่องไหนแล้ว?', 'ใช้โค้ดจาก admin']);
  });

  it('opening it puts focus in the code field', async () => {
    await haveAccount();
    await press(FOLD);
    expect(button(FOLD)!.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement?.id).toBe('admin-code');
  });

  it('signs in with the code and the username typed above, asking no device', async () => {
    await haveAccount();
    await type('signin-username', '@Jean-K3X9PQ');
    await press(FOLD);
    await type('admin-code', ' 48213907 ');
    // Typing the username already dismisses it; what counts is the dismissal after the code is in.
    toastMock.dismiss.mockClear();
    await press('ใช้โค้ด');
    expect(loginCode).toHaveBeenCalledWith('jean-k3x9pq', '48213907');
    expect(onSignedIn).toHaveBeenCalledWith(USER);
    expect(requestLogin).not.toHaveBeenCalled();
    expect(toastMock.dismiss).toHaveBeenCalledWith('signin-failed');
    const [dismissed] = toastMock.dismiss.mock.invocationCallOrder;
    expect(dismissed).toBeGreaterThan(loginCode.mock.invocationCallOrder[0]!);
    expect(dismissed).toBeLessThan(onSignedIn.mock.invocationCallOrder[0]!);
  });

  it('with the code open, Enter in the username field sends the code, never a device request', async () => {
    await haveAccount();
    await type('signin-username', 'jean');
    await press(FOLD);
    await type('admin-code', '48213907');
    await press('ใช้โค้ด');
    expect(document.activeElement?.id).toBe('signin-username');
    await type('signin-username', 'jean-k3x9pq');
    await enterIn('signin-username');
    expect(loginCode).toHaveBeenCalledWith('jean-k3x9pq', '48213907');
    expect(requestLogin).not.toHaveBeenCalled();
    expect(onSignedIn).toHaveBeenCalledWith(USER);
  });

  it('with the code open but empty, Enter in the username field moves on to the code field', async () => {
    await haveAccount();
    await type('signin-username', 'jean-k3x9pq');
    await press(FOLD);
    await enterIn('signin-username');
    expect(document.activeElement?.id).toBe('admin-code');
    expect(requestLogin).not.toHaveBeenCalled();
    expect(loginCode).not.toHaveBeenCalled();
  });

  it('with the code folded, Enter in the username field still asks the device', async () => {
    requestLogin.mockImplementation(async () => ({ requestId: 'r1', pollSecret: 's1', expiresAt: Date.now() + 300_000 }));
    await haveAccount();
    await type('signin-username', 'jean-k3x9pq');
    await enterIn('signin-username');
    expect(requestLogin).toHaveBeenCalledWith('jean-k3x9pq');
    expect(loginCode).not.toHaveBeenCalled();
  });

  it('Enter in the code field sends the code only', async () => {
    await haveAccount();
    await type('signin-username', 'jean-k3x9pq');
    await press(FOLD);
    await type('admin-code', '48213907');
    await enterIn('admin-code');
    expect(loginCode).toHaveBeenCalledTimes(1);
    expect(requestLogin).not.toHaveBeenCalled();
    expect(loginPassword).not.toHaveBeenCalled();
  });

  it('a username that is not a full one: its field says so and takes focus, the code stays', async () => {
    await haveAccount();
    await type('signin-username', 'jean');
    await press(FOLD);
    await type('admin-code', '48213907');
    await press('ใช้โค้ด');
    expect(loginCode).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('ใส่ username เต็ม ๆ เช่น');
    expect(document.activeElement?.id).toBe('signin-username');
    expect(codeField().value).toBe('48213907');
  });

  it('no code: says so under the code field and sends nothing', async () => {
    await haveAccount();
    await type('signin-username', 'jean-k3x9pq');
    await press(FOLD);
    await press('ใช้โค้ด');
    expect(document.body.textContent).toContain('ใส่โค้ดที่ได้จาก admin');
    expect(loginCode).not.toHaveBeenCalled();
  });

  it('a wrong, used or run-out code: says so and keeps the code', async () => {
    loginCode.mockImplementation(async () => {
      throw new ApiError(401, 'invalid');
    });
    await haveAccount();
    await type('signin-username', 'jean-k3x9pq');
    await press(FOLD);
    await type('admin-code', '48213999');
    await press('ใช้โค้ด');
    expect(document.body.textContent).toContain('โค้ดไม่ถูกต้องหรือหมดอายุ');
    expect(codeField().value).toBe('48213999');
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it('still there with the password field open', async () => {
    await haveAccount();
    await press('ใส่รหัสผ่าน');
    expect(document.getElementById('signin-password')).not.toBeNull();
    expect(button(FOLD)).not.toBeNull();
  });
});

describe('the waiting screen keeps its admin code (D6)', () => {
  it('signs in with the username it waits on', async () => {
    writeSignin(sessionStorage, {
      username: 'jean-k3x9pq',
      request: { requestId: 'r1', pollSecret: 's1', expiresAt: Date.now() + 300_000 },
    });
    await act(async () => root.render(<Waiting onSignedIn={onSignedIn} onCancel={() => {}} />));
    await press(FOLD);
    await type('admin-code', '48213907');
    await press('ใช้โค้ด');
    expect(loginCode).toHaveBeenCalledWith('jean-k3x9pq', '48213907');
    expect(onSignedIn).toHaveBeenCalledWith(USER);
  });
});
