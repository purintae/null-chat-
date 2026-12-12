import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { useMarkSeen } from '@/client/components/room/useMarkSeen';

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

type Sent = { id: string; seq: number };
/** Where things sit on screen: each message's bottom edge, and the composer's top. */
const layout: { bottoms: Record<string, number>; barTop: number } = { bottoms: {}, barTop: 700 };

let host: HTMLDivElement;
let root: Root;
let rects: ReturnType<typeof vi.spyOn>;
const markRead = vi.fn<(roomId: string, seq: number) => void>();
let markSeen: () => void = () => {};

function Harness({ sent, readSeq, started }: { sent: Sent[]; readSeq: number; started: boolean }) {
  const bar = useRef<HTMLDivElement>(null);
  markSeen = useMarkSeen({ roomId: 'r1', sent, readSeq, started, bar, markRead });
  return (
    <>
      {sent.map((m) => (
        <div key={m.id} id={`msg-${m.id}`} />
      ))}
      <div ref={bar} data-bar="" />
    </>
  );
}

async function show(sent: Sent[], readSeq = 0, started = true) {
  await act(async () => root.render(<Harness sent={sent} readSeq={readSeq} started={started} />));
}

const abc: Sent[] = [
  { id: 'a', seq: 1 },
  { id: 'b', seq: 2 },
  { id: 'c', seq: 3 },
];

beforeEach(() => {
  layout.bottoms = { a: 100, b: 600, c: 900 };
  layout.barTop = 700;
  markRead.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  rects = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const top = this.hasAttribute('data-bar') ? layout.barTop : 0;
    const bottom = this.id.startsWith('msg-') ? (layout.bottoms[this.id.slice(4)] ?? 0) : top;
    return { top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  rects.mockRestore();
});

it('reads only up to the newest message above the composer, not the one still under it', async () => {
  await show(abc);
  expect(markRead).toHaveBeenCalledWith('r1', 2);
  expect(markRead).not.toHaveBeenCalledWith('r1', 3);
});

it("waits for the room's first scroll (the list is not where the reader will see it yet)", async () => {
  await show(abc, 0, false);
  expect(markRead).not.toHaveBeenCalled();
  await show(abc, 0, true);
  expect(markRead).toHaveBeenCalledWith('r1', 2);
});

it('reads more as the reader scrolls down', async () => {
  await show(abc);
  layout.bottoms = { a: -300, b: 200, c: 650 };
  act(() => markSeen());
  expect(markRead).toHaveBeenLastCalledWith('r1', 3);
});

it('a new message that arrives under the composer is not read; one that lands in view is', async () => {
  layout.bottoms = { a: 100, b: 200, c: 300, d: 1000 };
  await show(abc, 3);
  await show([...abc, { id: 'd', seq: 4 }], 3);
  expect(markRead).not.toHaveBeenCalled();
  layout.bottoms.e = 690;
  layout.bottoms.d = 400;
  await show([...abc, { id: 'd', seq: 4 }, { id: 'e', seq: 5 }], 3);
  expect(markRead).toHaveBeenLastCalledWith('r1', 5);
});

it('measures nothing once everything is read', async () => {
  await show(abc, 3);
  expect(markRead).not.toHaveBeenCalled();
  expect(rects).not.toHaveBeenCalled();
});

it('looks again when the page comes back on screen', async () => {
  await show(abc);
  layout.bottoms.c = 680;
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(markRead).toHaveBeenLastCalledWith('r1', 3);
});
