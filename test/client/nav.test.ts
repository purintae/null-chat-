import { act, createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NavProvider, useNav } from '@/client/nav/NavProvider';
import { parsePath, TAB_PATH, toPath, type Route } from '@/client/nav/routes';
import {
  afterPop,
  back,
  fromRoute,
  historyIndex,
  historyOp,
  pop,
  push,
  replace,
  switchTab,
  top,
  type NavState,
} from '@/client/nav/stack';

const room = (roomId: string): Route => ({ name: 'room', roomId });
const friend = (userId: string): Route => ({ name: 'friend', userId });
const tab = (t: NavState['tab']): Route => ({ name: 'tab', tab: t });
const CHATS: NavState = { tab: 'chats', stack: [] };
const FRIENDS: NavState = { tab: 'friends', stack: [] };

const ALL: Route[] = [
  tab('chats'),
  tab('friends'),
  tab('activity'),
  tab('more'),
  room('x'),
  room('a/b'),
  room('ห้อง 1?#%'),
  friend('u'),
  { name: 'addFriend' },
  { name: 'more', page: 'profile' },
  { name: 'more', page: 'password' },
  { name: 'more', page: 'devices' },
  { name: 'more', page: 'blocked' },
  { name: 'more', page: 'admin' },
  { name: 'install' },
  { name: 'addLink', username: 'jean-k3x9pq' },
  { name: 'signin' },
  { name: 'signinWait' },
];

describe('routes', () => {
  it('tab paths', () => expect(TAB_PATH).toEqual({ friends: '/friends', chats: '/', activity: '/activity', more: '/more' }));

  it('round-trips every route', () => {
    for (const r of ALL) expect(parsePath(toPath(r))).toEqual(r);
  });

  it('decodes encoded segments', () => {
    expect(parsePath('/add/jean-k3x9pq')).toEqual({ name: 'addLink', username: 'jean-k3x9pq' });
    expect(parsePath('/r/a%2Fb')).toEqual(room('a/b'));
  });

  it('encodes dynamic segments', () => {
    expect(toPath(room('a/b'))).toBe('/r/a%2Fb');
    expect(toPath(friend('a b'))).toBe('/u/a%20b');
  });

  it('tolerates a trailing slash', () => {
    expect(parsePath('/friends/')).toEqual(tab('friends'));
    expect(parsePath('/r/x/')).toEqual(room('x'));
  });

  it('falls back to the chats tab for unknown or malformed paths', () => {
    for (const p of ['', '/nope', '/r', '/r/', '/r/x/y', '/more/nope', '/friends/x', '/signin/x', '/r/%E0%A4%A', '/u/%'])
      expect(parsePath(p), p).toEqual(tab('chats'));
  });
});

describe('fromRoute (deep links)', () => {
  it('room sits on the chats list', () =>
    expect(fromRoute(room('x'))).toEqual({ state: { tab: 'chats', stack: [room('x')] }, seed: ['/', '/r/x'] }));

  it('another tab sits on chats', () => {
    expect(fromRoute(tab('friends'))).toEqual({ state: FRIENDS, seed: ['/', '/friends'] });
    expect(fromRoute(tab('chats'))).toEqual({ state: CHATS, seed: ['/'] });
  });

  it('friend page sits on the friends tab', () =>
    expect(fromRoute(friend('u'))).toEqual({ state: { tab: 'friends', stack: [friend('u')] }, seed: ['/', '/friends', '/u/u'] }));

  it.each<[Route, NavState['tab'], string[]]>([
    [{ name: 'addFriend' }, 'friends', ['/', '/friends', '/friends/add']],
    [{ name: 'more', page: 'devices' }, 'more', ['/', '/more', '/more/devices']],
    [{ name: 'install' }, 'more', ['/', '/more', '/install']],
    [{ name: 'addLink', username: 'jean-k3x9pq' }, 'chats', ['/', '/add/jean-k3x9pq']],
    [{ name: 'signin' }, 'chats', ['/', '/signin']],
  ])('%o opens on the %s tab', (r, t, seed) => expect(fromRoute(r)).toEqual({ state: { tab: t, stack: [r] }, seed }));

  it('waiting screen sits on the sign-in screen', () =>
    expect(fromRoute({ name: 'signinWait' })).toEqual({
      state: { tab: 'chats', stack: [{ name: 'signin' }, { name: 'signinWait' }] },
      seed: ['/', '/signin', '/signin/wait'],
    }));

  it('seed has one history entry per index and ends at the route', () => {
    for (const r of ALL) {
      const { state, seed } = fromRoute(r);
      expect(seed).toHaveLength(historyIndex(state) + 1);
      expect(seed.at(-1)).toBe(toPath(r));
      expect(top(state)).toEqual(r);
    }
  });
});

describe('stack', () => {
  it('top is the tab root when the stack is empty', () => {
    expect(top(FRIENDS)).toEqual(tab('friends'));
    expect(top({ tab: 'chats', stack: [room('x')] })).toEqual(room('x'));
  });

  it('push keeps the current tab', () =>
    expect(push({ tab: 'friends', stack: [friend('u')] }, room('r'))).toEqual({ tab: 'friends', stack: [friend('u'), room('r')] }));

  it('push of a tab route switches tab instead of stacking it', () => expect(push(CHATS, tab('more'))).toEqual({ tab: 'more', stack: [] }));

  it('push of the screen already on top returns the same state', () => {
    const s: NavState = { tab: 'chats', stack: [room('x')] };
    expect(push(s, room('x'))).toBe(s);
  });

  it('pop', () => {
    expect(pop({ tab: 'friends', stack: [friend('u'), room('r')] })).toEqual({ tab: 'friends', stack: [friend('u')] });
    expect(pop(FRIENDS)).toBe(FRIENDS);
  });

  it('back on an empty friends stack goes to chats', () => expect(back(FRIENDS)).toEqual({ state: CHATS, exit: false }));
  it('back on an empty chats stack exits', () => expect(back(CHATS)).toEqual({ state: CHATS, exit: true }));
  it('back with a stack pops', () =>
    expect(back({ tab: 'friends', stack: [friend('u'), room('r')] })).toEqual({ state: { tab: 'friends', stack: [friend('u')] }, exit: false }));

  it('switchTab', () => {
    expect(switchTab(CHATS, 'activity')).toEqual({ tab: 'activity', stack: [] });
    expect(switchTab(FRIENDS, 'friends')).toBe(FRIENDS);
  });

  it('switchTab with a stack returns the same state', () => {
    const s: NavState = { tab: 'chats', stack: [room('x')] };
    expect(switchTab(s, 'friends')).toBe(s);
  });

  it('replace swaps the top page, or opens like push on a tab root', () => {
    expect(replace({ tab: 'chats', stack: [{ name: 'signin' }] }, { name: 'signinWait' })).toEqual({ tab: 'chats', stack: [{ name: 'signinWait' }] });
    expect(replace(FRIENDS, friend('u'))).toEqual({ tab: 'friends', stack: [friend('u')] });
    expect(replace(FRIENDS, tab('more'))).toEqual({ tab: 'more', stack: [] });
  });

  it('historyIndex counts the chats base, the tab root and the stack', () => {
    expect(historyIndex(CHATS)).toBe(0);
    expect(historyIndex(FRIENDS)).toBe(1);
    expect(historyIndex({ tab: 'chats', stack: [room('x')] })).toBe(1);
    expect(historyIndex({ tab: 'friends', stack: [friend('u'), room('r')] })).toBe(3);
  });

  it('historyOp keeps chats as the base of history', () => {
    expect(historyOp('chats', 'friends')).toBe('push');
    expect(historyOp('friends', 'activity')).toBe('replace');
    expect(historyOp('friends', 'chats')).toBe('back');
    expect(historyOp('friends', 'friends')).toBe('replace');
    expect(historyOp('chats', 'chats')).toBe('replace');
  });
});

describe('afterPop', () => {
  it('one step back pops the stack', () => expect(afterPop({ tab: 'chats', stack: [room('x')] }, 0, '/')).toEqual(CHATS));
  it('one step back from another tab root lands on chats', () => expect(afterPop({ tab: 'activity', stack: [] }, 0, '/')).toEqual(CHATS));
  it('one step back keeps the tab the stack belongs to', () =>
    // A URL rebuild of /r/r would put the room on chats; the pop keeps it on friends.
    expect(afterPop({ tab: 'friends', stack: [room('r'), friend('v')] }, 2, '/r/r')).toEqual({ tab: 'friends', stack: [room('r')] }));
  it('forward rebuilds from the URL', () => expect(afterPop(CHATS, 1, '/r/x')).toEqual({ tab: 'chats', stack: [room('x')] }));
  it('an entry we did not write rebuilds from the URL', () => expect(afterPop(CHATS, null, '/friends')).toEqual(FRIENDS));
  it('a one-step entry whose URL does not match rebuilds from the URL', () =>
    expect(afterPop({ tab: 'chats', stack: [room('x')] }, 0, '/friends')).toEqual(FRIENDS));
});

let nav: ReturnType<typeof useNav>;
function Probe() {
  nav = useNav();
  return null;
}

/** Opens the app at `path` (a cold start: the entry is not ours yet) under StrictMode, which runs the seeding effect twice. */
function mountAt(path: string) {
  const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const root = createRoot(document.createElement('div'));
  beforeAll(async () => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    history.replaceState(null, '', path);
    const app = createElement(NavProvider, { initial: parsePath(path), children: createElement(Probe) });
    await act(async () => root.render(createElement(StrictMode, null, app)));
  });
  afterAll(async () => {
    await act(async () => root.unmount());
    g.IS_REACT_ACT_ENVIRONMENT = false;
  });
}

describe('NavProvider', () => {
  let base = 0;
  beforeAll(() => {
    base = history.length;
  });
  mountAt('/r/x');

  it('seeds the chats list under a deep-linked room', () => {
    expect(history.length).toBe(base + 1);
    expect(location.pathname).toBe('/r/x');
    expect(nav.route).toEqual(room('x'));
    expect(nav.depth).toBe(1);
  });

  it('in-page back closes the room and lands on the chats list', async () => {
    await act(async () => nav.back());
    expect(location.pathname).toBe('/');
    expect([nav.tab, nav.depth]).toEqual(['chats', 0]);
  });

  it('browser forward reopens the room', async () => {
    await act(async () => history.forward());
    expect(nav.route).toEqual(room('x'));
    await act(async () => history.back());
    expect(nav.route).toEqual(tab('chats'));
  });

  it('chats → friends → activity → back lands on chats', async () => {
    const len = history.length;
    await act(async () => nav.switchTab('friends'));
    expect([location.pathname, history.length]).toEqual(['/friends', len]); // push drops the forward room entry
    await act(async () => nav.switchTab('activity'));
    expect([location.pathname, history.length, nav.tab]).toEqual(['/activity', len, 'activity']);
    await act(async () => history.back());
    expect([location.pathname, nav.tab, nav.depth]).toEqual(['/', 'chats', 0]);
  });

  it('a room opened from a friend page stays on the friends tab; back twice returns to the tab root', async () => {
    await act(async () => nav.switchTab('friends'));
    await act(async () => nav.push(friend('u')));
    await act(async () => nav.push(room('r')));
    expect([location.pathname, nav.tab, nav.depth]).toEqual(['/r/r', 'friends', 2]);
    await act(async () => nav.back());
    expect([location.pathname, nav.route]).toEqual(['/u/u', friend('u')]);
    await act(async () => nav.back());
    expect([location.pathname, nav.tab, nav.depth]).toEqual(['/friends', 'friends', 0]);
    await act(async () => nav.switchTab('chats'));
    expect([location.pathname, nav.tab]).toEqual(['/', 'chats']);
  });

  it('replace swaps the top page without a new history entry', async () => {
    await act(async () => nav.push({ name: 'signin' }));
    const len = history.length;
    await act(async () => nav.replace({ name: 'signinWait' }));
    expect([location.pathname, history.length, nav.depth]).toEqual(['/signin/wait', len, 1]);
    await act(async () => nav.back());
    expect([location.pathname, nav.depth]).toEqual(['/', 0]);
  });
});

describe('NavProvider back guard', () => {
  /** happy-dom traverses at once; hold history.back() calls to model a traversal still in flight. */
  function holdBack() {
    const real = history.back.bind(history);
    let held = 0;
    const spy = vi.spyOn(history, 'back').mockImplementation(() => void held++);
    return {
      spy,
      release: () =>
        act(async () => {
          spy.mockRestore();
          for (; held > 0; held--) real();
        }),
    };
  }
  const OUR_BASE = { nullChatNav: 0 };

  mountAt('/r/x');

  it('a double in-page back on a deep link makes one traversal and stays in the app', async () => {
    const held = holdBack();
    await act(async () => {
      nav.back();
      nav.back();
    });
    expect(held.spy).toHaveBeenCalledTimes(1);
    await held.release();
    expect([location.pathname, nav.tab, nav.depth, history.state]).toEqual(['/', 'chats', 0, OUR_BASE]);
  });

  it('back() on the chats root does nothing (a back button still on screen after the popstate)', async () => {
    const spy = vi.spyOn(history, 'back');
    await act(async () => nav.back());
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expect([location.pathname, history.state]).toEqual(['/', OUR_BASE]);
  });

  it('a double tap on the chats tab from another tab makes one traversal', async () => {
    await act(async () => nav.switchTab('activity'));
    const held = holdBack();
    await act(async () => {
      nav.switchTab('chats');
      nav.switchTab('chats');
    });
    expect(held.spy).toHaveBeenCalledTimes(1);
    await held.release();
    expect([location.pathname, nav.tab, history.state]).toEqual(['/', 'chats', OUR_BASE]);
  });
});
