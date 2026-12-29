import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Composer } from '@/client/components/Composer';

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

type Command = (name: string, ui?: boolean, value?: string) => boolean;
const doc = document as unknown as { execCommand?: Command };

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete doc.execCommand;
  vi.restoreAllMocks();
});

type Over = Partial<Parameters<typeof Composer>[0]>;
const mount = async (o: Over = {}) => {
  const props = {
    roomId: 'r1',
    disabledReason: null,
    waiting: false,
    replyTo: null,
    editing: null,
    onSend: () => true,
    onSendFiles: () => ({ refused: [] }),
    onSchedule: () => {},
    onEmptied: () => {},
    onSettled: () => {},
    onEdit: () => true,
    onCancel: () => {},
    onTyping: () => {},
    ...o,
  };
  await act(async () => root.render(<Composer {...props} />));
  return host.querySelector('textarea') as HTMLTextAreaElement;
};

/** As in a browser: React's own `value` setter does not see it, and the caret goes after the text. (happy-dom does neither.) */
const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
function setRangeText(this: HTMLTextAreaElement, text: string, start = 0, end = 0) {
  setValue.call(this, this.value.slice(0, start) + text + this.value.slice(end));
  this.setSelectionRange(start + text.length, start + text.length);
}
beforeEach(() => {
  vi.spyOn(HTMLTextAreaElement.prototype, 'setRangeText').mockImplementation(setRangeText as HTMLTextAreaElement['setRangeText']);
});

const inputEvent = (name: string, inputType: string, isComposing = false) => {
  const e = new Event(name, { bubbles: true, cancelable: name === 'beforeinput' });
  Object.defineProperties(e, { inputType: { value: inputType }, isComposing: { value: isComposing } });
  return e;
};
const put = (el: HTMLTextAreaElement, text: string, start: number, end: number, inputType = 'insertText', isComposing = false) => {
  el.setRangeText(text, start, end, 'end');
  el.dispatchEvent(inputEvent('input', inputType, isComposing));
};
const type = (el: HTMLTextAreaElement, text: string) => act(async () => put(el, text, el.selectionStart, el.selectionEnd));
const before = (el: HTMLTextAreaElement, inputType: string, isComposing = false) => {
  const e = inputEvent('beforeinput', inputType, isComposing);
  el.dispatchEvent(e);
  return e;
};
/** The browser's own new line, unless the field took it over. */
const newLine = (el: HTMLTextAreaElement, inputType = 'insertLineBreak', isComposing = false) =>
  act(async () => {
    if (!before(el, inputType, isComposing).defaultPrevented) put(el, '\n', el.selectionStart, el.selectionEnd, inputType, isComposing);
  });
/** The browser's commands as Safari runs them: announced as a `beforeinput` too, a line break in the text as one of its own. */
const browserCommand = () => {
  const run = vi.fn<Command>((name, _ui, value = '') => {
    const el = host.querySelector('textarea')!;
    if (run.mock.calls.length > 20) throw new Error('never stops');
    const parts = name === 'delete' ? [''] : value.split(/(\n)/).filter(Boolean);
    for (const part of parts) {
      const inputType = part === '\n' ? 'insertParagraph' : part === '' ? 'deleteContentBackward' : 'insertText';
      if (!before(el, inputType).defaultPrevented) put(el, part, el.selectionStart, el.selectionEnd, inputType);
    }
    return true;
  });
  doc.execCommand = run;
  return run;
};
const submit = () => act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));

it('the browser makes the new line (and scrolls to it), the field adds only the mark', async () => {
  const run = browserCommand();
  const el = await mount();
  await type(el, '- น้ำ');
  await newLine(el);
  expect(el.value).toBe('- น้ำ\n- ');
  expect(el.selectionStart).toBe(el.value.length);
  expect(run.mock.calls).toEqual([['insertText', false, '- ']]);
  await type(el, 'กา');
  await newLine(el, 'insertParagraph');
  expect(el.value).toBe('- น้ำ\n- กา\n- ');
});

it('a new line on the empty item ends the list', async () => {
  browserCommand();
  const el = await mount();
  await type(el, '1. นม');
  await newLine(el);
  await newLine(el);
  expect(el.value).toBe('1. นม\n');
  await newLine(el);
  expect(el.value).toBe('1. นม\n\n');
});

it.each(['none', 'refuses'])('the next item comes without the browser command too (%s)', async (kind) => {
  if (kind === 'refuses') doc.execCommand = () => false;
  const el = await mount();
  await type(el, '- นม ไข่');
  el.setSelectionRange(4, 4);
  await newLine(el);
  expect(el.value).toBe('- นม\n- ไข่');
  expect(el.selectionStart).toBe(7);
  const onSend = vi.fn(() => true);
  await mount({ onSend });
  await submit();
  expect(onSend).toHaveBeenCalledWith('- นม\n- ไข่');
});

it('leaves other input to the browser: plain lines, a paste, an open composition', async () => {
  const run = browserCommand();
  const el = await mount();
  await type(el, 'นม');
  await newLine(el);
  expect(el.value).toBe('นม\n');
  await type(el, '- ไข่');
  await act(async () => {
    expect(before(el, 'insertFromPaste').defaultPrevented).toBe(false);
    put(el, '\n', el.selectionStart, el.selectionEnd, 'insertFromPaste');
  });
  expect(el.value).toBe('นม\n- ไข่\n');
  await type(el, '- ชา');
  await newLine(el, 'insertLineBreak', true);
  expect(el.value).toBe('นม\n- ไข่\n- ชา\n');
  expect(run).not.toHaveBeenCalled();
});

it('a new line that never came leaves no mark in what is typed next', async () => {
  const run = browserCommand();
  const el = await mount();
  await type(el, '- นม');
  before(el, 'insertLineBreak');
  await type(el, 'สด');
  expect(el.value).toBe('- นมสด');
  expect(run).not.toHaveBeenCalled();
});

it('an empty item at the end is not sent, a lone dash is', async () => {
  const onSend = vi.fn(() => true);
  const el = await mount({ onSend });
  await type(el, '- นม\n- ');
  await submit();
  expect(onSend).toHaveBeenLastCalledWith('- นม');
  expect(el.value).toBe('');
  await type(el, '-');
  await submit();
  expect(onSend).toHaveBeenLastCalledWith('-');
});

it('an edit is saved without the empty item too, and the list goes on in it', async () => {
  browserCommand();
  const onEdit = vi.fn(() => true);
  const el = await mount({ onEdit, editing: { id: 'm1', text: '1. นม' } });
  el.setSelectionRange(5, 5);
  await newLine(el);
  expect(el.value).toBe('1. นม\n2. ');
  await submit();
  expect(onEdit).toHaveBeenCalledWith('m1', '1. นม');
});

it('a caption goes without the empty item', async () => {
  const onSendFiles = vi.fn(() => ({ refused: [] }));
  const addFiles: { current: ((files: File[]) => void) | null } = { current: null };
  const el = await mount({ onSendFiles, addFiles });
  await act(async () => addFiles.current!([new File(['x'], 'a.txt', { type: 'text/plain' })]));
  await type(el, '1. นม\n2. ');
  await submit();
  expect(onSendFiles).toHaveBeenCalledWith([expect.objectContaining({ name: 'a.txt' })], '1. นม');
});

it('an old message that ends in an empty item is saved as it is when nothing was changed', async () => {
  const onEdit = vi.fn(() => true);
  await mount({ onEdit, editing: { id: 'm1', text: '1. นม\n2.' } });
  await submit();
  expect(onEdit).toHaveBeenCalledWith('m1', '1. นม\n2.');
});

it('says so when the reader empties the field, not when a send or an edit does', async () => {
  const onEmptied = vi.fn();
  const el = await mount({ onEmptied });
  await type(el, 'นม');
  await submit();
  expect(el.value).toBe('');
  expect(onEmptied).not.toHaveBeenCalled();
  await type(el, 'นม');
  await act(async () => put(el, 'ไข่', 0, 2));
  expect(onEmptied).not.toHaveBeenCalled();
  await act(async () => put(el, '', 0, 3, 'deleteContentBackward'));
  expect(onEmptied).toHaveBeenCalledTimes(1);
  await mount({ onEmptied, editing: { id: 'm1', text: 'นม' } });
  await act(async () => put(el, '', 0, 2, 'deleteContentBackward'));
  expect(el.value).toBe('');
  expect(onEmptied).toHaveBeenCalledTimes(1);
});
