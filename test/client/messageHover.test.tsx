import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { MessageItem } from '@/client/components/MessageItem';
import type { LocalMessage } from '@/client/store';

/** Reply on hover and the bubble's width (desktop spec 5.3 / 7.1): the same row, a mouse's reply button and a wider cap off the phone. */
const win = { width: 393 };
function matchMedia(query: string): MediaQueryList {
  const min = /min-width:\s*(\d+)px/.exec(query)?.[1];
  return {
    media: query,
    get matches() {
      return min !== undefined && win.width >= Number(min);
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  } as unknown as MediaQueryList;
}

let host: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
});
beforeEach(() => {
  vi.stubGlobal('matchMedia', matchMedia);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const message = {
  id: 'm1', roomId: 'r', seq: 1, senderId: 'u2', type: 'text', text: 'สวัสดี', entities: [], attachmentIds: [], attachments: [], replyToId: null, forwardedFrom: null,
  threadId: null, flags: 0, linkPreview: null, createdAt: 1, editedAt: null, deletedAt: null, status: 'sent',
} as LocalMessage;

async function show(reply: boolean, onReply: () => void = () => undefined) {
  await act(async () =>
    root.render(
      <MessageItem message={message} mine={false} groupStart showStatus={false} status={null} reply={null} highlighted={false}
        actions={{ reply, copy: true, edit: false, unsend: false }} lifted={false} editing={false} tabStop upload={undefined}
        onRetry={() => undefined} onCancel={() => undefined} onOpenMedia={() => undefined} onJumpToReply={() => undefined}
        onOpenMenu={() => undefined} onSwipeReply={() => undefined} onReply={onReply} onFocused={() => undefined} />,
    ),
  );
}

const replyButton = () => host.querySelector('button[aria-label="ตอบกลับ"]') as HTMLButtonElement | null;

beforeEach(() => {
  win.width = 1024;
});

it('a hover reply button sits beside "…", shows on a mouse hover, and replies once (from 800 px)', async () => {
  const onReply = vi.fn();
  await show(true, onReply);
  const btn = replyButton();
  expect(btn).not.toBeNull();
  expect(btn!.className).toContain('pointer-fine:group-hover/msg:opacity-100');
  expect(btn!.tabIndex).toBe(-1);
  const buttons = [...host.querySelectorAll('button')];
  expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['ตอบกลับ', 'ตัวเลือกข้อความ']);
  await act(async () => btn!.click());
  expect(onReply).toHaveBeenCalledTimes(1);
});

it('on the phone width there is no reply button at all, so its accessibility tree is as before (R25)', async () => {
  win.width = 393;
  await show(true);
  expect(replyButton()).toBeNull();
  expect([...host.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual(['ตัวเลือกข้อความ']);
  // The row's hover fill stays with the pointer, as "…" does.
  expect((host.querySelector('#msg-m1') as HTMLElement).className).toContain('pointer-fine:hover:bg-surface');
});

it('a message that cannot be replied to has no reply button (but keeps "…")', async () => {
  await show(false);
  expect(replyButton()).toBeNull();
  expect(host.querySelector('button[aria-label="ตัวเลือกข้อความ"]')).not.toBeNull();
});

it('the hovered row gets the surface fill for a mouse only', async () => {
  await show(true);
  expect((host.querySelector('#msg-m1') as HTMLElement).className).toContain('pointer-fine:hover:bg-surface');
});

it('the bubble is capped at min(65%, 480px) off the phone and 75% on it', async () => {
  win.width = 1024;
  await show(true);
  expect(host.querySelector('[data-msg-id]')!.parentElement!.className).toContain('max-w-[min(65%,480px)]');
  win.width = 393;
  await show(true);
  expect(host.querySelector('[data-msg-id]')!.parentElement!.className).toContain('max-w-[75%]');
});
