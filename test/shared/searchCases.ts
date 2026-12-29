/** One table for both sides: the room's SQL and the client's `matches()` must agree on every case. */
import type { Searchable } from '../../src/shared/search';

const message = (over: Partial<Searchable>): Searchable => ({ text: null, attachments: [], linkPreview: null, ...over });

// Declared apart so they can carry what a stored message has and search must not look at.
const document = { kind: 'file', name: 'ใบเสนอราคา_Q4.pdf' };
const picture = { kind: 'image', name: 'IMG_01.jpg', placeholder: 'data:image/jpeg;base64,abcdabcd' };
const card = { url: 'https://example.com/plan', title: 'รีวิวกล้อง Mirrorless', description: 'ของดี', siteName: 'Shop', image: null };

const thai = message({ text: 'พรุ่งนี้ไปประชุมที่ออฟฟิศสิบโมงนะ' });
const car = message({ text: 'ล้างรถเสร็จแล้ว' });
const deploy = message({ text: 'Deploy ขึ้น Prod แล้ว' });
const marks = message({ text: 'ลด 100% a_b "x" *' });
const file = message({ attachments: [document] });
const image = message({ attachments: [picture] });
const link = message({ text: 'ดูนี่ https://example.com/plan', linkPreview: card });
const accent = message({ text: 'CAFÉ' });

const cases = (name: string, m: Searchable, queries: [q: string, hit: boolean][]) =>
  queries.map(([q, hit]) => ({ name, message: m, q, hit }));

export const SEARCH_CASES: { name: string; message: Searchable; q: string; hit: boolean }[] = [
  ...cases('Thai without spaces', thai, [['ประชุม', true], ['ไป', true], ['ประชุมสาย', false]]),
  ...cases('a two-letter Thai word', car, [['รถ', true]]),
  ...cases('letter case and several words', deploy, [['dEPLOY', true], ['prod deploy', true], ['prod พรุ่งนี้', false]]),
  ...cases('punctuation is plain text', marks, [['100%', true], ['0_', false], ['a_b', true], ['"x"', true], ['* a', true]]),
  ...cases('a document file name', file, [['เสนอราคา', true], ['q4.PDF', true]]),
  ...cases('a picture name and its placeholder', image, [['img', false], ['abcdabcd', false]]),
  ...cases('a link and its card title', link, [['example.com', true], ['กล้อง ดูนี่', true], ['ของดี', false], ['shop', false]]),
  ...cases('only A-Z folds', accent, [['café', false]]),
];
