import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

const prepareForSend = vi.fn(async (file: File, _asFile?: boolean) => ({
  file: { kind: 'file', blob: file, thumb: null, placeholder: null, width: null, height: null, durationMs: null, name: file.name, mime: file.type },
  resizeFailed: false,
}));
vi.mock('@/client/files/prepare', () => ({ prepareForSend: (f: File, asFile?: boolean) => prepareForSend(f, asFile) }));
const toast = vi.fn();
vi.mock('@/client/ui/toast', () => ({ toast: (...a: unknown[]) => toast(...a) }));

import { AttachButton, useTray } from '@/client/components/AttachPicker';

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
  prepareForSend.mockClear();
  toast.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const sized = (name: string, type: string, size: number) => {
  const f = new File(['x'], name, { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};

it('a video over 100 MB is refused from its raw size, before anything is prepared', async () => {
  let tray!: ReturnType<typeof useTray>;
  function Probe() {
    tray = useTray();
    return null;
  }
  await act(async () => root.render(<Probe />));
  await act(async () => tray.add([sized('เต็ม.mov', 'video/quicktime', 182_000_000), sized('ว่าง.pdf', 'application/pdf', 0)], false));
  expect(prepareForSend).not.toHaveBeenCalled();
  expect(tray.items).toHaveLength(0);
  expect(toast).toHaveBeenCalledWith('ไฟล์ใหญ่เกิน 100 MB', expect.objectContaining({ description: 'เต็ม.mov (182 MB) ไม่ได้แนบไป' }));
});

it('a picture that will be shrunk is still prepared first (its size may drop under the limit)', async () => {
  let tray!: ReturnType<typeof useTray>;
  function Probe() {
    tray = useTray();
    return null;
  }
  await act(async () => root.render(<Probe />));
  await act(async () => tray.add([sized('big.jpg', 'image/jpeg', 150_000_000)], false));
  expect(prepareForSend).toHaveBeenCalledTimes(1);
});

it('"ไฟล์" picks files as they are (asFile), "รูปและวิดีโอ" does not', async () => {
  const onPick = vi.fn();
  await act(async () => root.render(<AttachButton disabled={false} onPick={onPick} />));
  const inputs = Array.from(host.querySelectorAll('input[type="file"]')) as HTMLInputElement[];
  expect(inputs.map((i) => i.getAttribute('accept'))).toEqual(['image/*,video/*', null, 'image/*']);
  const choose = async (input: HTMLInputElement) => {
    const f = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [f], configurable: true });
    await act(async () => void input.dispatchEvent(new Event('change', { bubbles: true })));
  };
  await choose(inputs[0]!);
  await choose(inputs[1]!);
  await choose(inputs[2]!);
  expect(onPick.mock.calls.map((c) => c[1])).toEqual([false, true, true]);
});
