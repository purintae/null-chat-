import { describe, expect, it, vi } from 'vitest';
import { fileNameOf, saveFile } from '@/client/lib/saveMedia';

const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' });

describe('saveFile', () => {
  it('shares the file when the browser can share it, without downloading', async () => {
    const share = vi.fn(() => Promise.resolve());
    const download = vi.fn();
    await saveFile({ file, url: '/api/files/a', name: 'a.jpg', nav: { canShare: () => true, share }, download });
    expect(share).toHaveBeenCalledWith({ files: [file] });
    expect(download).not.toHaveBeenCalled();
  });

  it('calls share synchronously, before any await (iOS wants it inside the tap)', () => {
    const share = vi.fn(() => Promise.resolve());
    void saveFile({ file, url: 'u', name: 'a.jpg', nav: { canShare: () => true, share }, download: vi.fn() });
    expect(share).toHaveBeenCalledTimes(1);
  });

  it('downloads when sharing files is not supported', async () => {
    const download = vi.fn();
    await saveFile({ file, url: '/api/files/a', name: 'a.jpg', nav: { canShare: () => false, share: vi.fn() }, download });
    expect(download).toHaveBeenCalledWith('/api/files/a', 'a.jpg');
    await saveFile({ file, url: '/api/files/a', name: 'a.jpg', nav: {}, download });
    expect(download).toHaveBeenCalledTimes(2);
  });

  it('downloads when the file is not ready', async () => {
    const download = vi.fn();
    await saveFile({ file: null, url: 'u', name: 'n', nav: { canShare: () => true, share: vi.fn() }, download });
    expect(download).toHaveBeenCalledWith('u', 'n');
  });

  it('does nothing more when the person closes the share sheet', async () => {
    const download = vi.fn();
    const share = vi.fn(() => Promise.reject(new DOMException('cancelled', 'AbortError')));
    await saveFile({ file, url: 'u', name: 'n', nav: { canShare: () => true, share }, download });
    expect(download).not.toHaveBeenCalled();
  });

  it('downloads when the share is refused for any other reason', async () => {
    const download = vi.fn();
    const share = vi.fn(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
    await saveFile({ file, url: 'u', name: 'n', nav: { canShare: () => true, share }, download });
    expect(download).toHaveBeenCalledWith('u', 'n');
  });
});

describe('fileNameOf', () => {
  it('uses the name, else the id with the extension of the type', () => {
    expect(fileNameOf({ id: 'abc', name: 'cat.png', mime: 'image/png' })).toBe('cat.png');
    expect(fileNameOf({ id: 'abc', name: null, mime: 'video/mp4' })).toBe('abc.mp4');
    expect(fileNameOf({ id: 'abc', name: null, mime: 'image/jpeg' })).toBe('abc.jpg');
    expect(fileNameOf({ id: 'abc', name: null, mime: 'image/x-weird' })).toBe('abc');
  });
});
