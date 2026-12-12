import { describe, expect, it } from 'vitest';
import { fitWithin, isHeic, prepareFile, prepareImage, squareCrop } from '@/client/files/resize';

describe('fitWithin', () => {
  it('keeps aspect and never upscales', () => {
    expect(fitWithin(8064, 6048, 2048)).toEqual({ w: 2048, h: 1536 });
    expect(fitWithin(800, 600, 2048)).toEqual({ w: 800, h: 600 });
  });
  it('fits the long edge for portrait pictures and never returns 0', () => {
    expect(fitWithin(3000, 6000, 2048)).toEqual({ w: 1024, h: 2048 });
    expect(fitWithin(10_000, 10, 24)).toEqual({ w: 24, h: 1 });
  });
});

describe('prepareFile / isHeic', () => {
  it('sends the original bytes as kind file, with no thumb', () => {
    const f = new File(['abc'], 'a.pdf', { type: 'application/pdf' });
    const p = prepareFile(f);
    expect(p).toMatchObject({ kind: 'file', blob: f, thumb: null, placeholder: null, width: null, height: null, durationMs: null, name: 'a.pdf', mime: 'application/pdf' });
  });
  it('falls back to octet-stream for an unknown type', () => {
    expect(prepareFile(new File(['x'], 'x.bin')).mime).toBe('application/octet-stream');
  });
  it('knows HEIC/HEIF by type or extension', () => {
    expect(isHeic(new File(['x'], 'a.bin', { type: 'image/heic' }))).toBe(true);
    expect(isHeic(new File(['x'], 'a.HEIF'))).toBe(true);
    expect(isHeic(new File(['x'], 'IMG_1.heic', { type: '' }))).toBe(true);
    expect(isHeic(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))).toBe(false);
  });
});

describe('prepareImage', () => {
  it('returns null for HEIC so the caller sends it as a file', async () => {
    expect(await prepareImage(new File(['x'], 'a.heic', { type: 'image/heic' }))).toBeNull();
  });
  it('returns null when the browser cannot decode (no createImageBitmap)', async () => {
    expect(await prepareImage(new File(['not an image'], 'a.png', { type: 'image/png' }))).toBeNull();
  });
});

describe('squareCrop', () => {
  it('is null for a blob the browser cannot decode', async () => {
    expect(await squareCrop(new Blob(['not a picture']), { x: 0, y: 0, size: 10 })).toBeNull();
  });
  it('is null for an empty square', async () => {
    expect(await squareCrop(new Blob(['x']), { x: 0, y: 0, size: 0 })).toBeNull();
  });
});
