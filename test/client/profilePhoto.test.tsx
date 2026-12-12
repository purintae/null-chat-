import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let meState: { profileName: string; avatarId: string | null };
const refreshMe = vi.fn(async () => undefined);
const deleteAvatar = vi.fn(async () => undefined);
const toast = vi.fn();
const setAvatar = vi.fn(async (_b: Blob) => ({ avatarId: 'new1' }));
const squareCrop = vi.fn(async (..._a: unknown[]) => new Blob(['jpeg'], { type: 'image/jpeg' }) as Blob | null);
vi.mock('@/client/files/resize', () => ({ squareCrop: (...a: unknown[]) => squareCrop(...a) }));
vi.mock('@/client/nav/NavProvider', () => ({ useNav: () => ({ back: vi.fn() }) }));
vi.mock('@/client/session', () => ({ useSession: () => ({ me: meState, refreshMe }) }));
vi.mock('@/client/api', () => ({
  ApiError: class ApiError extends Error {},
  api: { deleteAvatar: () => deleteAvatar(), setAvatar: (b: Blob) => setAvatar(b), updateProfile: vi.fn() },
}));
vi.mock('@/client/components/MyLink', () => ({ MyLink: () => null }));
vi.mock('@/client/ui/toast', () => ({ toast: (...a: unknown[]) => toast(...a) }));

const { Profile } = await import('@/client/screens/more/Profile');
const { CropScreen } = await import('@/client/components/CropScreen');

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
  meState = { profileName: 'Jean', avatarId: null };
  refreshMe.mockClear();
  deleteAvatar.mockClear();
  toast.mockClear();
  setAvatar.mockClear();
  squareCrop.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const labels = () => Array.from(host.querySelectorAll('button')).map((b) => b.textContent?.trim());
const button = (label: string) => Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === label)!;

describe('Profile photo buttons', () => {
  it('with no photo: one "เพิ่มรูป"', async () => {
    await act(async () => root.render(<Profile />));
    expect(labels()).toContain('เพิ่มรูป');
    expect(labels()).not.toContain('เปลี่ยนรูป');
    expect(labels()).not.toContain('ลบรูป');
  });

  it('with a photo: "เปลี่ยนรูป" then "ลบรูป"', async () => {
    meState.avatarId = 'av1';
    await act(async () => root.render(<Profile />));
    const l = labels();
    expect(l).not.toContain('เพิ่มรูป');
    expect(l.indexOf('เปลี่ยนรูป')).toBeGreaterThanOrEqual(0);
    expect(l.indexOf('ลบรูป')).toBe(l.indexOf('เปลี่ยนรูป') + 1);
  });

  it('the picker takes images and is hidden', async () => {
    await act(async () => root.render(<Profile />));
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(input.accept).toBe('image/*');
    expect(input.hidden).toBe(true);
  });

  it('"ลบรูป" deletes at once, with no question, and says so', async () => {
    meState.avatarId = 'av1';
    await act(async () => root.render(<Profile />));
    await act(async () => button('ลบรูป').click());
    expect(deleteAvatar).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(toast).toHaveBeenCalledWith('ลบรูปโปรไฟล์แล้ว');
    expect(refreshMe).toHaveBeenCalled();
  });

  it('a failed delete toasts the error and keeps the photo', async () => {
    meState.avatarId = 'av1';
    deleteAvatar.mockRejectedValueOnce(new Error('x'));
    await act(async () => root.render(<Profile />));
    await act(async () => button('ลบรูป').click());
    expect(toast).toHaveBeenCalledWith('เชื่อมต่อไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง');
    expect(labels()).toContain('ลบรูป');
  });
});

/** Picks a file through the hidden input; `decodes` says whether the stand-in Image loads it. */
async function pick(decodes: boolean) {
  class FakeImage {
    naturalWidth = 2000;
    naturalHeight = 1000;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_: string) {
      queueMicrotask(() => (decodes ? this.onload?.() : this.onerror?.()));
    }
  }
  vi.stubGlobal('Image', FakeImage);
  URL.createObjectURL = () => 'blob:pick';
  URL.revokeObjectURL = () => undefined;
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
  });
}
const dlg = () => document.querySelector<HTMLElement>('[role="dialog"]');
const press = (label: string) =>
  act(async () => {
    Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent?.trim() === label)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
  });

describe('Profile photo flow', () => {
  beforeEach(() => {
    // happy-dom has no layout: give the crop area a size, or the circle (and "ใช้รูปนี้") stays off.
    const rect = { width: 393, height: 524, left: 0, top: 0, right: 393, bottom: 524, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(rect);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('an undecodable pick toasts and opens no overlay', async () => {
    await act(async () => root.render(<Profile />));
    await pick(false);
    expect(toast).toHaveBeenCalledWith('เปิดรูปนี้ไม่ได้');
    expect(dlg()).toBeNull();
  });

  it('an upload failure keeps the overlay open and toasts the error', async () => {
    setAvatar.mockRejectedValueOnce(new Error('x'));
    await act(async () => root.render(<Profile />));
    await pick(true);
    expect(dlg()).not.toBeNull();
    await press('ใช้รูปนี้');
    expect(toast).toHaveBeenCalledWith('เชื่อมต่อไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง');
    expect(dlg()).not.toBeNull();
  });

  it('success closes the overlay, toasts, and moves focus to "เปลี่ยนรูป"', async () => {
    refreshMe.mockImplementationOnce(async () => void (meState.avatarId = 'new1'));
    await act(async () => root.render(<Profile />));
    await pick(true);
    await press('ใช้รูปนี้');
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    expect(dlg()).toBeNull();
    expect(toast).toHaveBeenCalledWith('เปลี่ยนรูปโปรไฟล์แล้ว');
    expect(document.activeElement?.textContent?.trim()).toContain('เปลี่ยนรูป');
  });

  it('a failed read-back still shows the new photo, with "ลองใหม่"', async () => {
    refreshMe.mockRejectedValueOnce(new Error('x'));
    await act(async () => root.render(<Profile />));
    await pick(true);
    await press('ใช้รูปนี้');
    expect(labels().some((l) => l?.includes('เปลี่ยนรูป'))).toBe(true);
    const call = toast.mock.calls.find((c) => c[0] === 'บันทึกแล้ว แต่ยังโหลดรูปใหม่ไม่ได้');
    expect(call?.[1]).toMatchObject({ action: { label: 'ลองใหม่' } });
  });

  it('after a delete focus goes to "เพิ่มรูป"', async () => {
    meState.avatarId = 'av1';
    await act(async () => root.render(<Profile />));
    button('ลบรูป').focus();
    await act(async () => button('ลบรูป').click());
    meState.avatarId = null;
    await act(async () => root.render(<Profile />));
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    expect(document.activeElement?.textContent).toContain('เพิ่มรูป');
  });
});

describe('CropScreen', () => {
  const show = (props: Partial<Parameters<typeof CropScreen>[0]> = {}) =>
    act(async () =>
      root.render(<CropScreen url="blob:x" natural={{ w: 2000, h: 1000 }} onCancel={props.onCancel ?? vi.fn()} onConfirm={props.onConfirm ?? (async () => undefined)} />),
    );
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');

  it('is a modal dialog labelled "จัดรูปโปรไฟล์" with focus inside and the page beneath inert', async () => {
    const page = document.createElement('div');
    document.body.append(page);
    await show();
    expect(dialog()?.getAttribute('aria-modal')).toBe('true');
    expect(dialog()?.getAttribute('aria-label')).toBe('จัดรูปโปรไฟล์');
    expect(document.activeElement).toBe(dialog());
    expect(page.inert).toBe(true);
    expect(dialog()?.textContent).toContain('ลากเพื่อเลื่อน ใช้สองนิ้วเพื่อซูม');
    await act(async () => root.unmount());
    expect(page.inert).toBe(false);
    page.remove();
    root = createRoot(host);
  });

  it('Escape cancels', async () => {
    const onCancel = vi.fn();
    await show({ onCancel });
    await act(async () => void dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('an untouched "ใช้รูปนี้" crops the centre square', async () => {
    const onConfirm = vi.fn(async () => undefined);
    const rect = { width: 393, height: 524, left: 0, top: 0, right: 393, bottom: 524, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(rect);
    await show({ onConfirm });
    await act(async () => void dialog()!.querySelectorAll('button')[1]!.click());
    expect(onConfirm).toHaveBeenCalledWith({ x: 500, y: 0, size: 1000 });
    vi.restoreAllMocks();
  });

  it('has exactly two buttons: ยกเลิก and ใช้รูปนี้', async () => {
    await show();
    const names = Array.from(dialog()!.querySelectorAll('button')).map((b) => b.textContent?.trim());
    expect(names).toEqual(['ยกเลิก', 'ใช้รูปนี้']);
  });
});
