import { describe, expect, it } from 'vitest';
import { dropEmptyItem, listBreak } from '@/client/lib/listLines';

/** The field after a new line at `|` (or over `[selected]`), with the caret as `|`; null when it is a plain new line. */
function enter(field: string): string | null {
  const start = field.search(/[|[]/);
  const text = field.replace(/[|[\]]/g, '');
  const end = field.includes('[') ? field.indexOf(']') - 1 : start;
  const list = listBreak(text, start, end);
  if (!list) return null;
  if ('clear' in list) return `${text.slice(0, list.clear[0])}|${text.slice(list.clear[1])}`;
  return `${text.slice(0, start)}\n${list.next}|${text.slice(end + list.skip)}`;
}

describe('a new line in a list', () => {
  it.each([
    ['- นม|', '- นม\n- |'],
    ['1. นม|', '1. นม\n2. |'],
    ['1. นม\n2. ไข่|', '1. นม\n2. ไข่\n3. |'],
    ['9. นม|', '9. นม\n10. |'],
    ['- 5 องศา|', '- 5 องศา\n- |'],
    ['ซื้อของ\n- นม|', 'ซื้อของ\n- นม\n- |'],
  ])('starts the next item: %j', (before, after) => {
    expect(enter(before)).toBe(after);
  });

  it('keeps the way the item was typed: no space, more spaces, an indent', () => {
    expect(enter('-นม|')).toBe('-นม\n-|');
    expect(enter('-เนย|')).toBe('-เนย\n-|');
    expect(enter('1.นม|')).toBe('1.นม\n2.|');
    expect(enter('-  นม|')).toBe('-  นม\n-  |');
    expect(enter('  - นม|')).toBe('  - นม\n  - |');
  });

  it('cuts an item in two at the caret, without a second space', () => {
    expect(enter('- นม|ไข่')).toBe('- นม\n- |ไข่');
    expect(enter('- นม| ไข่')).toBe('- นม\n- |ไข่');
    expect(enter('1. นม|ไข่\n2. ชา')).toBe('1. นม\n2. |ไข่\n2. ชา');
  });

  it('replaces what is selected, over lines too', () => {
    expect(enter('- นม[ไข่]')).toBe('- นม\n- |');
    expect(enter('- นม[\n- ไข่\n- ]ชา')).toBe('- นม\n- |ชา');
  });

  it('leaves Thai marks and emoji whole', () => {
    expect(enter('- น้ำ|')).toBe('- น้ำ\n- |');
    expect(enter('- น้ำ👩‍👩‍👧|ที่นี่')).toBe('- น้ำ👩‍👩‍👧\n- |ที่นี่');
  });
});

describe('an empty item', () => {
  it.each([
    ['- นม\n- |', '- นม\n|'],
    ['-นม\n-|', '-นม\n|'],
    ['1. นม\n2. |', '1. นม\n|'],
    ['- นม\n- |\nจบ', '- นม\n|\nจบ'],
  ])('ends the list: %j', (before, after) => {
    expect(enter(before)).toBe(after);
  });

  it.each(['- |', '1. |', 'นม\n- |', '- นม\n2. |', '1. นม\n50. |', '- นม\n\n- |', '- นม\n- |ไข่'])('is only a mark when it is not the next one of the item right before it, or it has words after the caret: %j', (field) => {
    expect(enter(field)).toBeNull();
  });
});

it.each(['|', '\n|', '|\n- นม', '|- นม', '-| นม', 'นม|', '-5 องศา|', '1.5 ล้าน|', '2569. ปี|', '---|', '--นม|', 'a - นม|', '• นม|', '* นม|', '1) นม|', '๑. นม|'])(
  'is a plain new line: %j',
  (field) => {
    expect(enter(field)).toBeNull();
  },
);

describe('what is sent', () => {
  it.each([
    ['- นม\n- ', '- นม'],
    ['- นม\n-', '- นม'],
    ['-นม\n-', '-นม'],
    ['1. นม\n2. ไข่\n3. \n', '1. นม\n2. ไข่'],
  ])('leaves out an empty item at the end: %j', (typed, sent) => {
    expect(dropEmptyItem(typed)).toBe(sent);
  });

  it.each(['', '-', '1.', '- ', 'นม\n-', '- นม\n2.', '1. นม\n20.', '- นม\n\n-', '- นม', '- นม\n- ไข่', '- นม\n- \n- ไข่', 'นม \n'])('keeps the rest as typed: %j', (typed) => {
    expect(dropEmptyItem(typed)).toBe(typed);
  });
});
