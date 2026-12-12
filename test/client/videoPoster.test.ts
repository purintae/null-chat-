import { expect, it } from 'vitest';
import { isUniformImage } from '@/client/files/video';

const solid = (r: number, g: number, b: number, n = 64): { data: Uint8ClampedArray } => {
  const data = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) data.set([r, g, b, 255], i * 4);
  return { data };
};

it('a white fill is uniform', () => expect(isUniformImage(solid(255, 255, 255))).toBe(true));
it('an all-black frame is uniform', () => expect(isUniformImage(solid(0, 0, 0))).toBe(true));
it('a two-colour image is not uniform', () => {
  const img = solid(255, 255, 255);
  img.data.set([0, 0, 0, 255], 40 * 4);
  expect(isUniformImage(img)).toBe(false);
});
it('slight noise around one colour is still uniform', () => {
  const img = solid(250, 250, 250);
  for (let i = 0; i < 64; i++) img.data[i * 4] = 250 + (i % 3);
  expect(isUniformImage(img)).toBe(true);
});
it('an empty image counts as uniform (nothing was drawn)', () => expect(isUniformImage({ data: new Uint8ClampedArray(0) })).toBe(true));
