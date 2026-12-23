import { act, useEffect, useRef, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message, RoomEvent, SearchResult } from '@/shared/protocol';
import { apiMock, byRole, choose, click, connect, contentHeight, drop, event, held, list, ME, msg, nav, openMenu, openRoom, pinsOf, range, reads, receive, ROW, scroller, settle, summary, text, topOf, VIEW } from './roomHarness';
import { ApiError } from '@/client/api';
import type { Attachment } from '@/shared/files';
import { FORWARDED } from '@/shared/forward';
import { viewerStamp } from '@/client/lib/viewer';
import type { RoomState } from '@/client/store';
import type { RoomSearch } from '@/client/components/room/useRoomSearch';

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
