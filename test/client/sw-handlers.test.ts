import { describe, expect, it } from 'vitest';
import { badgeOf, clickTarget, fallbackNotification, openMessageTarget, sameOriginPath, toNotification } from '@/sw/handlers';

const payload = (over: Record<string, unknown> = {}) => ({
  web_push: 8030,
  notification: { title: 'Mint', body: 'hello there', navigate: '/r/room-1', tag: 'room-1' },
  app_badge: 3,
  data: { kind: 'message.created', roomId: 'room-1', messageId: 'm-1' },
  ...over,
});

describe('toNotification', () => {
  it('keeps tag=roomId, renotify, body and navigate from a declarative payload', () => {
    const n = toNotification(payload());
    expect(n?.title).toBe('Mint');
    expect(n?.options.body).toBe('hello there');
    expect(n?.options.tag).toBe('room-1');
    expect((n?.options as { renotify?: boolean }).renotify).toBe(true);
    expect(n?.options.data).toMatchObject({ navigate: '/r/room-1', roomId: 'room-1', messageId: 'm-1', kind: 'message.created' });
  });

  it.each([null, undefined, 42, 'x', [], {}, { notification: null }, { notification: { title: '' , tag: 't'} }, { notification: { title: 'a' } }])(
    'returns null for junk %#',
    (junk) => expect(toNotification(junk)).toBeNull(),
  );

  it('fallback is a generic Null[Chat] notification that goes home', () => {
    const f = fallbackNotification();
    expect(f.title).toBe('Null[Chat]');
    expect(clickTarget(f.options.data)).toBe('/');
  });
});

describe('badgeOf', () => {
  it('accepts only non-negative integers', () => {
    expect(badgeOf(payload({ app_badge: 0 }))).toBe(0);
    expect(badgeOf(payload({ app_badge: 7 }))).toBe(7);
    for (const bad of [-1, 1.5, NaN, Infinity, '3', null, undefined]) expect(badgeOf(payload({ app_badge: bad }))).toBeNull();
    expect(badgeOf(null)).toBeNull();
    expect(badgeOf('junk')).toBeNull();
  });
});

describe('clickTarget', () => {
  it('only allows same-origin paths', () => {
    expect(clickTarget({ navigate: '/r/abc' })).toBe('/r/abc');
    expect(clickTarget({ navigate: '/activity' })).toBe('/activity');
    expect(clickTarget({ navigate: '/' })).toBe('/');
    for (const bad of ['//evil.com', 'https://evil.com/x', 'javascript:alert(1)', '/\\evil.com', '\\\\evil.com', '/r/a\\b', 'r/abc', '', '/\t/evil.com', '/\n/evil.com', 42, null, undefined, {}]) {
      expect(clickTarget({ navigate: bad })).toBe('/');
    }
    expect(clickTarget(null)).toBe('/');
    expect(clickTarget('/r/a')).toBe('/');
  });
  it('sameOriginPath validates a bare string', () => {
    expect(sameOriginPath('/more/admin')).toBe('/more/admin');
    expect(sameOriginPath('//x')).toBe('/');
  });
});

describe('openMessageTarget', () => {
  it('reads {t:"open", url} and nothing else', () => {
    expect(openMessageTarget({ t: 'open', url: '/r/a' })).toBe('/r/a');
    expect(openMessageTarget({ t: 'open', url: '//evil.com' })).toBe('/');
    expect(openMessageTarget({ t: 'other', url: '/r/a' })).toBeNull();
    expect(openMessageTarget(null)).toBeNull();
    expect(openMessageTarget('x')).toBeNull();
  });
});
