import { act, useEffect, useRef, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message, RoomEvent, SearchResult } from '@/shared/protocol';
import { apiMock, byRole, choose, click, connect, contentHeight, drop, event, frames, held, list, ME, msg, nav, openMenu, openRoom, pinsOf, range, reads, receive, resized, resizeHeader, ROW, scroller, settle, summary, text, toasts, topOf, VIEW } from './roomHarness';
import { ApiError, type HistoryQuery } from '@/client/api';
import type { Attachment } from '@/shared/files';
import { FORWARDED } from '@/shared/forward';
import { viewerStamp } from '@/client/lib/viewer';
import type { RoomState } from '@/client/store';
import type { RoomSearch } from '@/client/components/room/useRoomSearch';
import { toast } from '@/client/ui/toast';

const { SearchBar } = await import('@/client/components/room/SearchBar');
const { SearchResults } = await import('@/client/components/room/SearchResults');
const { resultPlace, useRoomSearch } = await import('@/client/components/room/useRoomSearch');
/** How often the room's rows are drawn. */
const drawn = vi.hoisted(() => ({ times: 0 }));
vi.mock('@/client/lib/messageActions', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/client/lib/messageActions')>();
  return { ...real, rovingStop: (...args: Parameters<typeof real.rovingStop>) => (drawn.times++, real.rovingStop(...args)) };
});

const id = (seq: number) => `r1-m${seq}`;
const file = (name: string | null, kind: Attachment['kind'] = 'file'): Attachment => ({
  id: `${kind}-${name}`, kind, mime: 'application/pdf', size: 1, name, width: null, height: null, durationMs: null, placeholder: null, hasThumb: false,
});
const card = (title: string) => ({ url: 'https://example.com/a', title, description: null, siteName: null, image: null });
const found = (messages: Message[], more = false): SearchResult => ({ messages, more });
const meeting = (seq: number, over: Partial<Message> = {}) => msg(seq, { text: `ประชุม ${seq}`, ...over });
/** 40 messages, all read. */
const room = (over: Record<number, Partial<Message>> = {}) => held(range(1, 40).map((s) => msg(s, over[s])));

/** The room's own box: the tab under it has a header as well. */
const roomBox = () => scroller()!.parentElement!;
const title = () => roomBox().querySelector('header h1');
const openButton = () => byRole('button', 'ค้นหาในแชท')[0];
const field = () => document.querySelector<HTMLInputElement>('[role="search"] input')!;
const panel = () => document.querySelector<HTMLElement>('[data-search-results]');
const rowsShown = () => [...(panel()?.querySelectorAll<HTMLElement>('li button') ?? [])];
const labels = () => rowsShown().map((el) => el.getAttribute('aria-label'));
const said = () => document.querySelector('[role="search"] [role="status"]')!.textContent;
const marked = () => [...(panel()?.querySelectorAll('mark') ?? [])].map((el) => el.textContent);
const asked = () => apiMock.search.mock.calls.map(([, q, before]) => (before === undefined ? q : [q, before]));

const openSearch = () => click(openButton()!);
/** Puts `value` in the field as the browser does after a key; `composing`: an IME still holds it. */
const type = (value: string, composing = false) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value);
    field().dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: composing }));
  });
const press = (key: string, init: KeyboardEventInit = {}) =>
  act(async () => void field().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })));
const searchFor = async (q: string) => {
  await type(q);
  await settle(300);
};
/** From now on a search answers only when it is told to, each request in turn; like fetch, it ends when it is given up. */
function hang() {
  const waiting: { ok(r: SearchResult): void; fail(e: Error): void }[] = [];
  apiMock.search.mockImplementation(
    (_r, _q, _b, signal) =>
      new Promise((ok, fail) => {
        waiting.push({ ok, fail });
        signal.addEventListener('abort', () => fail(signal.reason as Error));
      }),
  );
  return {
    answer: (turn: number, r: SearchResult) => act(async () => waiting[turn]!.ok(r)),
    refuse: (turn: number) => act(async () => waiting[turn]!.fail(new ApiError(503, 'unavailable'))),
  };
}
const online = (on: boolean) => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(on);
  return act(async () => void window.dispatchEvent(new Event(on ? 'online' : 'offline')));
};
const edited = (cursor: number, seq: number, words: string): RoomEvent => ({ cursor, kind: 'message.edited', id: id(seq), text: words, entities: [], editedAt: cursor });
const deleted = (cursor: number, seq: number): RoomEvent => ({ cursor, kind: 'message.deleted', id: id(seq), deletedAt: cursor });

/** The results' own list, laid out: a row 60 px, a 600 px window on them. */
const RESULT = 60;
let resultsTop = 0;
/** What a keyboard covers of the results: their padding. */
let under = 0;
const isPanel = (el: Element) => el.hasAttribute('data-search-results');
const spies: { mockRestore(): void }[] = [];
/** Over the harness's own layout, which knows the room's list only. */
function layOut(name: 'scrollTop' | 'scrollHeight' | 'clientHeight', get: () => number) {
  const had = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)!;
  Object.defineProperty(HTMLElement.prototype, name, {
    configurable: true,
    get(this: HTMLElement) {
      return isPanel(this) ? get() : (had.get!.call(this) as number);
    },
    ...(had.set && {
      set(this: HTMLElement, v: number) {
        if (isPanel(this)) resultsTop = v;
        else had.set!.call(this, v);
      },
    }),
  });
  spies.push({ mockRestore: () => Object.defineProperty(HTMLElement.prototype, name, had) });
}
beforeEach(() => {
  resultsTop = 0;
  layOut('scrollTop', () => resultsTop);
  layOut('scrollHeight', () => Math.max(VIEW, rowsShown().length * RESULT));
  layOut('clientHeight', () => VIEW);
  under = 0;
  const boxes = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
  const boxOf = boxes.getMockImplementation()!;
  boxes.mockImplementation(function (this: HTMLElement) {
    const i = rowsShown().indexOf(this);
    if (i < 0) return boxOf.call(this);
    const top = i * RESULT - resultsTop;
    return { top, bottom: top + RESULT, height: RESULT } as DOMRect;
  });
  const styleOf = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const style = styleOf(el, pseudo);
    return isPanel(el) ? new Proxy(style, { get: (t, p) => (p === 'paddingTop' ? '0px' : p === 'paddingBottom' ? `${under}px` : Reflect.get(t, p, t)) }) : style;
  });
});
// Before the harness takes its own away.
afterEach(() => {
  while (spies.length) spies.pop()!.mockRestore();
  vi.restoreAllMocks();
});
const scrollResults = (top: number) =>
  act(async () => {
    resultsTop = top;
    panel()!.dispatchEvent(new Event('scroll'));
  });
const toEnd = () => scrollResults(rowsShown().length * RESULT - VIEW);

// ---- opening ----

describe('opening', () => {
  it('the button is there once the room is ready, closed rooms too, and not before', async () => {
    await openRoom(room(), { connecting: true });
    expect(scroller()!.querySelector('[data-msg-id]')).not.toBeNull();
    expect(openButton()).toBeUndefined();
    await receive({ t: 'events', roomId: 'r1', events: [] });
    expect(openButton()).toBeDefined();
  });

  it('a closed room has it as well', async () => {
    await openRoom(room(), { summaries: [summary('r1', 40, { canSend: false })] });
    expect(openButton()).toBeDefined();
  });

  it('an empty room has not', async () => {
    await openRoom(held([], undefined, 1));
    expect(text()).toContain('ยังไม่มีข้อความ ทักทายกันได้เลย');
    expect(openButton()).toBeUndefined();
  });

  it('a tap opens the field with the focus already in it', async () => {
    await openRoom(room());
    let focused: Element | null = null;
    // iOS brings the keyboard up only for a focus in the tap itself.
    act(() => {
      openButton()!.click();
      focused = document.activeElement;
    });
    expect(focused).toBe(field());
    expect(field().value).toBe('');
    // In place of the title row.
    expect(title()).toBeNull();
    expect(byRole('button', 'กลับ')).toEqual([]);
    expect(byRole('button', 'ปิดค้นหา')[0]!.textContent).toBe('ยกเลิก');
  });
});

// ---- asking ----

describe('asking', () => {
  it('300 ms after the last key, or at once on Enter; one request per wait', async () => {
    await openRoom(room());
    await openSearch();
    await type('ปร');
    await settle(200);
    await type('ประ');
    await settle(299);
    expect(asked()).toEqual([]);
    await settle(1);
    expect(asked()).toEqual(['ประ']);
    expect(apiMock.search.mock.calls[0]).toEqual(['r1', 'ประ', undefined, expect.any(AbortSignal)]);

    await type('ประชุม');
    await press('Enter');
    expect(asked()).toEqual(['ประ', 'ประชุม']);
    // Neither the wait that was going on nor a second Enter asks again.
    await press('Enter');
    await settle(1_000);
    expect(asked()).toHaveLength(2);
    // The same words again are the same search.
    await searchFor('ประชุม ');
    expect(asked()).toHaveLength(2);
  });

  it('words a keyboard is still composing are searched for too; the Enter that ends them is no submit', async () => {
    await openRoom(room());
    await openSearch();
    // Android's keyboards compose every word: nothing says that one is done but the pause after it.
    await type('かい', true);
    await settle(300);
    expect(asked()).toEqual(['かい']);

    const touch = vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(5);
    await type('かいぎ', true);
    await press('Enter', { isComposing: true });
    await act(async () => void field().dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
    // Safari sends that Enter after the end.
    await press('Enter', { keyCode: 229 });
    expect(asked()).toHaveLength(1);
    expect(document.activeElement).toBe(field());
    touch.mockRestore();
    await settle(300);
    expect(asked()).toEqual(['かい', 'かいぎ']);
  });

  it("Enter closes a phone's keyboard; with a mouse the focus stays in the field", async () => {
    await openRoom(room());
    await openSearch();
    await type('ประชุม');
    await press('Enter');
    expect(document.activeElement).toBe(field());
    const touch = vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(5);
    await press('Enter');
    expect(document.activeElement).not.toBe(field());
    touch.mockRestore();
  });

  it('an older answer never replaces a newer one', async () => {
    await openRoom(room());
    await openSearch();
    // This one does not hear that it was given up.
    const answers: ((r: SearchResult) => void)[] = [];
    apiMock.search.mockImplementation(() => new Promise((ok) => answers.push(ok)));
    await searchFor('ประ');
    await searchFor('ประชุม');
    expect(apiMock.search.mock.calls.map(([, , , signal]) => signal.aborted)).toEqual([true, false]);
    await act(async () => answers[1]!(found([meeting(7)])));
    await act(async () => answers[0]!(found([msg(8, { text: 'ประตู' })])));
    expect(marked()).toEqual(['ประชุม']);
    expect(rowsShown()).toHaveLength(1);
  });

  it('short, first load, none, failed with retry', async () => {
    await openRoom(room());
    await openSearch();
    expect(panel()!.textContent).toBe('พิมพ์อย่างน้อย 2 ตัวอักษร');
    await type(' ป ');
    await settle();
    expect(panel()!.textContent).toBe('พิมพ์อย่างน้อย 2 ตัวอักษร');
    expect(asked()).toEqual([]);

    const search = hang();
    await searchFor('ประ');
    expect(panel()!.textContent).toBe('');
    expect(panel()!.querySelector('svg')!.getAttribute('class')).toContain('animate-spin');
    await search.answer(0, found([meeting(9), msg(8, { text: 'ประตู' })]));
    expect(marked()).toEqual(['ประ', 'ประ']);

    // The rows stay, with the words they were found by, until the next answer is here.
    await searchFor('ประชุม');
    expect(rowsShown()).toHaveLength(2);
    expect(marked()).toEqual(['ประ', 'ประ']);
    await search.answer(1, found([]));
    expect(panel()!.textContent).toBe('ไม่พบข้อความที่ตรงกับ “ประชุม”');

    await searchFor('ประชุมใหญ่');
    await search.refuse(2);
    expect(panel()!.textContent).toBe('ค้นหาไม่สำเร็จลองใหม่');
    await click(byRole('button', 'ลองใหม่')[0]!);
    await search.answer(3, found([meeting(9, { text: 'ประชุมใหญ่' })]));
    expect(asked()).toEqual(['ประ', 'ประชุม', 'ประชุมใหญ่', 'ประชุมใหญ่']);
    expect(marked()).toEqual(['ประชุมใหญ่']);
    // The rows of the words before are no answer to words whose search failed.
    await searchFor('ประชุมเล็ก');
    await search.refuse(4);
    expect(panel()!.textContent).toBe('ค้นหาไม่สำเร็จลองใหม่');
  });

  it('ลองใหม่ takes itself away, not the place: the field for a key, the list for a tap', async () => {
    await openRoom(room());
    await openSearch();
    apiMock.search.mockRejectedValue(new ApiError(503, 'unavailable'));
    const failed = async () => {
      await settle(300);
      return byRole('button', 'ลองใหม่')[0]!;
    };
    await type('ประชุม');
    const button = await failed();
    button.focus(); // happy-dom counts any focus as a visible one
    await click(button);
    expect(document.activeElement).toBe(field());

    // The field would bring the phone's keyboard up.
    const again = await failed();
    again.focus();
    vi.spyOn(again, 'matches').mockReturnValue(false);
    await click(again);
    expect(document.activeElement).toBe(panel());
    expect(panel()!.getAttribute('tabindex')).toBe('-1'); // happy-dom focuses anything
    expect(asked()).toHaveLength(3);
  });

  it('one that never answers counts as failed after 10 s', async () => {
    await openRoom(room());
    await openSearch();
    hang();
    await searchFor('ประชุม');
    await settle(9_900);
    expect(panel()!.textContent).toBe('');
    await settle(200);
    expect(panel()!.textContent).toBe('ค้นหาไม่สำเร็จลองใหม่');
    // Typing on asks anew.
    apiMock.search.mockResolvedValue(found([meeting(9)]));
    await searchFor('ประชุ');
    expect(rowsShown()).toHaveLength(1);
  });

  it('a long or many-line paste is cut at 100 and searched', async () => {
    await openRoom(room());
    await openSearch();
    await type('ก'.repeat(400));
    await settle(300);
    expect(asked()).toEqual(['ก'.repeat(100)]);
    expect(field().value).toHaveLength(100);

    // The browser's own paste would join the lines into one word.
    await type('');
    const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    // As in a browser, where it does not go through the element's `value`: React is told only by an input event.
    Object.defineProperty(field(), 'setRangeText', {
      value(this: HTMLInputElement, words: string, start: number, end: number) {
        native.call(this, this.value.slice(0, start) + words + this.value.slice(end));
      },
    });
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    Object.assign(paste, { clipboardData: { getData: () => 'ประชุม\r\nโดเมน\n' } });
    await act(async () => void field().dispatchEvent(paste));
    await settle(300);
    expect(paste.defaultPrevented).toBe(true);
    expect(asked().at(-1)).toBe('ประชุม โดเมน');
    // All of it away again in one step: the field is as it was before the paste, and so is the search.
    await type('');
    expect(panel()!.textContent).toBe('พิมพ์อย่างน้อย 2 ตัวอักษร');

    // Not in the middle of an emoji: half of one is found nowhere.
    await type(`${'ก'.repeat(99)}👍`);
    await settle(300);
    expect(asked().at(-1)).toBe('ก'.repeat(99));
    expect(text()).not.toContain('ค้นหาไม่สำเร็จ');
  });

  it('✕ empties the field and leaves the focus in it', async () => {
    apiMock.search.mockResolvedValue(found([meeting(9)]));
    await openRoom(room());
    await openSearch();
    expect(byRole('button', 'ล้างคำค้นหา')).toEqual([]);
    await searchFor('ประชุม');
    await click(byRole('button', 'ล้างคำค้นหา')[0]!);
    expect([field().value, document.activeElement === field(), rowsShown().length]).toEqual(['', true, 0]);
  });
});

// ---- the rows ----

describe('the rows', () => {
  it('rows: who, when, where it matched', async () => {
    const all = [
      meeting(9, { senderId: 'me', text: 'เลื่อนประชุมได้ไหม' }),
      meeting(8, { type: 'attachment', text: 'รูปประชุม', attachments: [file(null, 'image')] }),
      meeting(7, { type: 'attachment', text: null, attachments: [file('รายงานประชุม.pdf')] }),
      meeting(6, { text: 'ดูนี่ https://example.com/a', linkPreview: card('สรุปประชุม') }),
      meeting(5, { type: 'attachment', text: 'คลิปประชุม', attachments: [file(null, 'video')] }),
    ];
    apiMock.search.mockResolvedValue(found(all));
    await openRoom(room({ 6: all[3]! }));
    await openSearch();
    await searchFor('ประชุม');
    const when = (m: Message) => viewerStamp(m.createdAt, Date.now());
    expect(labels()).toEqual([
      `คุณ ${when(all[0]!)} เลื่อนประชุมได้ไหม`,
      `Mint ${when(all[1]!)} รูป รูปประชุม`,
      `Mint ${when(all[2]!)} ไฟล์ รายงานประชุม.pdf`,
      `Mint ${when(all[3]!)} ลิงก์ สรุปประชุม`,
      `Mint ${when(all[4]!)} วิดีโอ คลิปประชุม`,
    ]);
    expect(rowsShown().map((el) => el.querySelectorAll('svg').length)).toEqual([0, 1, 1, 1, 1]);
    expect(rowsShown()[0]!.querySelector('time')!.textContent).toBe(when(all[0]!));
    expect(marked()).toEqual(Array(5).fill('ประชุม'));
  });

  it("a deleted account: its name, its words, and not the names of the files it sent itself", async () => {
    const gone = { userId: 'u2', username: '', profileName: '', avatarId: null, online: false, roomId: 'r1' };
    const pdf = (seq: number, over: Partial<Message> = {}) => meeting(seq, { type: 'attachment', attachments: [file('รายงานประชุม.pdf')], ...over });
    // An answer of a server that does not know yet that the account is gone.
    apiMock.search.mockResolvedValue(found([pdf(9, { text: 'ประชุมเช้า' }), pdf(8, { text: null }), pdf(7, { text: null, flags: FORWARDED })]));
    await openRoom(room(), { summaries: [summary('r1', 40, { canSend: false, peer: gone })] });
    await openSearch();
    await searchFor('ประชุม');
    expect(labels().map((l) => l!.replace(/ \d.*\d\d:\d\d/, ''))).toEqual(['บัญชีที่ถูกลบ ไฟล์ ประชุมเช้า', 'บัญชีที่ถูกลบ ไฟล์ รายงานประชุม.pdf']);
  });

  it('scrolling to the end loads the next 50', async () => {
    const all = range(1, 70).map((s) => meeting(s)).reverse();
    apiMock.search.mockImplementation(async (_r, _q, before = Infinity) => {
      const rest = all.filter((m) => m.seq < before);
      return found(rest.slice(0, 50), rest.length > 50);
    });
    await openRoom(room());
    await openSearch();
    await searchFor('ประชุม');
    await settle(1_000);
    expect(rowsShown()).toHaveLength(50);
    expect(said()).toBe('พบมากกว่า 50 ข้อความ');
    // The last one the server sent is unsent: the next page still starts below it.
    await event(deleted(41, 21));
    expect(rowsShown()).toHaveLength(49);
    await scrollResults(100);
    expect(asked()).toHaveLength(1);
    await act(async () => {
      for (const up of [3, 2, 1]) {
        resultsTop = 49 * RESULT - VIEW - up;
        panel()!.dispatchEvent(new Event('scroll'));
      }
    });
    await settle(1_000);
    expect(asked()).toEqual(['ประชุม', ['ประชุม', 21]]);
    expect(rowsShown()).toHaveLength(69);
    expect(new Set(labels()).size).toBe(69);
    expect(said()).toBe('พบ 69 ข้อความ');
    await toEnd();
    await settle();
    expect(asked()).toHaveLength(2);
  });

  it('a next page that fails keeps the rows, and is asked for again by the button', async () => {
    const all = range(1, 60).map((s) => meeting(s)).reverse();
    apiMock.search.mockResolvedValueOnce(found(all.slice(0, 50), true)).mockRejectedValueOnce(new ApiError(503, 'unavailable'));
    await openRoom(room());
    await openSearch();
    await searchFor('ประชุม');
    await toEnd();
    await settle();
    expect(rowsShown()).toHaveLength(50);
    expect(panel()!.textContent).toContain('ค้นหาไม่สำเร็จ');
    // Not again by itself.
    await toEnd();
    await settle();
    expect(asked()).toHaveLength(2);
    apiMock.search.mockResolvedValue(found(all.slice(50)));
    await click(byRole('button', 'ลองใหม่')[0]!);
    await settle(50);
    expect(rowsShown()).toHaveLength(60);
    expect(asked().at(-1)).toEqual(['ประชุม', 11]);
    expect(panel()!.textContent).not.toContain('ค้นหาไม่สำเร็จ');
  });

  it('a next page that failed is asked for again by itself once the network is back', async () => {
    const all = range(1, 60).map((s) => meeting(s)).reverse();
    apiMock.search.mockResolvedValueOnce(found(all.slice(0, 50), true)).mockRejectedValueOnce(new ApiError(503, 'unavailable')).mockResolvedValue(found(all.slice(50)));
    await openRoom(room());
    await openSearch();
    await searchFor('ประชุม');
    await toEnd();
    await online(false);
    await online(true);
    await settle(50);
    expect(rowsShown()).toHaveLength(60);
  });

  it('rows that went away until the end shows make room for the next ones', async () => {
    const all = range(1, 60).map((s) => meeting(s)).reverse();
    apiMock.search.mockResolvedValueOnce(found(all.slice(0, 50), true)).mockResolvedValue(found(all.slice(50)));
    await openRoom(room());
    await openSearch();
    await searchFor('ประชุม');
    await event(...range(14, 60).map((s) => deleted(27 + s, s)));
    await settle(50);
    expect(asked()).toEqual(['ประชุม', ['ประชุม', 11]]);
    expect(rowsShown()).toHaveLength(13);
  });

  it('an unsend takes the row away at once, an edit or a card changes it or takes it away', async () => {
    const with4 = meeting(4, { text: 'ดู https://example.com/a', linkPreview: card('สรุปประชุม') });
    apiMock.search.mockResolvedValue(found([meeting(50), meeting(9), meeting(8), meeting(7), with4]));
    await openRoom(room({ 4: with4 }));
    await openSearch();
    await searchFor('ประชุม');
    expect(rowsShown()).toHaveLength(5);
    // One that is loaded in the room, one that is not.
    await event(deleted(41, 9));
    await event(deleted(42, 50));
    expect(rowsShown()).toHaveLength(3);
    await event(edited(43, 8, 'เลื่อนประชุมเป็นบ่าย'));
    expect(labels()[0]).toContain('เลื่อนประชุมเป็นบ่าย');
    await event(edited(44, 8, 'ยกเลิก'));
    expect(rowsShown()).toHaveLength(2);
    await event({ cursor: 45, kind: 'message.preview', id: id(4), preview: null });
    expect(rowsShown()).toHaveLength(1);
    // The words are back in it: so is the row. What was unsent never is.
    await event(edited(46, 8, 'ประชุมตามเดิม'));
    expect(labels().map((l) => l!.split(' ').at(-1))).toEqual(['ประชุมตามเดิม', '7']);
  });

  it('an answer that comes later than an unsend or an edit does not bring the old words back', async () => {
    await openRoom(room());
    await openSearch();
    const search = hang();
    await searchFor('ประชุม');
    await event(deleted(41, 9), edited(42, 50, 'เลื่อนไปก่อน'));
    await search.answer(0, found([meeting(50), meeting(9), meeting(7)]));
    expect(labels()).toHaveLength(1);
    expect(panel()!.textContent).toContain('ประชุม 7');
  });

  it('a new search starts at the top of the list', async () => {
    apiMock.search.mockResolvedValue(found(range(1, 40).map((s) => meeting(s)).reverse()));
    await openRoom(room());
    await openSearch();
    await searchFor('ประ');
    await scrollResults(500);
    await type('ประชุม');
    expect(resultsTop).toBe(500);
    await settle(300);
    expect(resultsTop).toBe(0);
  });

  it("the header's edge follows the results while they are over the room", async () => {
    apiMock.search.mockResolvedValue(found(range(1, 40).map((s) => meeting(s)).reverse()));
    await openRoom(room());
    const atTop = () => roomBox().hasAttribute('data-scroll-top');
    expect(atTop()).toBe(false);
    await openSearch();
    expect(atTop()).toBe(true);
    await searchFor('ประชุม');
    await scrollResults(80);
    expect(atTop()).toBe(false);
    await scrollResults(0);
    await click(byRole('button', 'ปิดค้นหา')[0]!);
    expect(atTop()).toBe(false);
  });
});

// ---- the connection ----

describe('the connection', () => {
  const OFFLINE = 'ออฟไลน์อยู่ ค้นหาได้เมื่อกลับมาออนไลน์';

  it('offline: says so, asks nothing, then searches what is typed on reconnect', async () => {
    apiMock.search.mockResolvedValue(found([meeting(9)]));
    await openRoom(room());
    await online(false);
    await openSearch();
    expect(panel()!.textContent).toBe(OFFLINE);
    await searchFor('ประชุม');
    await press('Enter');
    expect(panel()!.textContent).toBe(OFFLINE);
    expect(asked()).toEqual([]);
    await online(true);
    await settle(300);
    expect(asked()).toEqual(['ประชุม']);
    expect(rowsShown()).toHaveLength(1);

    // Offline again: what was found can still be read, and is not asked for twice.
    await online(false);
    expect(panel()!.textContent).toContain(OFFLINE);
    expect(rowsShown()).toHaveLength(1);
    await online(true);
    await settle();
    expect(asked()).toHaveLength(1);
  });

  it('a request that is on its way when the network goes is made again, and is no failure', async () => {
    await openRoom(room());
    await openSearch();
    const search = hang();
    await searchFor('ประชุม');
    await online(false);
    expect(panel()!.textContent).toBe(OFFLINE);
    await online(true);
    await settle(300);
    await search.answer(1, found([meeting(9)]));
    expect(rowsShown()).toHaveLength(1);
  });

  it('a socket on its way back changes nothing: the search does not use it', async () => {
    await openRoom(room());
    await drop();
    await openSearch();
    const search = hang();
    await searchFor('ประชุม');
    expect(panel()!.querySelector('svg')!.getAttribute('class')).toContain('animate-spin');
    await search.answer(0, found([meeting(9)]));
    expect(rowsShown()).toHaveLength(1);
  });
});

// ---- the room under it ----

describe('the room under it', () => {
  const composer = () => document.querySelector<HTMLTextAreaElement>('#composer')!;
  const cancel = () => click(byRole('button', 'ปิดค้นหา')[0]!);
  const write = (words: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(composer(), words);
      composer().dispatchEvent(new Event('input', { bubbles: true }));
    });

  it('cancel puts the room back where it was, draft and reply included', async () => {
    apiMock.search.mockResolvedValue(found([meeting(9)]));
    await openRoom(room());
    await openMenu(id(20));
    await choose('ตอบกลับ');
    await write('ร่างไว้');
    await act(async () => {
      scroller()!.scrollTop = 400;
      scroller()!.dispatchEvent(new Event('scroll'));
    });
    const top = topOf(id(12));
    await openSearch();
    await searchFor('ประชุม');
    await cancel();
    expect(field()).toBeNull();
    expect(panel()).toBeNull();
    expect(title()!.textContent).toBe('Mint');
    expect(topOf(id(12))).toBe(top);
    expect(composer().value).toBe('ร่างไว้');
    expect(document.querySelector('#composer-context')!.textContent).toContain('ข้อความ 20');

    // It begins anew.
    await openSearch();
    expect(field().value).toBe('');
    expect(panel()!.textContent).toBe('พิมพ์อย่างน้อย 2 ตัวอักษร');
  });

  const covers = ['the search', 'a picture'].flatMap((cover) => [false, true].flatMap((anchoring) => [[41], [41, 42]].map((news) => ({ cover, anchoring, news }))));
  it.each(covers)('what comes under $cover takes the line of what is new with it, and not the row being read ($news, list anchored by the browser: $anchoring)', async ({ cover, anchoring, news }) => {
    list.anchoring = anchoring;
    const viewer = () => document.querySelector('[aria-label="ดูรูปและวิดีโอ"]');
    const picture = { type: 'attachment' as const, attachments: [{ ...file(null, 'image'), id: 'pic', mime: 'image/jpeg', hasThumb: true }], attachmentIds: ['pic'] };
    const state = room({ 24: picture });
    // Opened with everything after 10 unread, and read down to 25: the line stays where it was, above.
    await openRoom({ ...state, members: { ...state.members, me: { lastReadSeq: 10, lastDeliveredSeq: 40 } } });
    const lineAt = () => document.querySelector('#unread-divider')!.closest('li')!.nextElementSibling!.querySelector('[data-msg-id]')!.getAttribute('data-msg-id');
    expect(lineAt()).toBe(id(11));
    await act(async () => {
      scroller()!.scrollTop = 1_000;
      scroller()!.dispatchEvent(new Event('scroll'));
    });
    const top = topOf(id(25));

    if (cover === 'the search') await openSearch();
    else await click(document.querySelector('[data-attachment-id="pic"]')!);
    await settle(50);
    // The first moves the line, and the second takes the place anew.
    for (const seq of news) await event({ cursor: seq, kind: 'message.created', message: msg(seq) });
    if (cover === 'the search') await cancel();
    else {
      await click(viewer()!.querySelector('[aria-label="ปิด"]')!);
      await settle(700);
    }
    expect([panel(), viewer()]).toEqual([null, null]);
    expect(lineAt()).toBe(id(41));
    expect(topOf(id(25))).toBe(top);
  });

  it('a search that is closed asks nothing more', async () => {
    await openRoom(room());
    await openSearch();
    await type('ประชุม');
    await cancel();
    await settle();
    expect(asked()).toEqual([]);
    await openSearch();
    hang();
    await searchFor('ประชุม');
    await cancel();
    expect(apiMock.search.mock.calls[0]![3].aborted).toBe(true);
  });

  it('the room under the list is covered: nothing is read, the pinned bar is hidden', async () => {
    await openRoom({ ...held(range(1, 40).map((s) => msg(s)), pinsOf(40, msg(3))) });
    const pinned = () => document.querySelector('[data-pinned-bar]');
    expect(pinned()).not.toBeNull();
    await openSearch();
    expect(pinned()).toBeNull();
    expect(composer().closest('[inert]')).not.toBeNull();
    expect(scroller()!.closest('[inert]')).not.toBeNull();
    // Nor does a file dropped on it join a composer nobody sees.
    const drag = Object.assign(new Event('dragenter', { bubbles: true }), { dataTransfer: { types: ['Files'] } });
    await act(async () => void panel()!.dispatchEvent(drag));
    expect(text()).not.toContain('วางไฟล์');
    const before = reads().length;
    const top = list.scrollTop;
    await event({ cursor: 41, kind: 'message.created', message: msg(41) });
    await settle();
    expect(reads()).toHaveLength(before);
    expect(list.scrollTop).toBe(top);
    await cancel();
    await settle();
    expect(pinned()).not.toBeNull();
    expect(composer().closest('[inert]')).toBeNull();
    // What came meanwhile is under a line of its own, as after a picture.
    expect(document.querySelector('#unread-divider')).not.toBeNull();
  });

  it('at the end, a keyboard that goes after the search leaves the reader held to the end', async () => {
    const vv = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 });
    vi.stubGlobal('visualViewport', vv);
    /** The keyboard covers `px`, and the list has as much more room under its last message. */
    const keyboard = (px: number) =>
      act(async () => {
        list.heightOf = (row) => (row.id === `msg-${id(40)}` ? ROW + px : ROW);
        vv.height = window.innerHeight - px;
        vv.dispatchEvent(new Event('resize'));
      });
    await openRoom(room());
    const end = () => contentHeight() - VIEW;
    expect(list.scrollTop).toBe(end());
    await openSearch();
    await keyboard(300);
    await cancel();
    await keyboard(0);
    expect(list.scrollTop).toBe(end());
    // Still held there: the next thing that takes room from below does not hide the last message.
    await keyboard(40);
    expect(list.scrollTop).toBe(end());
  });

  it('typing does not draw the messages under the list again; what happens to them does', async () => {
    await openRoom(room());
    await openSearch();
    const before = drawn.times;
    await searchFor('ประชุม');
    await searchFor('ประชุมใหญ่');
    expect(drawn.times).toBe(before);
    await event(edited(41, 39, 'แก้แล้ว'));
    expect(drawn.times).toBeGreaterThan(before);
    expect(document.querySelector(`[data-msg-id="${id(39)}"]`)!.textContent).toContain('แก้แล้ว');
  });

  it('the room loaded again closes it', async () => {
    apiMock.search.mockResolvedValue(found([meeting(9)]));
    apiMock.history.mockResolvedValue(range(1, 40).map((s) => msg(s)));
    await openRoom(room());
    await openSearch();
    await searchFor('ประชุม');
    await receive({ t: 'reset', roomId: 'r1' });
    await settle();
    expect(field()).toBeNull();
    expect(panel()).toBeNull();
    expect(openButton()).toBeDefined();
  });

  it('a message asked for from the activity list closes it: the room shows', async () => {
    await openRoom(room());
    await openSearch();
    await act(async () => nav.replace({ name: 'room', roomId: 'r1', messageId: id(5) }));
    await settle();
    expect(panel()).toBeNull();
  });
});

// ---- going to a result ----

describe('going to a result', () => {
  const FAILED = 'ไปที่ข้อความนี้ไม่สำเร็จ ลองอีกครั้ง';
  const NEWEST = 5_000;
  /** What the server's room holds: messages 1 to `NEWEST`, these ones other than plain words of Mint's. */
  let special: Record<number, Partial<Message>> = {};
  const at = (seq: number) => msg(seq, special[seq]);
  const answer = async (_: string, q: HistoryQuery): Promise<Message[]> => {
    if (q.aroundId !== undefined) {
      const seq = Number(q.aroundId.slice('r1-m'.length));
      return range(Math.max(1, seq - 25), Math.min(NEWEST, seq + 24)).map(at);
    }
    const before = q.before ?? NEWEST + 1;
    return range(q.from ?? Math.max(1, before - 50), q.from === undefined ? before - 1 : Math.min(NEWEST, q.from + 49)).map(at);
  };
  /** From now on history answers only when it is told to, each request in turn. */
  function hold() {
    const waiting: { go(): void; fail(error: Error): void }[] = [];
    apiMock.history.mockImplementation((r, q) => new Promise((ok, fail) => waiting.push({ go: () => ok(answer(r, q)), fail })));
    return {
      release: () => act(async () => waiting.shift()!.go()),
      refuse: (error: Error) => act(async () => waiting.shift()!.fail(error)),
    };
  }
  beforeEach(() => {
    special = {};
    apiMock.history.mockImplementation(answer);
  });

  /** Opens the room (its last 60 messages are here), and searches it: these messages have the word, newest first. */
  async function searched(seqs: number[], opts: { more?: boolean; over?: Record<number, Partial<Message>> } & Parameters<typeof openRoom>[1] = {}) {
    for (const seq of seqs) special[seq] = { text: `ประชุม ${seq}`, ...opts.over?.[seq] };
    apiMock.search.mockResolvedValue(found(seqs.map(at), opts.more));
    await openRoom(held(range(4_941, NEWEST).map(at)), opts);
    await openSearch();
    await searchFor('ประชุม');
  }
  const bubble = (seq: number) => document.querySelector<HTMLElement>(`[data-msg-id="${id(seq)}"]`)!;
  const marks = () => [...scroller()!.querySelectorAll('mark')].map((el) => `${el.closest('[data-msg-id]')!.getAttribute('data-msg-id')}: ${el.textContent}`);
  const ringed = () => [...document.querySelectorAll('[data-msg-id]')].filter((el) => el.className.includes('ring-ink ring-offset-2')).map((el) => el.getAttribute('data-msg-id'));
  const MIDDLE = (VIEW - ROW) / 2;
  const older = () => byRole('button', 'ผลก่อนหน้า เก่ากว่า')[0] as HTMLButtonElement;
  const newer = () => byRole('button', 'ผลถัดไป ใหม่กว่า')[0] as HTMLButtonElement;
  /** The place among the results, while the room shows one of them. */
  const count = () => (older() ? older().previousElementSibling!.textContent : null);
  const latest = () => byRole('button', /^ไปข้อความล่าสุด/)[0];
  const cancel = () => byRole('button', 'ปิดค้นหา')[0]!;
  const composer = () => document.querySelector<HTMLTextAreaElement>('#composer')!;
  const viewer = () => document.querySelector<HTMLElement>('[aria-label="ดูรูปและวิดีโอ"]');
  /** A press of the row or button at hand with a finger: happy-dom counts any focus as a visible one. */
  const tap = async (el: HTMLElement) => {
    el.focus();
    const seen = vi.spyOn(el, 'matches').mockImplementation((s) => s !== ':focus-visible' && HTMLElement.prototype.matches.call(el, s));
    await click(el);
    seen.mockRestore();
    await frames();
  };
  const go = async (row: number) => tap(rowsShown()[row]!);
  /** A key where the focus is, or on the page. */
  const key = async (name: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init });
    await act(async () => void (document.activeElement ?? document.body).dispatchEvent(e));
    // As the browser does with a button that has the focus.
    if (name === 'Enter' && !e.defaultPrevented && document.activeElement instanceof HTMLButtonElement) await click(document.activeElement);
    await frames();
  };
  const back = async () => {
    await act(async () => history.back());
    await settle(700);
  };
  const scrollRoom = (top: number) =>
    act(async () => {
      scroller()!.scrollTop = top;
      scroller()!.dispatchEvent(new Event('scroll'));
    });
  const send = async (words: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(composer(), words);
      composer().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => void composer().closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await settle(50);
  };

  it('a row goes to its message: the list closes when it is there, not before', async () => {
    // The mark makes the bubble taller: the middle is that of the bubble with it.
    list.heightOf = (row) => (row.querySelector('mark') ? 90 : ROW);
    await searched([4_990, 1_200, 900]);
    const load = hold();
    expect(document.activeElement).toBe(field());
    await click(rowsShown()[1]!);
    expect(rowsShown().map((el) => el.getAttribute('aria-busy'))).toEqual([null, 'true', null]);
    await click(rowsShown()[1]!);
    await click(rowsShown()[2]!);
    expect(apiMock.history.mock.calls).toEqual([['r1', { aroundId: id(1_200), limit: 50 }, expect.any(AbortSignal)]]);
    expect([rowsShown().length, count()]).toEqual([3, null]);

    await load.release();
    // The first time the room is drawn again, before any frame.
    expect(panel()).toBeNull();
    expect(topOf(id(1_200))).toBe((VIEW - 90) / 2);
    expect(marks()).toEqual([`${id(1_200)}: ประชุม`]);
    expect(count()).toBe('2/3');
    expect(document.activeElement).not.toBe(field());
    await frames();
    expect(topOf(id(1_200))).toBe((VIEW - 90) / 2);
    expect(ringed()).toEqual([id(1_200)]);
    // The words are marked for as long as the reader is there, the ring only for a moment.
    await settle(5_000);
    expect([ringed(), marks()]).toEqual([[], [`${id(1_200)}: ประชุม`]]);
    expect(apiMock.history).toHaveBeenCalledTimes(1);
    expect(toasts()).toEqual([]);
  });

  it('a result that is loaded is gone to at once, wherever the room stood before', async () => {
    await searched([4_990, 4_960]);
    await click(cancel());
    await scrollRoom(100);
    await openSearch();
    await searchFor('ประชุม');
    await click(rowsShown()[1]!);
    // At once, before any frame, and it stays.
    expect([panel(), topOf(id(4_960)), count()]).toEqual([null, MIDDLE, '2/2']);
    await frames();
    expect(topOf(id(4_960))).toBe(MIDDLE);
    expect(marks()).toEqual([`${id(4_960)}: ประชุม`]);
    expect([apiMock.history.mock.calls.length, latest()]).toEqual([0, undefined]);
    // The same one again, from the list.
    await scrollRoom(100);
    await act(async () => field().focus());
    await go(1);
    expect([panel(), topOf(id(4_960)), count()]).toEqual([null, MIDDLE, '2/2']);
  });

  it.each([
    ['of the latest messages', [4_980, 4_970]],
    ['of an older stretch', [1_210, 1_200]],
  ])('a step to a loaded message %s is there at once, before any frame', async (_, seqs) => {
    await searched(seqs);
    await go(1);
    await click(newer());
    expect([count(), topOf(id(seqs[0]!))]).toEqual(['1/2', MIDDLE]);
    await click(older());
    expect([count(), topOf(id(seqs[1]!))]).toEqual(['2/2', MIDDLE]);

    // A held key steps faster than a visit is over: the one before does not take the list back.
    await frames();
    let due: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => due.push(run));
    const frame = () => act(async () => due.splice(0).forEach((run) => run(0)));
    await click(newer());
    await frame();
    await click(older());
    await frame();
    expect(topOf(id(seqs[1]!))).toBe(MIDDLE);
    await frame();
    expect([topOf(id(seqs[1]!)), ringed()]).toEqual([MIDDLE, [id(seqs[1]!)]]);
  });

  it('a message taller than the screen shows from its top, or the found word when that is further down', async () => {
    let tall = 1_200;
    list.heightOf = (row) => (row.id === `msg-${id(tall)}` ? (tall === 1_200 ? 3_000 : 700) : ROW);
    /** How far down in its bubble the word is. */
    let down = 100;
    const layout = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
    const boxOf = layout.getMockImplementation()!;
    layout.mockImplementation(function (this: HTMLElement) {
      const row = this.tagName === 'MARK' && this.closest('[id^="msg-"]');
      if (!row) return boxOf.call(this);
      const top = row.getBoundingClientRect().top + down;
      return { top, bottom: top + 20, height: 20 } as DOMRect;
    });
    await searched([4_990, 1_200]);
    await go(1);
    expect(topOf(id(1_200))).toBe(0);
    const again = async (at: number) => {
      down = at;
      await tap(newer());
      await tap(older());
      return topOf(id(1_200));
    };
    const word = (VIEW - 20) / 2;
    expect(await again(2_000)).toBe(word - 2_000);
    // Over the composer, whose top is at 550: under "ไปข้อความล่าสุด" (498 to 542), and just clear of it.
    expect(await again(490)).toBe(word - 490);
    expect(await again(477)).toBe(0);
    // And in the fade of the header.
    expect(await again(10)).toBe(word - 10);

    // Near the end of the room there is no such button, and still the fade of the composer, from 522 on.
    special[4_995] = { text: 'ประชุม 4995' };
    apiMock.search.mockResolvedValue(found([at(4_995), at(4_990)]));
    tall = 4_995;
    down = 495;
    await act(async () => field().focus());
    await searchFor('ประชุม 499');
    await go(0);
    expect([latest(), topOf(id(4_995))]).toEqual([undefined, 0]);
    down = 510;
    await act(async () => field().focus());
    await go(0);
    expect(topOf(id(4_995))).toBe(word - 510);
  });

  it('the words are marked in every part of the message, and its links lead where they did', async () => {
    const words = 'Domain ใหม่ https://example.com/domain?q=DOMAIN แล้ว domain เก่า';
    apiMock.search.mockResolvedValue(found([msg(4_980, { text: words })]));
    await openRoom(held(range(4_941, NEWEST).map((s) => msg(s, s === 4_980 ? { text: words } : { text: 'domain อื่น' }))));
    await openSearch();
    await searchFor('DOMAIN');
    await go(0);
    expect(marks()).toEqual(['Domain', 'domain', 'DOMAIN', 'domain'].map((w) => `${id(4_980)}: ${w}`));
    expect(bubble(4_980).querySelector('a')!.getAttribute('href')).toBe('https://example.com/domain?q=DOMAIN');
    expect(bubble(4_980).textContent).toContain(words);
  });

  it("a result found by its file's name or its link's title is marked there", async () => {
    const over = {
      1_200: { type: 'attachment' as const, text: null, attachments: [{ ...file('รายงานประชุม.pdf'), id: 'pdf' }], attachmentIds: ['pdf'] },
      900: { text: 'ดูนี่ https://example.com/a', linkPreview: { ...card('สรุปประชุมใหญ่'), description: 'ประชุมเมื่อวาน' } },
    };
    await searched([4_990, 1_200, 900], { over });
    await go(1);
    expect([count(), marks()]).toEqual(['2/3', [`${id(1_200)}: ประชุม`]]);
    await tap(older());
    expect([count(), marks()]).toEqual(['3/3', [`${id(900)}: ประชุม`]]);
    await tap(cancel());
    expect(marks()).toEqual([]);
  });

  it('˄ goes older, ˅ newer, across the page of 50', async () => {
    const all = range(4_901, 4_970).reverse();
    for (const seq of all) special[seq] = { text: `ประชุม ${seq}` };
    const pages = async (_r: string, _q: string, before = Infinity) => {
      const rest = all.filter((s) => s < before).map(at);
      return found(rest.slice(0, 50), rest.length > 50);
    };
    // All but the very last of them are loaded in the room.
    await openRoom(held(range(4_902, NEWEST).map(at)));
    await openSearch();
    apiMock.search.mockResolvedValue(found(all.slice(0, 12).map(at)));
    await searchFor('ประชุม');
    await go(2);
    expect(count()).toBe('3/12');
    await tap(older());
    expect([count(), topOf(id(4_967)), marks()]).toEqual(['4/12', MIDDLE, [`${id(4_967)}: ประชุม`]]);
    await settle(1_000);
    expect(said()).toBe('ผลที่ 4 จาก 12');
    for (let i = 0; i < 3; i++) await tap(newer());
    expect([count(), newer().disabled, older().disabled]).toEqual(['1/12', true, false]);

    // The last of the page: the next one is loaded first, once.
    apiMock.search.mockImplementation(pages);
    await act(async () => field().focus());
    await searchFor('ประชุ');
    await go(49);
    expect([count(), older().disabled]).toEqual(['50/50+', false]);
    await settle(1_000);
    expect(said()).toBe('ผลที่ 50 จากมากกว่า 50');
    let more!: () => void;
    apiMock.search.mockImplementation((r, q, before) => new Promise((ok) => (more = () => ok(pages(r, q, before)))));
    const asks = asked().length;
    await tap(older());
    expect(older().closest('[aria-busy="true"]')).not.toBeNull();
    await tap(older());
    await act(async () => more());
    await frames();
    expect(asked().slice(asks)).toEqual([['ประชุ', 4_921]]);
    expect([count(), topOf(id(4_920)), marks()]).toEqual(['51/70', MIDDLE, [`${id(4_920)}: ประชุ`]]);
    expect(older().closest('[aria-busy="true"]')).toBeNull();
    // ˄ ends at the last of all, which is the only one that the room had to load.
    for (let i = 0; i < 19; i++) await tap(older());
    expect([count(), older().disabled, newer().disabled]).toEqual(['70/70', true, false]);
    expect([topOf(id(4_901)), apiMock.history.mock.calls.length]).toEqual([MIDDLE, 1]);
  });

  it('˄ at the end of a page that does not come says so, and can be pressed again', async () => {
    await searched(range(4_951, 4_990).reverse(), { more: true });
    apiMock.search.mockRejectedValue(new ApiError(503, 'unavailable'));
    await go(39);
    await tap(older());
    expect([toasts(), count(), topOf(id(4_951))]).toEqual([[FAILED], '40/40+', MIDDLE]);
    special[1_200] = { text: 'ประชุม 1200' };
    apiMock.search.mockResolvedValue(found([at(1_200)]));
    await tap(older());
    expect([count(), topOf(id(1_200))]).toEqual(['41/41', MIDDLE]);
    await settle(1_000);
    expect(toasts()).toEqual([]);
  });

  it('an arrow with nothing left to go to hands the focus to the other one', async () => {
    await searched([4_990, 4_980]);
    await go(0);
    older().focus();
    await key('Enter');
    expect([count(), older().disabled, document.activeElement === newer()]).toEqual(['2/2', true, true]);
    await key('Enter');
    expect([count(), newer().disabled, document.activeElement === older()]).toEqual(['1/2', true, true]);
  });

  it('the field brings the list back where it was, with the visited row marked', async () => {
    await searched(range(4_951, 4_990).reverse());
    await scrollResults(500);
    await go(10);
    expect(panel()).toBeNull();
    resultsTop = 0; // a list that is there anew
    await act(async () => field().focus());
    expect([rowsShown().length, resultsTop]).toEqual([40, 500]);
    expect(rowsShown().filter((el) => el.getAttribute('aria-current') === 'true')).toEqual([rowsShown()[10]]);
    // The header's edge is that of the list as it stands.
    expect(roomBox().hasAttribute('data-scroll-top')).toBe(false);

    // On from there, and back: a step does not move the list.
    await go(10);
    await tap(older());
    resultsTop = 0;
    await act(async () => field().focus());
    expect(resultsTop).toBe(500);
    expect(rowsShown().findIndex((el) => el.getAttribute('aria-current') === 'true')).toBe(11);
    // Other words begin at the top.
    await searchFor('ประชุ');
    expect(resultsTop).toBe(0);
  });

  it('the list that comes back shows the visited row, scrolled no further than that takes', async () => {
    await searched(range(4_951, 4_990).reverse());
    await go(3);
    const list = async () => {
      await act(async () => field().focus());
      const row = rowsShown().find((el) => el.getAttribute('aria-current') === 'true')!;
      return [rowsShown().indexOf(row), resultsTop];
    };
    for (let i = 0; i < 20; i++) await tap(older());
    // Row 23, from 1,380 to 1,440: its end at the end of what shows.
    expect(await list()).toEqual([23, 1_440 - VIEW]);
    // A keyboard that comes with the field takes 300 px of that, and the row stays in what is left.
    under = 300;
    await resized(panel()!);
    expect(resultsTop).toBe(1_440 - VIEW + 300);
    // Not once the reader has scrolled.
    await scrollResults(700);
    under = 350;
    await resized(panel()!);
    expect(resultsTop).toBe(700);
    under = 0;

    // Above: clear of the header's fade.
    await scrollResults(1_500);
    await go(30);
    for (let i = 0; i < 20; i++) await tap(newer());
    expect(await list()).toEqual([10, 600 - 28]);
    // One that shows leaves the list where it was.
    await go(11);
    expect(await list()).toEqual([11, 600 - 28]);
  });

  it('new words leave the list at its top, also when the keyboard goes', async () => {
    await searched([4_970, 4_960]);
    await go(1);
    // Back with the visited row in view, the list at its very top.
    await act(async () => field().focus());
    // It is a result of the next words too, further down than the screen.
    apiMock.search.mockResolvedValue(found(range(4_941, 4_990).reverse().map((seq) => meeting(seq))));
    await searchFor('ประชุ');
    const visited = () => rowsShown().findIndex((el) => el.getAttribute('aria-current') === 'true');
    expect([rowsShown().length, visited(), resultsTop]).toEqual([50, 30, 0]);
    await resized(panel()!);
    expect(resultsTop).toBe(0);
  });

  it('the field gives up a step that is on its way', async () => {
    await searched([4_990, 1_200]);
    await go(0);
    const load = hold();
    await tap(older());
    expect(older().closest('[aria-busy="true"]')).not.toBeNull();
    await act(async () => field().focus());
    expect(rowsShown().map((el) => el.getAttribute('aria-busy'))).toEqual([null, null]);
    await load.release();
    await frames();
    expect([rowsShown().length, latest(), toasts()]).toEqual([2, undefined, []]);
    // So do other words for a row that was tapped.
    await go(1);
    await searchFor('ประชุ');
    await load.release();
    await frames();
    expect([rowsShown().length, toasts()]).toEqual([2, []]);
  });

  it('cancel after a visit stays at the message; before one, where it was', async () => {
    await searched([4_990, 1_200]);
    await tap(cancel());
    expect(list.scrollTop).toBe(contentHeight() - VIEW);

    await openSearch();
    await searchFor('ประชุม');
    await go(1);
    await tap(cancel());
    expect([field(), title()!.textContent, marks()]).toEqual([null, 'Mint', []]);
    expect(topOf(id(1_200))).toBe(MIDDLE);
    expect(latest()).toBeDefined();
    // From the list as well: the room under it stands at the message.
    await openSearch();
    await searchFor('ประชุม');
    await go(1);
    await act(async () => field().focus());
    await tap(cancel());
    expect([panel(), topOf(id(1_200))]).toEqual([null, MIDDLE]);
  });

  it('the marks that go with the search do not move what is being read, below the message they were in', async () => {
    list.heightOf = (row) => (row.querySelector('mark') ? 90 : ROW);
    await searched([4_990, 1_200]);
    await go(1);
    await scrollRoom(list.scrollTop + 400);
    const top = topOf(id(1_204));
    await tap(cancel());
    expect([marks(), topOf(id(1_204))]).toEqual([[], top]);
  });

  it.each([
    ['once the message is ringed', true],
    ['before it is', false],
  ])('closing the search right after landing leaves a tall message where its word was found (%s)', async (_, ringed) => {
    list.heightOf = (row) => (row.id === `msg-${id(1_200)}` ? 1_400 : ROW);
    const layout = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
    const boxOf = layout.getMockImplementation()!;
    layout.mockImplementation(function (this: HTMLElement) {
      const row = this.tagName === 'MARK' && this.closest('[id^="msg-"]');
      if (!row) return boxOf.call(this);
      const top = row.getBoundingClientRect().top + 1_000;
      return { top, bottom: top + 20, height: 20 } as DOMRect;
    });
    await searched([4_990, 1_200]);
    await click(rowsShown()[1]!);
    if (ringed) await frames();
    const top = (VIEW - 20) / 2 - 1_000;
    expect(topOf(id(1_200))).toBe(top);
    // The marks go, by which it was found, and then the row of the arrows.
    await click(cancel());
    expect([marks(), topOf(id(1_200))]).toEqual([[], top]);
    await frames();
    await resizeHeader(-48);
    expect(topOf(id(1_200))).toBe(top);
  });

  it('failed, 10 s, or offline: stays put with one toast; a loaded message is still reached offline', async () => {
    await searched([4_990, 1_200]);
    const stays = async () => {
      expect([toasts(), rowsShown().length, count()]).toEqual([[FAILED], 2, null]);
      expect(rowsShown().filter((el) => el.hasAttribute('aria-busy'))).toEqual([]);
    };
    apiMock.history.mockRejectedValueOnce(new ApiError(503, 'unavailable'));
    await go(1);
    await stays();
    // It was a result a moment ago: the same words.
    apiMock.history.mockRejectedValueOnce(new ApiError(404, 'not_found'));
    await go(1);
    await stays();
    const load = hold();
    await go(1);
    await settle(9_900);
    expect(rowsShown()[1]!.getAttribute('aria-busy')).toBe('true');
    await settle(200);
    await stays();
    await load.release();
    await frames();
    await stays();

    apiMock.history.mockClear();
    await online(false);
    await go(1);
    await stays();
    expect(apiMock.history).not.toHaveBeenCalled();
    await go(0);
    expect([panel(), topOf(id(4_990)) >= 0, count()]).toEqual([null, true, '1/2']);
    await settle(1_000);
    expect(toasts()).toEqual([]);
    // A step that can not be made says the same, and the room stays.
    await tap(older());
    expect([toasts(), count()]).toEqual([[FAILED], '1/2']);
  });

  it('the message is unsent while there', async () => {
    await searched([4_990, 4_980, 4_970, 4_960]);
    await go(1);
    expect(count()).toBe('2/4');
    await event(deleted(5_001, 4_980));
    expect(bubble(4_980).textContent).toContain('ยกเลิกข้อความแล้ว');
    expect([count(), marks()]).toEqual(['2/3', []]);
    await tap(older());
    expect([count(), marks()]).toEqual(['2/3', [`${id(4_970)}: ประชุม`]]);
    await event(deleted(5_002, 4_970));
    await tap(newer());
    expect([count(), marks()]).toEqual(['1/2', [`${id(4_990)}: ประชุม`]]);
    await tap(older());
    expect(count()).toBe('2/2');
    // The last one: there is nothing older to go to.
    await event(deleted(5_003, 4_960));
    expect([count(), older().disabled, newer().disabled]).toEqual(['1/1', true, false]);
    // And then none at all: there is no place among nothing.
    await event(deleted(5_004, 4_990));
    expect([count(), older().disabled, newer().disabled]).toEqual(['', true, true]);
    await settle(1_000);
    expect(said()).toBe('ไม่พบข้อความ');
  });

  it('a row that goes away while it is gone to is not gone to', async () => {
    await searched([4_990, 1_200]);
    const load = hold();
    await go(1);
    await event(deleted(5_001, 1_200));
    await load.release();
    await frames();
    expect([rowsShown().length, count(), toasts()]).toEqual([1, null, []]);
    // Nor has the room under the list gone anywhere.
    await tap(cancel());
    expect([latest(), list.scrollTop]).toEqual([undefined, contentHeight() - VIEW]);
  });

  it('sending closes the search at the end of the room', async () => {
    await searched([4_990, 1_200]);
    await go(1);
    expect(latest()).toBeDefined();
    composer().focus();
    await send('ตามนั้น');
    expect([field(), latest(), title()!.textContent]).toEqual([null, undefined, 'Mint']);
    expect(list.scrollTop).toBe(contentHeight() - VIEW);
    expect(text()).toContain('ตามนั้น');
    // The reader goes on writing.
    expect(document.activeElement).toBe(composer());
  });

  describe.each([
    ['phone', undefined],
    ['desktop', 1_440],
  ])('a notification of this room, tapped while the room is on screen (%s)', (_, width) => {
    // happy-dom has no service worker: a stub that its `open` message is dispatched on.
    const sw = new EventTarget();
    beforeEach(() => void Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: sw }));
    afterEach(() => void delete (navigator as { serviceWorker?: unknown }).serviceWorker);
    const notified = async (url = '/r/r1') => {
      await act(async () => void sw.dispatchEvent(new MessageEvent('message', { data: { t: 'open', url } })));
      await frames();
    };
    const arrives = (seq = NEWEST + 1) => event({ cursor: seq, kind: 'message.created', message: msg(seq) });
    const end = () => contentHeight() - VIEW;
    /** The latest messages show at their end, the new one among them, with nothing of the search left. */
    const showsLatest = () => {
      expect([field(), panel(), marks(), latest()]).toEqual([null, null, [], undefined]);
      expect(document.getElementById(`msg-${id(NEWEST + 1)}`)).not.toBeNull();
      expect(list.scrollTop).toBe(end());
    };

    it.each([
      ['with the list of results open', undefined],
      ['at a result among the latest messages', 1],
      ['at a result in an older stretch', 2],
    ])('%s: the search closes and the room shows its latest messages', async (__, row) => {
      await searched([4_990, 4_960, 1_200], { width });
      if (row !== undefined) await go(row);
      await arrives();
      const entries = history.length;
      await notified();
      showsLatest();
      expect([history.length, location.pathname, title()!.textContent]).toEqual([entries, '/r/r1', 'Mint']);
      // And goes on following the room, whose messages are read as they come up above the composer.
      await arrives(NEWEST + 2);
      expect(list.scrollTop).toBe(end());
      await settle();
      expect(reads().at(-1)).toBe(NEWEST + 1);
    });

    it('with the list open over an older stretch, before the new message is here', async () => {
      await searched([4_990, 1_200], { width });
      await go(1);
      await act(async () => field().focus());
      expect(panel()).not.toBeNull();
      await notified();
      expect(list.scrollTop).toBe(end());
      await arrives();
      showsLatest();
    });

    it('in an older stretch without a search: its latest messages show', async () => {
      await openRoom(held(range(4_941, NEWEST).map(at)), { width });
      await act(async () => nav.replace({ name: 'room', roomId: 'r1', messageId: id(1_200) }));
      await frames();
      expect([latest() !== undefined, topOf(id(1_200))]).toEqual([true, MIDDLE]);
      await arrives();
      await notified();
      showsLatest();
    });

    it('with other pages under the room, which go: the room stays on screen all the while', async () => {
      await openRoom(held(range(4_941, NEWEST).map(at)), { width });
      await act(async () => nav.push({ name: 'friend', userId: 'u2' }));
      await act(async () => nav.push({ name: 'room', roomId: 'r1' }));
      await settle();
      await openSearch();
      await arrives();
      await notified();
      await settle(50);
      showsLatest();
      expect([location.pathname, nav.depth]).toEqual(['/r/r1', 1]);
    });

    it('scrolled up in the latest messages: the reader stays there', async () => {
      await openRoom(held(range(4_941, NEWEST).map(at)), { width });
      await scrollRoom(100);
      await arrives();
      await notified();
      expect(list.scrollTop).toBe(100);
      // Nor does the next change of the list take them away.
      await arrives(NEWEST + 2);
      expect(list.scrollTop).toBe(100);
    });

    it('under a picture: only the picture closes', async () => {
      special[1_201] = { type: 'attachment', attachments: [{ ...file(null, 'image'), id: 'pic', mime: 'image/jpeg', hasThumb: true }], attachmentIds: ['pic'] };
      await searched([4_990, 1_200], { width });
      await go(1);
      await click(document.querySelector('[data-attachment-id="pic"]')!);
      await settle(50);
      await arrives();
      await notified();
      await settle(700);
      expect([viewer(), count(), topOf(id(1_200))]).toEqual([null, '2/2', MIDDLE]);
    });

    it('one of another room opens that room', async () => {
      await searched([4_990, 1_200], { width, summaries: [summary('r1', NEWEST), summary('r2', 3)], states: { r2: held(range(1, 3).map((s) => msg(s, {}, 'r2'))) } });
      await go(1);
      await notified('/r/r2');
      expect([location.pathname, field(), document.getElementById('msg-r2-m3') !== null]).toEqual(['/r/r2', null, true]);
    });
  });

  it('Back and Escape close one layer at a time', async () => {
    const picture = { type: 'attachment' as const, attachments: [{ ...file(null, 'image'), id: 'pic', mime: 'image/jpeg', hasThumb: true }], attachmentIds: ['pic'] };
    special[1_201] = picture;
    await searched([4_990, 1_200]);
    await go(1);
    const there = () => [count(), topOf(id(1_200))];
    await click(document.querySelector('[data-attachment-id="pic"]')!);
    await settle(50);
    expect(viewer()).not.toBeNull();
    await back();
    expect([viewer(), ...there()]).toEqual([null, '2/2', MIDDLE]);

    const dialog = () => document.querySelector('dialog[aria-label="ส่งต่อ"]');
    await openMenu(id(1_200));
    await choose('ส่งต่อ');
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    await back();
    expect([dialog(), ...there()]).toEqual([null, '2/2', MIDDLE]);

    await back();
    expect([field(), title()!.textContent, topOf(id(1_200))]).toEqual([null, 'Mint', MIDDLE]);
    await back();
    expect([scroller(), location.pathname]).toEqual([null, '/']);
  });

  it('Escape closes the menu, the picture or the reply before the search, and nothing while an IME composes', async () => {
    const picture = { type: 'attachment' as const, attachments: [{ ...file(null, 'image'), id: 'pic', mime: 'image/jpeg', hasThumb: true }], attachmentIds: ['pic'] };
    special[4_981] = picture;
    await searched([4_990, 4_980]);
    await go(1);
    await openMenu(id(4_980));
    await key('Escape');
    await settle(700);
    expect([byRole('menu'), count()]).toEqual([[], '2/2']);

    await click(document.querySelector('[data-attachment-id="pic"]')!);
    await settle(50);
    await key('Escape');
    await settle(700);
    expect([viewer(), count()]).toEqual([null, '2/2']);

    await openMenu(id(4_980));
    await choose('ตอบกลับ');
    composer().focus();
    await key('Escape');
    expect([document.querySelector('#composer-context'), count()]).toEqual([null, '2/2']);
    await key('Escape', { isComposing: true });
    await key('Escape', { keyCode: 229 });
    expect(count()).toBe('2/2');
    await key('Escape');
    expect(field()).toBeNull();
    // From the composer the focus stays where the reader writes.
    expect(document.activeElement).toBe(composer());

    // From the list too; a toast is no layer over it.
    await openSearch();
    await searchFor('ประชุม');
    await act(async () => void toast('คัดลอกแล้ว'));
    expect(toasts()).toHaveLength(1);
    await key('Escape');
    expect([field(), panel()]).toEqual([null, null]);

    // A layer that is gone by the time the key has gone through the page.
    await openSearch();
    const layer = document.createElement('button');
    layer.setAttribute('role', 'dialog');
    layer.addEventListener('keydown', () => layer.remove());
    document.body.append(layer);
    layer.focus();
    await key('Escape');
    expect([layer.isConnected, field() !== null]).toEqual([false, true]);
  });

  it('keyboard: ↓ to the rows, ↑ ↓ along them, Enter goes and moves the focus to the bubble; closing returns it to the button', async () => {
    await searched([4_990, 4_980, 1_200]);
    const on = () => rowsShown().indexOf(document.activeElement as HTMLElement);
    expect(document.activeElement).toBe(field());
    // Not the ↓ that picks among an IME's words.
    await key('ArrowDown', { isComposing: true });
    expect(document.activeElement).toBe(field());
    await key('ArrowDown');
    expect(on()).toBe(0);
    await key('ArrowDown');
    await key('ArrowDown');
    await key('ArrowDown');
    expect(on()).toBe(2);
    await key('ArrowUp');
    expect(on()).toBe(1);
    await key('ArrowDown');
    await key('Enter');
    expect([panel(), topOf(id(1_200)), document.activeElement === bubble(1_200)]).toEqual([null, MIDDLE, true]);
    await key('Escape');
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(openButton());

    // The button that closes, by a key.
    await key('Enter');
    expect(document.activeElement).toBe(field());
    cancel().focus();
    await key('Enter');
    expect([field(), document.activeElement === openButton()]).toEqual([null, true]);

    // A finger: neither the bubble nor a field takes the focus, which would bring the keyboard up.
    await openSearch();
    await searchFor('ประชุม');
    await go(1);
    expect([panel(), document.activeElement]).toEqual([null, document.body]);
    await tap(cancel());
    expect(document.activeElement).toBe(title());
    await openSearch();
    await back();
    expect([field(), document.activeElement === title()]).toEqual([null, true]);
  });

  it('another room, or leaving, takes the search and its trip along', async () => {
    const summaries = [summary('r1', NEWEST), summary('r2', 5)];
    const states = { r2: held(range(1, 5).map((s) => msg(s, {}, 'r2'))) };
    const other = () => act(async () => nav.push({ name: 'room', roomId: 'r2' }));
    const clean = () => [field(), panel(), toasts(), latest()];
    await searched([4_990, 1_200], { width: 1_060, summaries, states });
    expect(byRole('button', 'กลับ')).toEqual([]); // the desktop's room, beside the chats
    apiMock.history.mockRejectedValueOnce(new ApiError(503, 'unavailable'));
    await go(1);
    expect(toasts()).toEqual([FAILED]);
    const load = hold();
    await go(1);
    await other();
    await settle(1_000);
    expect(nav.route).toEqual({ name: 'room', roomId: 'r2' });
    expect(clean()).toEqual([null, null, [], undefined]);
    await load.release();
    await settle(11_000);
    expect(clean()).toEqual([null, null, [], undefined]);
    // The way back out of the new room is not the search's any more.
    await back();
    expect(nav.route.name).toBe('tab');
  });

  it('a page of results the reader no longer waits for takes them nowhere and says nothing', async () => {
    special[4_952] = { type: 'attachment' as const, attachments: [{ ...file(null, 'image'), id: 'pic', mime: 'image/jpeg', hasThumb: true }], attachmentIds: ['pic'] };
    const summaries = [summary('r1', NEWEST), summary('r2', 5)];
    const seqs = range(4_951, 4_990).filter((s) => s !== 4_952).reverse();
    await searched(seqs, { more: true, summaries, states: { r2: held(range(1, 5).map((s) => msg(s, {}, 'r2'))) } });
    await go(38);
    const next = hang();
    await tap(older());
    await click(document.querySelector('[data-attachment-id="pic"]')!);
    await next.answer(0, found([meeting(1_200)], true));
    await back();
    expect([viewer(), count(), topOf(id(4_951)), latest()]).toEqual([null, '39/40+', MIDDLE, undefined]);

    await tap(older());
    expect(count()).toBe('40/40+');
    await tap(older());
    expect(older().closest('[aria-busy="true"]')).not.toBeNull();
    await act(async () => nav.push({ name: 'room', roomId: 'r2' }));
    await settle(1_000);
    expect([field(), toasts()]).toEqual([null, []]);
  });

  it.each([
    ['their answer first, then the message', 'words', true],
    ['the message first, then their answer', 'message', true],
    ['their answer, and no message', 'words', false],
  ] as const)('newer words are dropped at the tap on a row of the ones before: %s', async (_, first, lands) => {
    await searched([4_990, 1_200]);
    // This search does not hear that it was given up, and has the tapped row as well.
    let answerNewer!: () => void;
    apiMock.search.mockImplementation(() => new Promise((ok) => (answerNewer = () => ok(found([meeting(1_200, { text: 'ประชุมใหญ่' })])))));
    await searchFor('ประชุมใหญ่');
    const asks = asked().length;
    const load = hold();
    await go(1);
    // The rows, the field and the marks agree from the tap on.
    const agree = () => expect([field().value, asked().length]).toEqual(['ประชุม', asks]);
    agree();
    expect([rowsShown().length, marked()[0]]).toEqual([2, 'ประชุม']);
    const message = () => (lands ? load.release() : load.refuse(new ApiError(503, 'unavailable')));
    const steps = [message, () => act(async () => answerNewer())];
    for (const step of first === 'words' ? steps.reverse() : steps) {
      await step();
      agree();
    }
    await settle(1_000);
    agree();
    if (lands) expect([count(), marks()]).toEqual(['2/2', [`${id(1_200)}: ประชุม`]]);
    else expect([toasts(), rowsShown().length]).toEqual([[FAILED], 2]);
  });

  it('newer words that are answered already are not touched by the tap', async () => {
    await searched([4_990, 4_980]);
    apiMock.search.mockResolvedValue(found([at(4_980)]));
    await searchFor('ประชุม 4980');
    const asks = asked().length;
    await go(0);
    await settle(1_000);
    expect([field().value, count(), asked().length]).toEqual(['ประชุม 4980', '1/1', asks]);
  });

  it.each([
    ['before they are asked for', 0],
    ['while they are asked for', 300],
  ])('a row of the words before is gone to with those words: the newer ones are dropped, %s', async (_, ms) => {
    await searched([4_990, 4_980]);
    const next = hang();
    const asks = asked().length;
    await type('ประชุมใหญ่');
    await settle(ms);
    expect(asked().length).toBe(asks + (ms ? 1 : 0));
    await go(1);
    expect([field().value, count(), marks()]).toEqual(['ประชุม', '2/2', [`${id(4_980)}: ประชุม`]]);
    if (ms) await next.answer(0, found([at(4_970)]));
    await settle(2_000);
    expect([asked().length, count(), topOf(id(4_980))]).toEqual([asks + (ms ? 1 : 0), '2/2', MIDDLE]);
    // The list is that of those words too, and typing goes on from them.
    await act(async () => field().focus());
    expect([field().value, rowsShown().length]).toEqual(['ประชุม', 2]);
  });

  it('a step has 10 s, the page of results it waits for included', async () => {
    special[1_200] = { text: 'ประชุม 1200' };
    await searched(range(4_951, 4_990).reverse(), { more: true });
    await go(39);
    const next = hang();
    const load = hold();
    await tap(older());
    await settle(6_000);
    await next.answer(0, found([at(1_200)]));
    expect(apiMock.history).toHaveBeenCalledTimes(1);
    await settle(3_900);
    expect([toasts(), older().closest('[aria-busy="true"]') !== null]).toEqual([[], true]);
    await settle(200);
    expect([toasts(), count(), older().closest('[aria-busy="true"]')]).toEqual([[FAILED], '40/41', null]);
    await load.release();
    await frames();
    expect([count(), topOf(id(4_951)), toasts()]).toEqual(['40/41', MIDDLE, [FAILED]]);
  });

  it('two taps in one moment are one trip, whose end is told', async () => {
    await searched([4_990, 1_200, 900]);
    const load = hold();
    await act(async () => {
      rowsShown()[1]!.click();
      rowsShown()[2]!.click();
    });
    expect(apiMock.history.mock.calls.map(([, q]) => q.aroundId)).toEqual([id(1_200)]);
    await load.refuse(new ApiError(503, 'unavailable'));
    expect(toasts()).toEqual([FAILED]);
  });

  it('the room loaded again on the way says nothing of it', async () => {
    await searched([4_990, 1_200]);
    const load = hold();
    await go(1);
    await receive({ t: 'reset', roomId: 'r1' });
    await load.release();
    await load.release();
    await settle();
    expect([field(), toasts()]).toEqual([null, []]);
    expect(title()!.textContent).toBe('Mint');
  });

  it('a picture opened on the way gives the trip up', async () => {
    special[4_991] = { type: 'attachment' as const, attachments: [{ ...file(null, 'image'), id: 'pic', mime: 'image/jpeg', hasThumb: true }], attachmentIds: ['pic'] };
    await searched([4_990, 1_200]);
    await go(0);
    const load = hold();
    await tap(older());
    await click(document.querySelector('[data-attachment-id="pic"]')!);
    await load.release();
    await back();
    expect([viewer(), count(), latest()]).toEqual([null, '1/2', undefined]);
  });

  describe('held in the middle until all has settled', () => {
    const vv = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 });
    /** The keyboard covers `px`, and the list has as much more room under its last message. */
    const keyboard = (px: number) =>
      act(async () => {
        list.under = px;
        vv.height = window.innerHeight - px;
        vv.dispatchEvent(new Event('resize'));
      });
    /** How much the header has grown by. */
    let grown = 0;
    /** The list's own padding, which happy-dom does not work out. */
    beforeEach(() => {
      grown = 0;
      vi.stubGlobal('visualViewport', vv);
      const styles = vi.spyOn(window, 'getComputedStyle');
      const styleOf = styles.getMockImplementation()!;
      styles.mockImplementation((el, pseudo) => {
        const style = styleOf(el, pseudo);
        if (!el.hasAttribute('data-chat-scroller')) return style;
        const padding: Record<PropertyKey, string> = { paddingTop: `${grown}px`, paddingBottom: `${window.innerHeight - vv.height}px` };
        return new Proxy(style, { get: (t, p) => padding[p as string] ?? Reflect.get(t, p, t) });
      });
    });
    afterEach(() => void (vv.height = window.innerHeight));

    it("the keyboard goes after the list: the message is in the middle of what it leaves", async () => {
      await searched([4_990, 1_200]);
      await keyboard(300);
      await go(1);
      expect(topOf(id(1_200))).toBe((VIEW - 300 - ROW) / 2);
      await keyboard(0);
      expect(topOf(id(1_200))).toBe(MIDDLE);
      // Not for ever: the reader answers, and what is on screen stays there.
      await settle(2_000);
      await keyboard(300);
      expect(topOf(id(1_200))).toBe(MIDDLE);
    });

    it.each([['Safari', false], ['Chrome, which anchors the list itself', true]])('what the room does to the list meanwhile is no scroll of the reader (%s)', async (_, anchoring) => {
      list.anchoring = anchoring;
      // A quote takes a line more once its words are here.
      list.heightOf = (row) => (/ข้อความ 30\d/.test(row.textContent!) ? ROW + 30 : ROW);
      let originals!: (m: Message[]) => void;
      apiMock.lookup.mockImplementation(() => new Promise((ok) => (originals = ok)));
      for (const n of [0, 1, 2]) special[1_190 + n] = { replyToId: id(300 + n) };
      await searched([4_990, 1_200]);
      await keyboard(300);
      await go(1);
      await act(async () => originals([300, 301, 302].map(at)));
      expect(topOf(id(1_200))).toBe((VIEW - 300 - ROW) / 2);
      await keyboard(0);
      expect(topOf(id(1_200))).toBe(MIDDLE);
    });

    it('over it, with the list of results open again, the room comes back to the message where it was', async () => {
      list.heightOf = (row) => (/ข้อความ 300/.test(row.textContent!) ? ROW + 30 : ROW);
      let originals!: (m: Message[]) => void;
      apiMock.lookup.mockImplementation(() => new Promise((ok) => (originals = ok)));
      special[1_190] = { replyToId: id(300) };
      await searched([4_990, 1_200]);
      await go(1);
      await act(async () => field().focus());
      expect(panel()).not.toBeNull();
      await act(async () => originals([at(300)]));
      // Long enough for the message to be let go.
      await settle(2_000);
      await click(cancel());
      expect([panel(), topOf(id(1_200))]).toEqual([null, MIDDLE]);
    });

    it('but what the reader does before it is one', async () => {
      list.heightOf = (row) => (/ข้อความ 300/.test(row.textContent!) ? ROW + 30 : ROW);
      let originals!: (m: Message[]) => void;
      apiMock.lookup.mockImplementation(() => new Promise((ok) => (originals = ok)));
      special[1_190] = { replyToId: id(300) };
      await searched([4_990, 1_200]);
      await keyboard(300);
      await go(1);
      // The browser has not told of this scroll yet.
      list.scrollTop += 40;
      const top = topOf(id(1_200));
      await act(async () => originals([at(300)]));
      expect(topOf(id(1_200))).toBe(top);
      await keyboard(0);
      expect(topOf(id(1_200))).toBe(top);
    });

    it('near the end too, where the list gets shorter with the keyboard and can not stay where it stood', async () => {
      // Seven from the end: just far enough up to stand in the middle.
      await searched([4_994, 4_960]);
      await keyboard(300);
      await go(0);
      expect(topOf(id(4_994))).toBe((VIEW - 300 - ROW) / 2);
      await keyboard(0);
      expect(topOf(id(4_994))).toBe(MIDDLE);
    });

    it('a reader who scrolled near the end before the keyboard went is left at the end', async () => {
      await searched([4_994, 4_960]);
      await keyboard(300);
      await go(0);
      await scrollRoom(list.scrollTop - 20);
      await keyboard(0);
      expect(scroller()!.scrollTop).toBe(contentHeight() - VIEW);
    });

    it('a reader who has scrolled on is left alone', async () => {
      await searched([4_990, 1_200]);
      await keyboard(300);
      await go(1);
      await scrollRoom(list.scrollTop + 40);
      const top = topOf(id(1_200));
      await keyboard(0);
      expect(topOf(id(1_200))).toBe(top);
    });

    it('the arrows need a second row: the header grows and the message stays in the middle', async () => {
      await searched([4_990, 1_200]);
      await go(1);
      grown = 48;
      await resizeHeader(grown);
      expect(topOf(id(1_200))).toBe(grown + (VIEW - grown - ROW) / 2);
    });

    it.each([
      // With its top at the top there is more than a screen under it, and with the word in the middle there is not:
      // the button goes when the word moves.
      ['11 messages from the end of the room', NEWEST - 11, ROW],
      // Never more than a screen under it, and the button is there all the same.
      ['in a short older stretch', 1_200, 20],
    ])('a found word that the scroll-down button would cover stays in one place (a tall message %s)', async (_, tall, others) => {
      list.heightOf = (row) => (row.id === `msg-${id(tall)}` ? 700 : others);
      const layout = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
      const boxOf = layout.getMockImplementation()!;
      layout.mockImplementation(function (this: HTMLElement) {
        const row = this.tagName === 'MARK' && this.closest('[id^="msg-"]');
        if (!row) return boxOf.call(this);
        const top = row.getBoundingClientRect().top + 490;
        return { top, bottom: top + 20, height: 20 } as DOMRect;
      });
      await searched([tall]);
      await go(0);
      const places: number[] = [];
      for (let i = 0; i < 4; i++) {
        // The browser tells of the room's own scroll as well, and the button comes and goes with it.
        await act(async () => void scroller()!.dispatchEvent(new Event('scroll')));
        await resized(scroller()!);
        places.push(topOf(id(tall)));
      }
      expect(places).toEqual(Array(4).fill((VIEW - 20) / 2 - 490));
    });

    it('a reader at the very end still follows what comes', async () => {
      await searched([NEWEST, 1_200]);
      await go(0);
      const end = () => contentHeight() - VIEW;
      expect(list.scrollTop).toBe(end());
      await event({ cursor: NEWEST + 1, kind: 'message.created', message: msg(NEWEST + 1) });
      expect(list.scrollTop).toBe(end());
      await keyboard(40);
      expect(list.scrollTop).toBe(end());
    });

    it('a reader on the way to the end is not held back', async () => {
      await searched([4_960]);
      await go(0);
      // The smooth scroll has begun, and has not moved the list yet.
      const scrollTo = vi.spyOn(scroller()!, 'scrollTo').mockImplementation(() => {});
      await click(byRole('button', /^เลื่อนลง|ล่าสุด/)[0]!);
      expect(scrollTo).toHaveBeenCalledTimes(1);
      const top = topOf(id(4_960));
      grown = 48;
      await resizeHeader(grown);
      expect(topOf(id(4_960))).toBe(top);
    });
  });

  // The field brings the list back all the same: with a click, or with other words.
  it.each([
    ['a click', () => click(field())],
    ['a key', () => type('ประชุ')],
  ])('the docked panel closed at a result hands the focus to the field, and leaves the result on screen until %s', async (_, act) => {
    localStorage.setItem('nullchat:roomPanel', '1');
    await searched([4_990, 1_200], { width: 1_440 });
    await go(1);
    const shut = byRole('button', 'ปิดข้อมูลแชท')[0]!;
    shut.focus();
    await click(shut);
    localStorage.clear();
    expect([document.activeElement === field(), panel(), count()]).toEqual([true, null, '2/2']);
    await act();
    expect(rowsShown()).toHaveLength(2);
  });

  it('by touch the docked panel hands the focus to the result, or to the list: a field would bring the keyboard up', async () => {
    const shut = async () => {
      const button = byRole('button', 'ปิดข้อมูลแชท')[0]!;
      button.focus();
      await click(button);
    };
    localStorage.setItem('nullchat:roomPanel', '1');
    vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(5);
    await searched([4_990, 1_200], { width: 1_440 });
    await go(1);
    await shut();
    expect([document.activeElement === bubble(1_200), panel(), count()]).toEqual([true, null, '2/2']);

    await tap(cancel());
    await click(byRole('button', 'ข้อมูลแชท')[0]!);
    await openSearch();
    await searchFor('ประชุม');
    await shut();
    expect([document.activeElement === panel(), rowsShown().length]).toEqual([true, 2]);
    localStorage.clear();
  });
});

// ---- said out loud ----

it('the result count is announced once it is still', async () => {
  apiMock.search.mockResolvedValue(found([meeting(9), meeting(8)]));
  await openRoom(room());
  await openSearch();
  const heard: string[] = [];
  const watch = new MutationObserver(() => heard.push(said()!));
  watch.observe(document.querySelector('[role="search"]')!, { subtree: true, childList: true, characterData: true });
  for (const q of ['ปร', 'ประ', 'ประช']) {
    await searchFor(q);
    await settle(500);
  }
  expect(said()).toBe('');
  await searchFor('ประชุม');
  await settle(1_000);
  watch.disconnect();
  expect(heard.filter((s) => s !== '')).toEqual(['พบ 2 ข้อความ']);
  apiMock.search.mockResolvedValue(found([]));
  await searchFor('ประชุมใหญ่');
  await settle(1_000);
  expect(said()).toBe('ไม่พบข้อความ');
  apiMock.search.mockRejectedValue(new ApiError(503, 'unavailable'));
  await searchFor('ประชุมเล็ก');
  await settle(1_000);
  expect(said()).toBe('ค้นหาไม่สำเร็จ');
});

// ---- the parts by themselves: what the room does not do yet ----

describe('at a result', () => {
  let host: HTMLDivElement;
  let root: Root;
  let search: RoomSearch;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const messages = range(1, 60).map((s) => meeting(s)).reverse();
  function Probe({ state, children }: { state: RoomState | undefined; children?(s: RoomSearch): ReactNode }) {
    const s = useRoomSearch({ roomId: 'r1', state, online: true, gonePeer: null });
    useEffect(() => {
      search = s;
    });
    return children?.(s);
  }
  const render = (state: RoomState | undefined, children?: (s: RoomSearch) => ReactNode) => act(async () => root.render(<Probe state={state}>{children}</Probe>));
  const start = async (state: RoomState, children?: (s: RoomSearch) => ReactNode) => {
    apiMock.search.mockImplementation(async (_r, _q, before = Infinity) => {
      const rest = messages.filter((m) => m.seq < before);
      return found(rest.slice(0, 50), rest.length > 50);
    });
    await render(state, children);
    await act(async () => search.open());
    await act(async () => search.setQuery('ประชุม'));
    await act(async () => search.submit());
  };

  it('the hook: arrived, the place in the results, back to the list, closed', async () => {
    await start(held([msg(1)]));
    expect([search.mode, search.phase, search.words, search.rows.length, search.more, search.at]).toEqual(['list', 'ready', ['ประชุม'], 50, true, null]);
    expect(resultPlace(search)).toBeNull();
    await act(async () => search.arrived(id(58)));
    expect([search.mode, search.at, resultPlace(search)]).toEqual(['at', id(58), '3/50+']);
    await act(async () => search.showList());
    expect([search.mode, search.at]).toEqual(['list', id(58)]);
    await act(async () => search.close());
    expect([search.mode, search.query, search.rows, search.at, search.phase]).toEqual(['off', '', [], null, 'short']);
  });

  it('the hook: loadMore gives the rows after it, once however often it is asked', async () => {
    await start(held([msg(1)]));
    let rows: number[] = [];
    await act(async () => {
      const [first, second] = await Promise.all([search.loadMore(), search.loadMore()]);
      expect(second).toBe(first);
      rows = first.map((m) => m.seq);
    });
    expect(rows).toEqual(range(1, 60).reverse());
    expect(asked()).toEqual(['ประชุม', ['ประชุม', 11]]);
    expect(search.more).toBe(false);
    await act(async () => expect(await search.loadMore()).toHaveLength(60));
    expect(asked()).toHaveLength(2);
  });

  it('the hook: an unsent message is not kept, even if the room forgets that it was', async () => {
    const state = held([msg(1)]);
    await start(state);
    await render({ ...state, pendingOps: { [id(60)]: { deletedAt: 9 } } });
    expect(search.rows).toHaveLength(49);
    await render(state);
    expect(search.rows).toHaveLength(49);
  });

  it('the hook: no room, no search', async () => {
    await start(held([msg(1)]));
    await render(undefined);
    expect([search.mode, search.rows]).toEqual(['off', []]);
  });

  function Bar({ s, busy, onOlder, onNewer }: { s: RoomSearch; busy: boolean; onOlder(): void; onNewer(): void }) {
    const input = useRef<HTMLInputElement>(null);
    return <SearchBar search={s} field={input} count={resultPlace(s)} onOlder={onOlder} onNewer={onNewer} canOlder canNewer={false} busy={busy} />;
  }

  it('the bar: the place and the arrows only there, and a tap on the field brings the list back', async () => {
    const older = vi.fn();
    const newer = vi.fn();
    let busy = false;
    const bar = (s: RoomSearch) => <Bar s={s} busy={busy} onOlder={older} onNewer={newer} />;
    const state = held([msg(1)]);
    await start(state, bar);
    const arrows = () => [byRole('button', 'ผลก่อนหน้า เก่ากว่า')[0] as HTMLButtonElement, byRole('button', 'ผลถัดไป ใหม่กว่า')[0] as HTMLButtonElement];
    expect(arrows()).toEqual([undefined, undefined]);
    await act(async () => search.arrived(id(60)));
    expect(host.textContent).toContain('1/50+');
    expect(arrows().map((b) => b.disabled)).toEqual([false, true]);
    // Nothing to empty here: ✕ would leave the place without its search.
    expect(byRole('button', 'ล้างคำค้นหา')).toEqual([]);
    await click(arrows()[0]!);
    expect(older).toHaveBeenCalledTimes(1);

    busy = true;
    await render(state, bar);
    await click(arrows()[0]!);
    expect(older).toHaveBeenCalledTimes(1);
    expect(newer).not.toHaveBeenCalled();

    await act(async () => host.querySelector('input')!.focus());
    expect(search.mode).toBe('list');
  });

  it('the list: the row on its way turns and takes no second tap; the one visited says so', async () => {
    const go = vi.fn();
    let going: string | null = null;
    const results = (s: RoomSearch) => <SearchResults search={s} field={{ current: null }} meId={ME.id} peerName="Mint" going={going} onGo={go} onTop={() => {}} />;
    const state = held([msg(1)]);
    await start(state, results);
    const row = (n: number) => rowsShown()[n]!;
    await click(row(1));
    row(2).focus(); // happy-dom counts any focus as a visible one
    await click(row(2));
    expect(go.mock.calls).toEqual([[id(59), false], [id(58), true]]);

    going = id(58);
    await render(state, results);
    expect(rowsShown().filter((el) => el.getAttribute('aria-busy') === 'true')).toEqual([row(2)]);
    expect(row(2).querySelector('.motion-safe\\:animate-spin')).not.toBeNull();
    await click(row(2));
    await click(row(3));
    expect(go).toHaveBeenCalledTimes(2);

    going = null;
    await act(async () => search.arrived(id(58)));
    expect(rowsShown().filter((el) => el.getAttribute('aria-current') === 'true')).toEqual([row(2)]);
  });
});
