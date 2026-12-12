import { describe, expect, it } from 'vitest';
import { cardLabel, hostOf, siteLine, splitLinks } from '@/client/lib/linkify';

describe('splitLinks', () => {
  it('keeps text without a link as one plain part', () => {
    expect(splitLinks('สวัสดี')).toEqual([{ text: 'สวัสดี', href: null }]);
    expect(splitLinks('')).toEqual([]);
  });
  it('cuts a link out of the text and leaves sentence punctuation outside it', () => {
    const parts = splitLinks('ดูนี่ https://example.com/a. แล้วบอกนะ');
    expect(parts).toEqual([
      { text: 'ดูนี่ ', href: null },
      { text: 'https://example.com/a', href: 'https://example.com/a' },
      { text: '. แล้วบอกนะ', href: null },
    ]);
    expect(parts.map((p) => p.text).join('')).toBe('ดูนี่ https://example.com/a. แล้วบอกนะ');
  });
  it('finds several links, and only http(s) ones', () => {
    const parts = splitLinks('a http://x.io b https://y.io/z javascript:alert(1) ftp://f.io');
    expect(parts.filter((p) => p.href).map((p) => p.href)).toEqual(['http://x.io/', 'https://y.io/z']);
  });
});

describe('card text', () => {
  it('the host drops a leading www', () => {
    expect(hostOf('https://www.Example.com/a?b')).toBe('example.com');
    expect(hostOf('https://th.wikipedia.org/wiki/x')).toBe('th.wikipedia.org');
  });
  it('the site line is siteName, else the host', () => {
    expect(siteLine({ siteName: 'Figma', url: 'https://figma.com/' })).toBe('Figma');
    expect(siteLine({ siteName: null, url: 'https://www.figma.com/x' })).toBe('figma.com');
    expect(siteLine({ siteName: '  ', url: 'https://figma.com/' })).toBe('figma.com');
  });
  it('the link is named by the title, else the host', () => {
    expect(cardLabel({ title: 'หน้าจอแผน 2', url: 'https://figma.com/' })).toBe('หน้าจอแผน 2');
    expect(cardLabel({ title: null, url: 'https://www.figma.com/' })).toBe('figma.com');
  });
});
