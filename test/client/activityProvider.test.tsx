import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { ActivityItem, ActivityPage } from '@/shared/activity';
import type { ServerMsg } from '@/shared/protocol';

const listeners = new Set<(m: ServerMsg) => void>();
vi.mock('@/client/session', () => ({
  useSession: () => ({
    socket: { send: vi.fn() },
    status: 'open',
    subscribe: (fn: (m: ServerMsg) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  }),
}));

const activityApi = vi.fn<(before?: number, beforeId?: string) => Promise<ActivityPage>>();
const seenApi = vi.fn<(at: number) => Promise<null>>();
vi.mock('@/client/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/client/api')>();
  return { ...real, api: { activity: (b?: number, id?: string) => activityApi(b, id), activitySeen: (at: number) => seenApi(at) } };
});

const { ActivityProvider, useActivity } = await import('@/client/activity');
type Activity = ReturnType<typeof useActivity>;

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

const item = (id: string, createdAt: number): ActivityItem => ({
  id,
  kind: 'friend.request',
  createdAt,
  actor: { userId: `u-${id}`, username: `${id}-aaaaaa`, profileName: id, avatarId: null, isFriend: false },
  refId: `u-${id}`,
  data: {},
  resolution: null,
  resolvedAt: null,
});

let current: Activity;
function Probe() {
  current = useActivity();
  return null;
}

let root: Root;
beforeEach(async () => {
  vi.useFakeTimers();
  listeners.clear();
  activityApi.mockReset();
  seenApi.mockReset();
  activityApi.mockResolvedValue({ items: [item('b', 200), item('a', 100)], seenAt: 0, unseen: 2, hasMore: false });
  root = createRoot(document.createElement('div'));
  await act(async () =>
    root.render(
      <ActivityProvider>
        <Probe />
      </ActivityProvider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it('marks seen up to the newest item at once, and sends it again until the server takes it', async () => {
  expect(current.unseen).toBe(2);
  seenApi.mockRejectedValueOnce(new TypeError('offline')).mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(null);

  await act(async () => current.markSeen());
  expect(current.unseen).toBe(0);
  expect(seenApi).toHaveBeenCalledTimes(1);
  expect(seenApi).toHaveBeenLastCalledWith(200);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(2_000);
  });
  expect(seenApi).toHaveBeenCalledTimes(2);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5_000);
  });
  expect(seenApi).toHaveBeenCalledTimes(3);
  // Taken: nothing more is sent.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(120_000);
  });
  expect(seenApi).toHaveBeenCalledTimes(3);
  // A load meanwhile (the server still had the old marker) does not bring the count back here.
  expect(current.unseen).toBe(0);
});

it('stops sending once the marker arrives from the server (activity.seen)', async () => {
  seenApi.mockRejectedValue(new TypeError('offline'));
  await act(async () => current.markSeen());
  expect(seenApi).toHaveBeenCalledTimes(1);
  await act(async () => {
    for (const fn of listeners) fn({ t: 'activity.seen', seenAt: 200 });
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(120_000);
  });
  expect(seenApi).toHaveBeenCalledTimes(1);
});

it('pages older items with the compound cursor; a refresh keeps them, or restarts when it cannot reach them', async () => {
  activityApi.mockReset();
  activityApi
    // A full page of newer items that ends above everything held ([b, a]): restart from it.
    .mockResolvedValueOnce({ items: [item('d', 400), item('c', 300)], seenAt: 0, unseen: 4, hasMore: true })
    .mockResolvedValueOnce({ items: [item('b', 200), item('a', 100)], seenAt: 0, unseen: 4, hasMore: false })
    .mockResolvedValueOnce({ items: [item('e', 500), item('d', 400)], seenAt: 0, unseen: 5, hasMore: true });
  await act(async () => current.refresh());
  expect(current.items!.map((i) => i.id)).toEqual(['d', 'c']);
  expect(current.hasMore).toBe(true);
  await act(async () => current.loadMore());
  expect(activityApi).toHaveBeenLastCalledWith(300, 'c');
  expect(current.items!.map((i) => i.id)).toEqual(['d', 'c', 'b', 'a']);
  await act(async () => {
    for (const fn of listeners) fn({ t: 'activity.changed' });
  });
  expect(current.items!.map((i) => i.id)).toEqual(['e', 'd', 'c', 'b', 'a']);
  expect(current.hasMore).toBe(false);
});

it('drops a withdrawn reaction on an older page without discarding its neighbours', async () => {
  const first = { items: [item('d', 400), item('c', 300)], seenAt: 400, unseen: 0, hasMore: true };
  const older = { ...first, items: [item('a', 100)], hasMore: false };
  activityApi.mockReset().mockResolvedValueOnce(first)
    .mockResolvedValueOnce({ ...older, items: [{ ...item('b', 200), kind: 'message.reaction' }, item('a', 100)] })
    .mockResolvedValueOnce(first).mockResolvedValueOnce(older);
  await act(async () => current.refresh());
  await act(async () => current.loadMore());
  expect(current.items!.map(i => i.id)).toEqual(['d', 'c', 'b', 'a']);
  await act(async () => current.refresh());
  expect(current.items!.map(i => i.id)).toEqual(['d', 'c', 'a']);
});
