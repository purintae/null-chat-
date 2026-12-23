import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { pieces, rowLines, type Piece, type RowLine } from '@/client/lib/search';
import type { LocalMessage } from '@/client/store';
import { Marked } from '@/client/ui/Marked';
import type { Attachment } from '@/shared/files';
import { matches, searchWords } from '@/shared/search';
import { SEARCH_CASES } from '../shared/searchCases';

const hit = (text: string): Piece => ({ text, hit: true });
const rest = (text: string): Piece => ({ text, hit: false });
const joined = (ps: Piece[]) => ps.map((p) => p.text).join('');
const FAMILY = '👨‍👩‍👧';

const file = (name: string, kind: Attachment['kind'] = 'file'): Attachment => ({
  id: name, kind, mime: 'application/pdf', size: 1, name, width: null, height: null, durationMs: null, placeholder: null, hasThumb: false,
});
const card = (title: string) => ({ url: 'https://example.com/a', title, description: null, siteName: null, image: null });
const message = (over: Partial<LocalMessage>): LocalMessage => ({
  id: 'm1', roomId: 'r1', seq: 1, senderId: 'u1', type: 'text', text: null, entities: [], attachmentIds: [], attachments: [],
  replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: 0, editedAt: null, deletedAt: null,
  status: 'sent', ...over,
});
/** Each line as its kind and its words. */
const shown = (lines: RowLine[]) => lines.map((l) => [l.kind, joined(l.pieces)]);

it('every shared case matches the same way as SQL', () => {
  for (const c of SEARCH_CASES) expect(matches(c.message, searchWords(c.q)!), `${c.name}: ${c.q}`).toBe(c.hit);
});

it('a file name is not matched once its sender is gone', () => {
  const m = message({ attachments: [file('รายงาน.pdf')] });
  expect(matches(m, ['รายงาน'])).toBe(true);
  expect(matches({ ...m, filesGone: true }, ['รายงาน'])).toBe(false);
});

it('a hit takes the whole Thai cluster', () => {
  expect(pieces('น้ำท่วม', ['น้'])).toEqual([hit('น้ำ'), rest('ท่วม')]);
  // A hit that starts on a mark takes its consonant too.
  expect(pieces('ที่นี่', ['ี่น'])).toEqual([hit('ที่นี่')]);
});

it('case folds, the words shown stay as written, overlaps merge', () => {
  expect(pieces('Deploy', ['deploy'])).toEqual([hit('Deploy')]);
  expect(pieces('ประชุมที่', ['ประชุม', 'ชุมที่'])).toEqual([hit('ประชุมที่')]);
  expect(pieces('xaaay', ['aa'])).toEqual([rest('x'), hit('aaa'), rest('y')]);
  expect(pieces('abc', ['z'])).toEqual([rest('abc')]);
});

it('joined emoji stay whole', () => {
  expect(pieces(`${FAMILY}รถ`, ['รถ'])).toEqual([rest(FAMILY), hit('รถ')]);
  expect(pieces(`ก${FAMILY}ข`, ['👩'])).toEqual([rest('ก'), hit(FAMILY), rest('ข')]);
  // Both cuts of a snippet fall between emoji, never inside one.
  for (let pad = 0; pad < 8; pad++) {
    const text = `${FAMILY.repeat(30)}${'x'.repeat(pad)}รถ${'y'.repeat(pad)}${FAMILY.repeat(60)}`;
    const line = joined(rowLines(message({ text }), ['รถ'])[0]!.pieces);
    expect(line).toContain('รถ');
    expect(line.startsWith('…') && line.endsWith('…')).toBe(true);
    expect(line.slice(1, -1).replaceAll(FAMILY, '').replace(/[xy]/g, '')).toBe('รถ');
  }
});

it('a hit deep in a long message starts with … and keeps it in reach', () => {
  const text = 'ก'.repeat(1000) + 'ประชุมออออ'.repeat(300);
  expect(text).toHaveLength(4000);
  const [line] = rowLines(message({ text }), ['ประชุม']);
  const all = joined(line!.pieces);
  expect(line!.pieces[0]!.text.startsWith('…')).toBe(true);
  expect(all.endsWith('…')).toBe(true);
  expect(all.length).toBeLessThanOrEqual(200);
  expect(all.indexOf('ประชุม')).toBeGreaterThan(0);
  expect(all.indexOf('ประชุม')).toBeLessThan(60);
});

it('marks piled on one letter do not cut the found word out of its row', () => {
  const text = `ก${'\u0e48'.repeat(300)}`;
  expect(joined(rowLines(message({ text }), ['\u0e48\u0e48'])[0]!.pieces)).toBe(text);
});

describe('row lines', () => {
  it('lines: words first, then the file or title that holds a word not shown yet', () => {
    const both = message({ text: 'ส่งรายงานแล้ว', attachments: [file('รายงาน.pdf')] });
    expect(shown(rowLines(both, ['รายงาน']))).toEqual([['text', 'ส่งรายงานแล้ว']]);
    const split = message({ text: 'ประชุมพรุ่งนี้', attachments: [file('แผน_Q4.pdf')] });
    expect(shown(rowLines(split, ['ประชุม', 'q4']))).toEqual([['text', 'ประชุมพรุ่งนี้'], ['file', 'แผน_Q4.pdf']]);
    expect(rowLines(split, ['ประชุม', 'q4'])[1]!.pieces).toEqual([rest('แผน_'), hit('Q4'), rest('.pdf')]);
    const onlyName = message({ text: 'ดูนี่', attachments: [file('รายงาน.pdf')] });
    expect(shown(rowLines(onlyName, ['รายงาน']))).toEqual([['file', 'รายงาน.pdf']]);
    const broken = message({ text: '  นัดประชุม\n\nพรุ่งนี้\tสิบโมง ' });
    expect(shown(rowLines(broken, ['ประชุม']))).toEqual([['text', 'นัดประชุม พรุ่งนี้ สิบโมง']]);
  });

  it('a link title gets its line after the files', () => {
    const m = message({ text: 'ดู https://example.com/a', attachments: [file('a_plan.pdf')], linkPreview: card('รีวิวกล้อง plan') });
    expect(shown(rowLines(m, ['กล้อง']))).toEqual([['link', 'รีวิวกล้อง plan']]);
    // The file's line already shows the word, so the title adds nothing.
    expect(shown(rowLines(m, ['plan']))).toEqual([['file', 'a_plan.pdf']]);
    expect(shown(rowLines(m, ['plan', 'กล้อง']))).toEqual([['file', 'a_plan.pdf'], ['link', 'รีวิวกล้อง plan']]);
  });

  it('a word the snippet cut off still brings the file that shows it', () => {
    const m = message({ text: `ประชุม ${'ก'.repeat(300)} q4`, attachments: [file('q4.pdf')] });
    expect(rowLines(m, ['ประชุม', 'q4']).map((l) => l.kind)).toEqual(['text', 'file']);
  });

  it('a long name or title is cut to where its word is', () => {
    const deep = `${'ก'.repeat(180)} กล้อง`;
    for (const m of [message({ linkPreview: card(deep) }), message({ attachments: [file(deep)] })]) {
      const [line] = rowLines(m, ['กล้อง']);
      const all = joined(line!.pieces);
      expect(all.startsWith('…')).toBe(true);
      expect(all.indexOf('กล้อง')).toBeGreaterThan(0);
      expect(all.indexOf('กล้อง')).toBeLessThan(60);
      expect(line!.pieces).toContainEqual(hit('กล้อง'));
    }
  });

  it('a word already shown does not hold the cut away from the new one', () => {
    const title = `ประชุม ${'ก'.repeat(150)} q4`;
    const lines = rowLines(message({ text: 'ประชุม', linkPreview: card(title) }), ['ประชุม', 'q4']);
    expect(lines.map((l) => l.kind)).toEqual(['text', 'link']);
    expect(joined(lines[1]!.pieces).indexOf('q4')).toBeGreaterThan(0);
    expect(joined(lines[1]!.pieces).indexOf('q4')).toBeLessThan(60);
    expect(lines[1]!.pieces).toContainEqual(hit('q4'));
  });

  it('a word too far along the text line to be in view still brings its file', () => {
    const text = `ประชุม ${'ก'.repeat(112)} q4`;
    const lines = rowLines(message({ text, attachments: [file('q4.pdf')] }), ['ประชุม', 'q4']);
    expect(shown(lines)).toEqual([['text', text], ['file', 'q4.pdf']]);
  });

  it('no file line for a picture or for files that are gone', () => {
    const picture = message({ text: 'img', attachments: [file('img_1.jpg', 'image')] });
    expect(rowLines(picture, ['img']).map((l) => l.kind)).toEqual(['text']);
    const gone = message({ text: 'รายงาน', attachments: [file('รายงาน_q4.pdf')], filesGone: true });
    expect(rowLines(gone, ['รายงาน', 'q4']).map((l) => l.kind)).toEqual(['text']);
  });
});

it('Marked wraps only the hits, and the words read on as one sentence', () => {
  const html = renderToStaticMarkup(createElement(Marked, { text: 'ไปประชุมกัน', words: ['ประชุม'], on: 'page' }));
  expect(html).toMatch(/^ไป<mark class="[^"]*font-bold[^"]*">ประชุม<\/mark>กัน$/);
});
