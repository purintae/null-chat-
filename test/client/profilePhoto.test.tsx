import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let meState: { profileName: string; avatarId: string | null };
const refreshMe = vi.fn(async () => undefined);
const deleteAvatar = vi.fn(async () => undefined);
const toast = vi.fn();
vi.mock('@/client/nav/NavProvider', () => ({ useNav: () => ({ back: vi.fn() }) }));
vi.mock('@/client/session', () => ({ useSession: () => ({ me: meState, refreshMe }) }));
vi.mock('@/client/api', () => ({
  ApiError: class ApiError extends Error {},
  api: { deleteAvatar: () => deleteAvatar(), setAvatar: vi.fn(), updateProfile: vi.fn() },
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

  it('has exactly two buttons: ยกเลิก and ใช้รูปนี้', async () => {
    await show();
    const names = Array.from(dialog()!.querySelectorAll('button')).map((b) => b.textContent?.trim());
    expect(names).toEqual(['ยกเลิก', 'ใช้รูปนี้']);
  });
});
