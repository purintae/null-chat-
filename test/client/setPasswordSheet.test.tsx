import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * "ได้ username" (Created) and its set-a-password sheet (Figma แผน 3): the sheet opens over the
 * screen, only sets (no "ออกจากระบบเครื่องอื่น", no change), keeps what was typed after an error,
 * and once set closes itself and the screen says so with no way to change it there.
 */
let meState: { username: string; hasPassword: boolean };
const logout = vi.fn(async () => true);
const refreshMe = vi.fn(async () => undefined);
const passwordSet = vi.fn(() => {
  meState = { ...meState, hasPassword: true };
});
const setPassword = vi.fn(async (_p: string, _others: boolean): Promise<null> => null);
vi.mock('@/client/session', () => ({ useSession: () => ({ me: meState, refreshMe, passwordSet, logout }) }));
vi.mock('@/client/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/client/api')>()),
  api: { setPassword: (p: string, o: boolean) => setPassword(p, o) },
}));
vi.mock('@/client/ui/toast', () => ({ toast: vi.fn() }));

const { Created } = await import('@/client/screens/Created');
const { ApiError } = await import('@/client/api');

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
  meState = { username: 'jean-k3x9pq', hasPassword: false };
  logout.mockClear();
  refreshMe.mockClear();
  passwordSet.mockClear();
  setPassword.mockReset();
  setPassword.mockImplementation(async () => null);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const button = (label: string) =>
  Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label) ?? null;
const field = () => document.getElementById('set-password') as HTMLInputElement | null;
const sheet = () => document.querySelector('[data-slot="drawer-content"]');

async function type(value: string) {
  const input = field()!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function press(label: string) {
  await act(async () => button(label)!.click());
  await settle();
}
async function open() {
  await act(async () => root.render(<Created onEnter={() => {}} />));
  await press('ตั้งรหัสผ่านเลย');
}

describe('Created: the set-a-password sheet', () => {
  it('opens over the screen (no page change) with one field and no "ออกจากระบบเครื่องอื่น"', async () => {
    await open();
    expect(sheet()).not.toBeNull();
    expect(document.body.textContent).toContain('บัญชีของคุณพร้อมแล้ว');
    expect(field()).not.toBeNull();
    expect(field()!.type).toBe('password');
    expect(document.body.textContent).not.toContain('ออกจากระบบเครื่องอื่น');
    expect(button('เปลี่ยนรหัสผ่าน')).toBeNull();
  });

  it('too short: the error under the field, nothing sent, the sheet stays', async () => {
    await open();
    await type('abc12');
    await press('ตั้งรหัสผ่าน');
    expect(setPassword).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร');
    expect(field()!.getAttribute('aria-invalid')).toBe('true');
    // Typing again clears it.
    await type('abc123');
    expect(document.body.textContent).not.toContain('รหัสผ่านต้องยาวอย่างน้อย');
  });

  it('a failed save keeps the sheet and what was typed, with the reason under the field', async () => {
    setPassword.mockRejectedValueOnce(new TypeError('offline'));
    await open();
    await type('long-enough-1');
    await press('ตั้งรหัสผ่าน');
    expect(setPassword).toHaveBeenCalledWith('long-enough-1', false);
    expect(document.body.textContent).toContain('เชื่อมต่อไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง');
    expect(field()!.value).toBe('long-enough-1');
    expect(passwordSet).not.toHaveBeenCalled();
  });

  it('too many tries: the server\'s answer is said in words', async () => {
    setPassword.mockRejectedValueOnce(new ApiError(429, 'rate_limited'));
    await open();
    await type('long-enough-1');
    await press('ตั้งรหัสผ่าน');
    expect(document.body.textContent).toContain('ลองบ่อยเกินไป');
  });

  it('set: never logs other devices out, closes, and the screen says so with no button to change it', async () => {
    await open();
    await type('long-enough-1');
    await press('ตั้งรหัสผ่าน');
    expect(setPassword).toHaveBeenCalledWith('long-enough-1', false);
    expect(passwordSet).toHaveBeenCalledTimes(1);
    expect(refreshMe).toHaveBeenCalledTimes(1);
    await settle();
    expect(field()).toBeNull();
    expect(document.body.textContent).toContain('ตั้งรหัสผ่านแล้ว เครื่องหายก็กลับเข้ามาได้');
    expect(button('ตั้งรหัสผ่านเลย')).toBeNull();
    expect(button('เปลี่ยนรหัสผ่าน')).toBeNull();
  });

  it('a failed re-read of Me after the save changes nothing on screen', async () => {
    refreshMe.mockRejectedValueOnce(new Error('offline'));
    await open();
    await type('long-enough-1');
    await press('ตั้งรหัสผ่าน');
    await settle();
    expect(document.body.textContent).toContain('ตั้งรหัสผ่านแล้ว เครื่องหายก็กลับเข้ามาได้');
  });

  it('✕ closes it without saving; opened again it starts empty', async () => {
    await open();
    await type('half-typed');
    await press('ปิด');
    await settle();
    expect(field()).toBeNull();
    expect(setPassword).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('ตั้งรหัสผ่านไว้ด้วย');
    await press('ตั้งรหัสผ่านเลย');
    expect(field()!.value).toBe('');
  });
});

describe('last-way-in logout sheet', () => {
  const closed = vi.fn();
  async function showWarning() {
    closed.mockClear();
    const { LogoutSheet } = await import('@/client/components/LogoutSheet');
    const { ConfirmProvider } = await import('@/client/ui/confirm');
    await act(async () => root.render(<ConfirmProvider><LogoutSheet onClosed={closed} /></ConfirmProvider>));
  }

  it('Back restores the warning in the same sheet, Cancel stays signed in', async () => {
    await showWarning();
    const original = sheet();
    await press('ตั้งรหัสผ่านก่อน');
    expect(field()).not.toBeNull();
    await press('ย้อนกลับ');
    expect(sheet()).toBe(original);
    expect(field()).toBeNull();
    await press('ยกเลิก');
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    expect(logout).not.toHaveBeenCalled();
    expect(setPassword).not.toHaveBeenCalled();
  });

  it('explicit sign-out on the warning needs no second confirmation', async () => {
    await showWarning();
    await press('ออกจากระบบ');
    await vi.waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
    expect(setPassword).not.toHaveBeenCalled();
  });

  it.each(['ยกเลิก', 'ออกจากระบบ'])('asks after a successful retry and respects %s', async (answer) => {
    setPassword.mockRejectedValueOnce(new TypeError('offline'));
    await showWarning();
    await press('ตั้งรหัสผ่านก่อน');
    await type('test-only-1234');
    await press('ตั้งรหัสผ่าน');
    expect(field()?.value).toBe('test-only-1234');
    expect(logout).not.toHaveBeenCalled();
    await press('ตั้งรหัสผ่าน');
    await vi.waitFor(() => expect(document.body.textContent).toContain('ตั้งรหัสผ่านสำเร็จแล้ว'));
    expect(sheet()).toBeNull();
    expect(passwordSet).toHaveBeenCalledTimes(1);
    expect(setPassword).toHaveBeenLastCalledWith('test-only-1234', false);
    expect(logout).not.toHaveBeenCalled();
    await press(answer);
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    expect(logout).toHaveBeenCalledTimes(answer === 'ยกเลิก' ? 0 : 1);
  });
});
