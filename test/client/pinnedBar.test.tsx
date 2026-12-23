import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { apiMock, byRole, click, event, frames, held, list, msg, nav, openRoom, pinsOf, range, ref, settle, summary, topOf } from './roomHarness';
import type { Attachment } from '@/shared/files';
import { cycleNext, cycleOn, pinChangeText, pinnedByText, pinText, type Cycle } from '@/client/lib/pins';
import type { LocalMessage } from '@/client/store';

const img = { id: 'a', kind: 'image', mime: 'image/jpeg', size: 1, name: null, width: 1, height: 1, durationMs: null, placeholder: null, hasThumb: true } as Attachment;
const local = (over: Partial<LocalMessage>): LocalMessage => ({ ...msg(1), status: 'sent', ...over });

describe('which pin shows', () => {
  const pins = (...ids: string[]) => ids.map((messageId, i) => ({ messageId, seq: i + 1, by: 'me', at: i + 1 }));
  it('starts at the newest and goes round', () => {
    let c = cycleOn(null, pins('a', 'b', 'c'))!;
    const seen = [c.shown];
    for (let i = 0; i < 3; i++) seen.push((c = cycleNext(c, pins('a', 'b', 'c'))).shown);
    expect(seen).toEqual(['c', 'b', 'a', 'c']);
  });
  it('goes to a new pin, stays on the shown one when another goes, and falls back to the newest left', () => {
    const at = (shown: string): Cycle => ({ shown, known: ['a', 'b', 'c'] });
    expect(cycleOn(at('a'), pins('b', 'c', 'd'))!.shown).toBe('d');
    expect(cycleOn(at('a'), pins('a', 'b'))!.shown).toBe('a');
    expect(cycleOn(at('b'), pins('a', 'c'))!.shown).toBe('c');
    expect(cycleOn(at('a'), [])).toBeNull();
    // Nothing changed: the same object, so nothing renders again.
    const same = at('b');
    expect(cycleOn(same, pins('a', 'b', 'c'))).toBe(same);
  });
});

describe('what the bar says', () => {
  it('a message in one line', () => {
    expect(pinText(local({ text: 'ก\n\nข' }))).toBe('ก ข');
    expect(pinText(local({ text: 'x'.repeat(4000) })).length).toBeLessThanOrEqual(121);
    expect(pinText(local({ text: null, attachments: [img, img, img] }))).toBe('รูป 3 รูป');
    expect(pinText(local({ text: null, attachments: [img], filesGone: true }))).toBe('ไฟล์นี้ถูกลบแล้ว');
    expect(pinText(local({ text: 'Caption', attachments: [img], filesGone: true }))).toBe('Caption');
    expect(pinText(undefined)).toBe('กำลังโหลดข้อความ');
  });
  it('who pinned it, and what the friend did', () => {
    expect(pinnedByText('me', 'me', 'Mint', false)).toBe('คุณปักไว้');
    expect(pinnedByText('u2', 'me', 'Mint', false)).toBe('Mint ปักไว้');
    expect(pinnedByText('u2', 'me', 'บัญชีที่ถูกลบ', true)).toBe('บัญชีที่ถูกลบปักไว้');
    const by = (kind: 'pin' | 'swap' | 'unpin') => pinChangeText({ cursor: 1, actor: 'u2', kind }, 'Mint');
    expect([by('pin'), by('swap'), by('unpin')]).toEqual(['Mint ปักหมุดข้อความ', 'Mint เปลี่ยนหมุด', 'Mint เอาหมุดออก']);
  });
});

// ---- in the room ----

const messages = () => range(1, 40).map((s) => msg(s));
const three = () => pinsOf(40, msg(3), [msg(10), 'me'], msg(20));
const bar = () => document.querySelector<HTMLButtonElement>('[data-pinned-bar]');
const announced = () => document.querySelector('[data-pin-news]')!.textContent;
const ringed = () => [...document.querySelectorAll('[data-msg-id]')].filter((el) => el.className.includes('ring-ink ring-offset-2')).map((el) => el.getAttribute('data-msg-id'));
const tap = async () => {
  await click(bar()!);
  await frames();
};

it('no pins: no bar. One pin: no count. Three: "3 จาก 3"', async () => {
  await openRoom(held(messages(), pinsOf(40)));
  expect(bar()).toBeNull();
  await event({ cursor: 41, kind: 'room.pins', pins: [ref(3)], actor: 'u2' });
  expect(bar()!.textContent).toBe('Mint ปักไว้ข้อความ 3');
  expect(bar()!.getAttribute('aria-label')).toBe('ข้อความที่ปักหมุด ข้อความ 3 Mint ปักไว้ ไปที่ข้อความ');
  expect(bar()!.querySelectorAll('svg')).toHaveLength(1);
  await event({ cursor: 42, kind: 'room.pins', pins: [ref(3), ref(10, 'me'), ref(20)], actor: 'u2' });
  expect(bar()!.textContent).toBe('Mint ปักไว้ · 3 จาก 3ข้อความ 20');
  expect(bar()!.getAttribute('aria-label')).toBe('ข้อความที่ปักหมุด 3 จาก 3 ข้อความ 20 Mint ปักไว้ ไปที่ข้อความ');
  expect(bar()!.querySelectorAll('svg, img')).toHaveLength(0);
  expect(bar()!.querySelectorAll('[data-mark]')).toHaveLength(3);
  expect([...bar()!.querySelectorAll('[data-mark]')].map((m) => m.getAttribute('data-mark'))).toEqual(['', '', 'shown']);
});

it('four taps visit 3, 2, 1, 3 and ring each message', async () => {
  await openRoom(held(messages(), three()));
  const visited: unknown[] = [];
  for (let i = 0; i < 4; i++) {
    const shown = bar()!.textContent;
    await tap();
    const [id] = ringed();
    visited.push([shown, id]);
    // In the middle of the list, not under a bar.
    expect(topOf(id!)).toBeGreaterThanOrEqual(0);
    expect(topOf(id!)).toBeLessThan(600);
  }
  expect(visited).toEqual([
    ['Mint ปักไว้ · 3 จาก 3ข้อความ 20', 'r1-m20'],
    ['คุณปักไว้ · 2 จาก 3ข้อความ 10', 'r1-m10'],
    ['Mint ปักไว้ · 1 จาก 3ข้อความ 3', 'r1-m3'],
    ['Mint ปักไว้ · 3 จาก 3ข้อความ 20', 'r1-m20'],
  ]);
  await settle(1_600);
  expect(ringed()).toEqual([]);
  expect(apiMock.history).not.toHaveBeenCalled();
});

it('taps while it is on its way count once', async () => {
  await openRoom(held(messages(), three()));
  await act(async () => {
    for (let i = 0; i < 3; i++) bar()!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  });
  await frames();
  expect(ringed()).toEqual(['r1-m20']);
  expect(bar()!.textContent).toContain('2 จาก 3');
});

it('an older pin is gone to in one request, and a new one shows at once', async () => {
  apiMock.history.mockResolvedValue(range(35, 84).map((s) => msg(s)));
  await openRoom(held(range(101, 140).map((s) => msg(s)), pinsOf(140, msg(60), msg(120))));
  await tap();
  await tap();
  expect(ringed()).toEqual(['r1-m60']);
  expect(apiMock.history.mock.calls).toEqual([['r1', { aroundId: 'r1-m60', limit: 50 }, expect.any(AbortSignal)]]);
  await tap();
  await event({ cursor: 141, kind: 'room.pins', pins: [ref(60), ref(120), ref(130)], actor: 'me' });
  expect(bar()!.textContent).toContain('ข้อความ 130');
});

it("a deleted friend's room keeps its bar, which still goes to the message", async () => {
  await openRoom(held(messages(), three()), {
    summaries: [summary('r1', 40, { canSend: false, peer: { userId: 'u2', username: '', profileName: '', avatarId: null, online: false, roomId: 'r1' } })],
  });
  expect(bar()!.textContent).toBe('บัญชีที่ถูกลบปักไว้ · 3 จาก 3ข้อความ 20');
  await tap();
  expect(ringed()).toEqual(['r1-m20']);
});

it('from the keyboard focus goes to the message; a tap leaves it alone', async () => {
  await openRoom(held(messages(), three()));
  bar()!.focus();
  // happy-dom counts any focus as visible: say which kind of press this is.
  const press = async (keyboard: boolean) => {
    const matches = vi.spyOn(bar()!, 'matches').mockImplementation((s) => s === ':focus-visible' && keyboard);
    await tap();
    matches.mockRestore();
  };
  await press(false);
  expect(ringed()).toEqual(['r1-m20']);
  expect(document.activeElement).toBe(bar());
  await press(true);
  expect(document.activeElement?.getAttribute('data-msg-id')).toBe('r1-m10');
});

it("the bar going away under focus hands it to the room's name, not to the composer", async () => {
  await openRoom(held(messages(), pinsOf(40, msg(3))));
  bar()!.focus();
  await event({ cursor: 41, kind: 'room.pins', pins: [], actor: 'u2' });
  expect(bar()).toBeNull();
  expect(document.activeElement?.tagName).toBe('H1');
  expect(document.activeElement?.textContent).toContain('Mint');
});

it("the friend's live change is announced; mine and what I missed are not", async () => {
  await openRoom(held(messages(), pinsOf(40)));
  expect(announced()).toBe('');
  await event({ cursor: 41, kind: 'room.pins', pins: [ref(3)], actor: 'u2' });
  expect(announced()).toBe('Mint ปักหมุดข้อความ');
  await event({ cursor: 42, kind: 'room.pins', pins: [ref(4)], actor: 'u2' });
  expect(announced()).toBe('Mint เปลี่ยนหมุด');
  await event({ cursor: 43, kind: 'room.pins', pins: [], actor: 'u2' });
  expect(announced()).toBe('Mint เอาหมุดออก');
  // Pinned on my other device.
  await event({ cursor: 44, kind: 'room.pins', pins: [ref(5)], actor: 'me' });
  expect(bar()!.textContent).toContain('ข้อความ 5');
  expect(announced()).toBe('');
  // Catching up after a drop: several events in one frame.
  await event({ cursor: 45, kind: 'room.pins', pins: [], actor: 'u2' }, { cursor: 46, kind: 'room.pins', pins: [ref(6)], actor: 'u2' });
  expect(bar()!.textContent).toContain('ข้อความ 6');
  expect(announced()).toBe('');
});

it('short screen: one line with 3/3', async () => {
  const vv = Object.assign(new EventTarget(), { height: 400, width: 393, offsetTop: 0, offsetLeft: 0, scale: 1 });
  Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
  try {
    await openRoom(held(messages(), three()));
    expect(bar()!.textContent).toBe('ข้อความ 203/3');
    // Who pinned it is still told to a screen reader.
    expect(bar()!.getAttribute('aria-label')).toContain('Mint ปักไว้');
  } finally {
    Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true });
  }
});

it('an edit shows at once, an unsend takes the pin away', async () => {
  await openRoom(held(messages(), pinsOf(40, msg(3), msg(20))));
  await event({ cursor: 41, kind: 'message.edited', id: 'r1-m20', text: 'แก้แล้ว', entities: [], editedAt: 9 });
  expect(bar()!.textContent).toContain('แก้แล้ว');
  await event({ cursor: 42, kind: 'message.deleted', id: 'r1-m20', deletedAt: 9 });
  expect(bar()!.textContent).toBe('Mint ปักไว้ข้อความ 3');
});

it('the bar is no reason to leave the room or to move a reader who is scrolled up', async () => {
  await openRoom(held(messages(), pinsOf(40)));
  list.scrollTop = 500;
  await event({ cursor: 41, kind: 'room.pins', pins: [ref(3)], actor: 'u2' });
  expect(list.scrollTop).toBe(500);
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
  expect(byRole('button', /ข้อความที่ปักหมุด/)).toHaveLength(1);
});

it('a pin visited again keeps its ring for the whole time', async () => {
  await openRoom(held(messages(), pinsOf(40, msg(3))));
  await tap();
  await settle(1_000);
  await tap();
  await settle(1_000);
  expect(ringed()).toEqual(['r1-m3']);
  await settle(600);
  expect(ringed()).toEqual([]);
});
