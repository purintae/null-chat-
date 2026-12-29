import { act, createElement, StrictMode, useEffect, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NavFromPage, NavProvider, useNav } from '@/client/nav/NavProvider';
import { parsePath, TAB_PATH, toPath, type Route } from '@/client/nav/routes';
import {
  afterPop,
  back,
  below,
  fromRoute,
  historyIndex,
  historyOp,
  navDirection,
  navDirectionWide,
  openWide,
  pop,
  push,
  replace,
  seedOf,
  switchTab,
  switchTabWide,
  top,
  wideHistoryOp,
  type NavState,
} from '@/client/nav/stack';

const room = (roomId: string): Route => ({ name: 'room', roomId });
const friend = (userId: string): Route => ({ name: 'friend', userId });
const tab = (t: NavState['tab']): Route => ({ name: 'tab', tab: t });
const viewer = (roomId: string, attachmentId: string): Route => ({ name: 'viewer', roomId, attachmentId });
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
  { name: 'newChat' },
  friend('u'),
  { name: 'addFriend' },
  { name: 'more', page: 'profile' },
  { name: 'more', page: 'password' },
  { name: 'more', page: 'devices' },
  { name: 'more', page: 'blocked' },
  { name: 'more', page: 'admin' },
  { name: 'more', page: 'notifications' },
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

  it('the viewer is /r/<room>/v/<attachment>', () => {
    expect(toPath(viewer('x', 'a1'))).toBe('/r/x/v/a1');
    expect(parsePath('/r/x/v/a1')).toEqual(viewer('x', 'a1'));
    expect(parsePath(toPath(viewer('a/b', 'c d')))).toEqual(viewer('a/b', 'c d'));
    expect(parsePath('/r/x/q/a1')).toEqual(tab('chats'));
  });

  it('the path opens the room with its list', () => {
    expect(parsePath('/r/x/scheduled')).toEqual({ name: 'room', roomId: 'x', scheduled: true });
    expect(parsePath('/r/a%2Fb/scheduled')).toEqual({ name: 'room', roomId: 'a/b', scheduled: true });
    // Never written back: a reload of the room does not open the list again.
    expect(toPath({ name: 'room', roomId: 'a/b', scheduled: true })).toBe('/r/a%2Fb');
    expect(fromRoute(parsePath('/r/x/scheduled')).seed).toEqual(['/', '/r/x']);
    expect(parsePath('/r/x/scheduled/y')).toEqual(tab('chats'));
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
    [{ name: 'newChat' }, 'chats', ['/', '/new']],
    [{ name: 'addFriend' }, 'friends', ['/', '/friends', '/friends/add']],
    [{ name: 'more', page: 'devices' }, 'more', ['/', '/more', '/more/devices']],
    [{ name: 'more', page: 'notifications' }, 'more', ['/', '/more', '/more/notifications']],
    [{ name: 'install' }, 'more', ['/', '/more', '/install']],
    [{ name: 'addLink', username: 'jean-k3x9pq' }, 'chats', ['/', '/add/jean-k3x9pq']],
    [{ name: 'signin' }, 'chats', ['/', '/signin']],
  ])('%o opens on the %s tab', (r, t, seed) => expect(fromRoute(r)).toEqual({ state: { tab: t, stack: [r] }, seed }));

  it('waiting screen sits on the sign-in screen', () =>
    expect(fromRoute({ name: 'signinWait' })).toEqual({
      state: { tab: 'chats', stack: [{ name: 'signin' }, { name: 'signinWait' }] },
      seed: ['/', '/signin', '/signin/wait'],
    }));

  it('seedOf any state: the chats base, the tab root unless chats, then each page', () => {
    expect(seedOf(CHATS)).toEqual(['/']);
    expect(seedOf({ tab: 'more', stack: [{ name: 'more', page: 'password' }] })).toEqual(['/', '/more', '/more/password']);
    expect(seedOf({ tab: 'chats', stack: [{ name: 'addLink', username: 'a' }, { name: 'signin' }] })).toEqual(['/', '/add/a', '/signin']);
  });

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
  it('below: the page under the top one, the tab root under a lone page, nothing on a root', () => {
    expect(below(CHATS)).toBeNull();
    expect(below({ tab: 'friends', stack: [friend('u')] })).toEqual(tab('friends'));
    expect(below({ tab: 'chats', stack: [room('r'), friend('u')] })).toEqual(room('r'));
  });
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

  it('replace with a tab route swaps a lone page over chats for that tab root (same history index)', () => {
    const link: NavState = { tab: 'chats', stack: [{ name: 'addLink', username: 'jean-k3x9pq' }] };
    expect(replace(link, tab('friends'))).toEqual(FRIENDS);
    expect(historyIndex(replace(link, tab('friends')))).toBe(historyIndex(link));
  });

  it('replace with a tab route leaves any other stack alone', () => {
    const link: NavState = { tab: 'chats', stack: [{ name: 'addLink', username: 'x' }] };
    const deep: NavState = { tab: 'chats', stack: [room('x'), friend('u')] };
    const onFriends: NavState = { tab: 'friends', stack: [friend('u')] };
    expect(replace(link, tab('chats'))).toBe(link); // chats root is one entry lower: that is back()
    expect(replace(deep, tab('friends'))).toBe(deep);
    expect(replace(onFriends, tab('more'))).toBe(onFriends);
  });

  it('navDirection: deeper or swapped pages push, shallower go back, tab changes cut', () => {
    const r = (stack: Route[], t: NavState['tab'] = 'chats'): NavState => ({ tab: t, stack });
    expect(navDirection(CHATS, r([room('x')]))).toBe('push');
    expect(navDirection(r([room('x')]), r([room('x'), friend('u')]))).toBe('push');
    expect(navDirection(r([{ name: 'newChat' }]), r([room('x')]))).toBe('push');
    expect(navDirection(r([room('x')]), CHATS)).toBe('back');
    expect(navDirection(r([friend('u'), room('x')], 'friends'), r([friend('u')], 'friends'))).toBe('back');
    expect(navDirection(CHATS, FRIENDS)).toBeNull();
    expect(navDirection(FRIENDS, CHATS)).toBeNull();
    expect(navDirection(r([{ name: 'addLink', username: 'x' }]), FRIENDS)).toBeNull();
    expect(navDirection(r([friend('u')], 'friends'), r([room('x')]))).toBeNull(); // a rebuild onto another tab
  });

  it('navDirectionWide: pages opened from the list cut; only a page stacked over the open one slides', () => {
    const r = (stack: Route[], t: NavState['tab'] = 'chats'): NavState => ({ tab: t, stack });
    const more = (page: 'devices' | 'notifications'): Route => ({ name: 'more', page });
    const install: Route = { name: 'install' };
    // From the list: opened, swapped for another, closed back to the empty main area.
    expect(navDirectionWide(CHATS, r([room('x')]))).toBeNull();
    expect(navDirectionWide(r([room('x')]), r([room('y')]))).toBeNull();
    expect(navDirectionWide(r([room('x')]), CHATS)).toBeNull();
    // From inside the open page: in, and out again on back.
    expect(navDirectionWide(r([more('notifications')], 'more'), r([more('notifications'), install], 'more'))).toBe('push');
    expect(navDirectionWide(r([more('notifications'), install], 'more'), r([more('notifications')], 'more'))).toBe('back');
    // A list row while a page is stacked swaps the whole stack: a cut.
    expect(navDirectionWide(r([more('notifications'), install], 'more'), r([more('devices')], 'more'))).toBeNull();
    // The viewer and a tab change cut, as on the phone.
    expect(navDirectionWide(r([room('x')]), r([room('x'), viewer('x', 'a')]))).toBeNull();
    expect(navDirectionWide(r([friend('u')], 'friends'), r([room('x')]))).toBeNull();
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

describe('viewer on the stack', () => {
  const inRoom: NavState = { tab: 'chats', stack: [room('x')] };
  const open: NavState = { tab: 'chats', stack: [room('x'), viewer('x', 'a')] };

  it('a deep link on a viewer path opens the room without the viewer', () =>
    expect(fromRoute(viewer('x', 'a'))).toEqual({ state: inRoom, seed: ['/', '/r/x'] }));

  it('pushes over the room, and back pops only the viewer', () => {
    expect(push(inRoom, viewer('x', 'a'))).toEqual(open);
    expect(back(open)).toEqual({ state: inRoom, exit: false });
    expect(below(open)).toEqual(room('x'));
  });

  it('opening and closing it does not animate a page', () => {
    expect(navDirection(inRoom, open)).toBeNull();
    expect(navDirection(open, inRoom)).toBeNull();
  });

  it('the edge swipe (popstate) closes the viewer and stays in the room', () =>
    expect(afterPop(open, 1, '/r/x')).toEqual(inRoom));
});

describe('wide', () => {
  it('opens a room on the chats tab, replacing whatever page was open', () => {
    expect(openWide(CHATS, room('a'))).toEqual({ tab: 'chats', stack: [room('a')] });
    expect(openWide({ tab: 'chats', stack: [room('a')] }, room('b'))).toEqual({ tab: 'chats', stack: [room('b')] });
    expect(openWide({ tab: 'friends', stack: [friend('u')] }, room('a'))).toEqual({ tab: 'chats', stack: [room('a')] });
  });
  it('opens other pages on the current tab as its only page', () => {
    expect(openWide(FRIENDS, friend('u'))).toEqual({ tab: 'friends', stack: [friend('u')] });
    expect(openWide({ tab: 'activity', stack: [] }, { name: 'more', page: 'devices' })).toEqual({ tab: 'activity', stack: [{ name: 'more', page: 'devices' }] });
  });
  it('stacks the viewer over its room', () => {
    expect(openWide({ tab: 'chats', stack: [room('a')] }, viewer('a', 'x'))).toEqual({ tab: 'chats', stack: [room('a'), viewer('a', 'x')] });
  });
  it('switches tab even over an open page, closing it', () => {
    expect(switchTabWide({ tab: 'chats', stack: [room('a')] }, 'friends')).toEqual(FRIENDS);
  });
  it('the screen already shown, or the tab already open, returns the same state', () => {
    const inRoom: NavState = { tab: 'chats', stack: [room('a')] };
    expect(openWide(inRoom, room('a'))).toBe(inRoom);
    expect(openWide(FRIENDS, tab('friends'))).toBe(FRIENDS);
    expect(switchTabWide(FRIENDS, 'friends')).toBe(FRIENDS);
  });
  it('a tab route is a tab switch', () => expect(openWide({ tab: 'chats', stack: [room('a')] }, tab('more'))).toEqual({ tab: 'more', stack: [] }));
  it('a tab tap over a page on that same tab closes the page', () =>
    expect(switchTabWide({ tab: 'friends', stack: [friend('u')] }, 'friends')).toEqual(FRIENDS));
  it('a page opened from an open page stacks over it; a room still opens alone on chats', () => {
    const notifications: Route = { name: 'more', page: 'notifications' };
    const onMore: NavState = { tab: 'more', stack: [notifications] };
    expect(openWide(onMore, { name: 'install' }, 'page')).toEqual({ tab: 'more', stack: [notifications, { name: 'install' }] });
    expect(openWide(onMore, { name: 'install' }, 'list')).toEqual({ tab: 'more', stack: [{ name: 'install' }] });
    expect(openWide(onMore, room('a'), 'page')).toEqual({ tab: 'chats', stack: [room('a')] });
    expect(openWide({ tab: 'friends', stack: [friend('u')] }, room('a'), 'page')).toEqual({ tab: 'chats', stack: [room('a')] });
    expect(openWide({ tab: 'chats', stack: [room('a')] }, viewer('a', 'x'), 'page')).toEqual({ tab: 'chats', stack: [room('a'), viewer('a', 'x')] });
    // On a tab root there is no page to open from: the page opens alone, as from the list.
    expect(openWide({ tab: 'more', stack: [] }, notifications, 'page')).toEqual(onMore);
    expect(openWide(onMore, notifications, 'page')).toBe(onMore);
  });
  it('wideHistoryOp: replace on the same tab and index, push for one more on the same tab, otherwise rewrite', () => {
    const inRoom = (id: string): NavState => ({ tab: 'chats', stack: [room(id)] });
    const onMore: NavState = { tab: 'more', stack: [{ name: 'more', page: 'notifications' }] };
    expect(wideHistoryOp(inRoom('a'), inRoom('b'))).toBe('replace');
    expect(wideHistoryOp(onMore, { tab: 'more', stack: [{ name: 'install' }] })).toBe('replace');
    expect(wideHistoryOp(inRoom('a'), { tab: 'chats', stack: [room('a'), viewer('a', 'x')] })).toBe('push');
    expect(wideHistoryOp(CHATS, inRoom('a'))).toBe('push');
    expect(wideHistoryOp(onMore, { tab: 'more', stack: [...onMore.stack, { name: 'install' }] })).toBe('push');
    // Every tab change rewrites, even at the same index: its pushState drops any forward entry
    // (a closed viewer's, say) that an in-place replaceState would leave behind.
    expect(wideHistoryOp(inRoom('a'), FRIENDS)).toBe('rewrite');
    expect(wideHistoryOp(FRIENDS, { tab: 'activity', stack: [] })).toBe('rewrite');
    expect(wideHistoryOp(FRIENDS, inRoom('a'))).toBe('rewrite');
    expect(wideHistoryOp(CHATS, FRIENDS)).toBe('rewrite');
    expect(wideHistoryOp(FRIENDS, CHATS)).toBe('rewrite');
    expect(wideHistoryOp({ tab: 'friends', stack: [friend('u')] }, inRoom('a'))).toBe('rewrite');
    expect(wideHistoryOp({ tab: 'friends', stack: [friend('u')] }, FRIENDS)).toBe('rewrite');
    expect(wideHistoryOp({ tab: 'chats', stack: [room('a'), viewer('a', 'x')] }, inRoom('b'))).toBe('rewrite');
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

/**
 * Opens the app at `path` (a cold start: the entry is not ours yet) under StrictMode, which runs the
 * seeding effect twice. `extra` renders next to the probe (a child that navigates as it mounts).
 */
function mountAt(path: string, extra?: () => ReactElement | null, wide = false) {
  const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const root = createRoot(document.createElement('div'));
  beforeAll(async () => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    history.replaceState(null, '', path);
    const children = [createElement(Probe, { key: 'probe' }), ...(extra ? [createElement(extra, { key: 'extra' })] : [])];
    const app = createElement(NavProvider, { initial: parsePath(path), wide, children });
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

  it('a tab tap while a back is in flight is ignored, so the back lands where it was going', async () => {
    await act(async () => nav.switchTab('friends'));
    const held = holdBack();
    await act(async () => nav.back()); // friends root → chats: a traversal
    const before = [location.pathname, history.length, history.state];
    await act(async () => nav.switchTab('activity'));
    // Nothing changed meanwhile (a replaceState here would be undone by the traversal's popstate).
    expect([location.pathname, history.length, history.state, nav.tab]).toEqual([...before, 'friends']);
    await held.release();
    expect([location.pathname, nav.tab, nav.depth, history.state]).toEqual(['/', 'chats', 0, OUR_BASE]);
  });

  it('a push while a back is in flight is ignored (it would land under the traversal)', async () => {
    await act(async () => nav.push(room('z')));
    const held = holdBack();
    await act(async () => nav.back());
    const len = history.length;
    await act(async () => nav.push(friend('u')));
    expect([location.pathname, history.length, nav.route]).toEqual(['/r/z', len, room('z')]);
    await held.release();
    expect([location.pathname, nav.tab, nav.depth, history.state]).toEqual(['/', 'chats', 0, OUR_BASE]);
    // Once it has landed, input works again.
    await act(async () => nav.push(friend('u')));
    expect(nav.route).toEqual(friend('u'));
    await act(async () => nav.back());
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

describe('NavProvider: a child that navigates as it mounts', () => {
  /** Opens a room from its mount effect, as the /add/ prompt or a deep link would. */
  function OpensRoom() {
    const n = useNav();
    useEffect(() => n.push(room('y')), [n.push]);
    return null;
  }
  mountAt('/', OpensRoom);

  it('keeps the page it opened: history is seeded before children navigate', () => {
    expect([location.pathname, nav.route, history.state]).toEqual(['/r/y', room('y'), { nullChatNav: 1 }]);
  });

  it('back from that page lands on the seeded chats base', async () => {
    await act(async () => nav.back());
    expect([location.pathname, nav.tab, nav.depth, history.state]).toEqual(['/', 'chats', 0, { nullChatNav: 0 }]);
  });
});

describe('NavProvider: replace on a deep-linked /add/ page', () => {
  mountAt('/add/jean-k3x9pq');

  it('becomes the friends tab root in place, and back still lands on chats', async () => {
    const len = history.length;
    await act(async () => nav.replace(tab('friends')));
    expect([location.pathname, history.length, nav.tab, nav.depth, history.state]).toEqual(['/friends', len, 'friends', 0, { nullChatNav: 1 }]);
    await act(async () => nav.back());
    expect([location.pathname, nav.tab, nav.depth]).toEqual(['/', 'chats', 0]);
  });
});

describe('NavProvider: layers over a page', () => {
  mountAt('/r/x');

  it('nav: back layers stack; the top one goes first and leaves the rest', async () => {
    const closed: string[] = [];
    const over = (name: string) => nav.interceptBack!(() => void closed.push(name));
    const back = async () => {
      closed.length = 0;
      await act(async () => history.back());
      return [closed.join(), location.pathname];
    };
    const offA = over('a');
    const offB = over('b');
    expect(await back()).toEqual(['b', '/r/x']);
    offB();
    expect(await back()).toEqual(['a', '/r/x']);
    // In any order, and once: what is taken away twice takes nothing else with it.
    const offC = over('c');
    const offD = over('d');
    offC();
    offC();
    offB();
    expect(await back()).toEqual(['d', '/r/x']);
    offD();
    expect(await back()).toEqual(['a', '/r/x']);
    offA();
    expect(await back()).toEqual(['', '/']);
    expect([nav.tab, nav.depth]).toEqual(['chats', 0]);
  });
});

describe('NavProvider view transitions', () => {
  /** Update callbacks the fake startViewTransition was given, run by the test when it chooses. */
  let updates: (() => void)[] = [];
  let finish: (() => void)[] = [];
  const html = document.documentElement;

  beforeAll(() => {
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      value: vi.fn((update: () => void) => {
        updates.push(update);
        return { finished: new Promise<void>((resolve) => finish.push(resolve)) };
      }),
    });
  });
  afterAll(() => {
    delete (document as { startViewTransition?: unknown }).startViewTransition;
  });
  const runUpdates = () =>
    act(async () => {
      for (const u of updates.splice(0)) u();
    });
  const finishAll = () =>
    act(async () => {
      for (const f of finish.splice(0)) f();
    });

  mountAt('/');

  it('a push marks <html> data-nav-dir="push" for the transition and clears it when it ends', async () => {
    await act(async () => nav.push(room('a')));
    expect(html.dataset.navDir).toBe('push');
    expect(nav.route).toEqual(tab('chats')); // the update waits for the transition's callback
    await runUpdates();
    expect(nav.route).toEqual(room('a'));
    await finishAll();
    expect(html.dataset.navDir).toBeUndefined();
  });

  it('a back marks "back"', async () => {
    await act(async () => nav.back());
    expect(html.dataset.navDir).toBe('back');
    await runUpdates();
    await finishAll();
    expect([nav.route, html.dataset.navDir]).toEqual([tab('chats'), undefined]);
  });

  it('a tab switch cuts: no transition', async () => {
    const calls = vi.mocked(document.startViewTransition).mock.calls.length;
    await act(async () => nav.switchTab('friends'));
    expect(vi.mocked(document.startViewTransition).mock.calls.length).toBe(calls);
    expect(nav.tab).toBe('friends');
    await act(async () => nav.switchTab('chats'));
    expect(nav.tab).toBe('chats');
  });

  it('a late transition callback shows the current state, not the one it was started for', async () => {
    await act(async () => nav.push(room('b'))); // transition pending: its callback has not run
    // The edge swipe back arrives before it runs (the browser animated it, so no transition).
    const swipe = new PopStateEvent('popstate', { state: { nullChatNav: 0 } });
    Object.defineProperty(swipe, 'hasUAVisualTransition', { value: true });
    history.replaceState({ nullChatNav: 0 }, '', '/');
    await act(async () => dispatchEvent(swipe));
    expect(nav.route).toEqual(tab('chats'));
    await runUpdates(); // the push's callback, late
    expect(nav.route).toEqual(tab('chats'));
    await finishAll();
  });

  it('reduced motion: no transition', async () => {
    const mm = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    const calls = vi.mocked(document.startViewTransition).mock.calls.length;
    await act(async () => nav.push(room('c')));
    expect(vi.mocked(document.startViewTransition).mock.calls.length).toBe(calls);
    expect([nav.route, html.dataset.navDir]).toEqual([room('c'), undefined]);
    mm.mockRestore();
  });
});

describe('NavProvider reset (signing in or out starts over)', () => {
  mountAt('/signin/wait');

  it('from the waiting screen to the chats list: the sign-in entries go, back stays in the app', async () => {
    expect([history.state, nav.depth]).toEqual([{ nullChatNav: 2 }, 2]);
    await act(async () => nav.reset(tab('chats')));
    expect([location.pathname, history.state, nav.tab, nav.depth]).toEqual(['/', { nullChatNav: 0 }, 'chats', 0]);
    // The base is the first entry again: back on it is the app's to ignore, not a way to /signin.
    const spy = vi.spyOn(history, 'back');
    await act(async () => nav.back());
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('to a page: history is seeded under it, as for a URL opened fresh', async () => {
    await act(async () => nav.switchTab('more'));
    await act(async () => nav.push({ name: 'more', page: 'password' }));
    await act(async () => nav.reset({ name: 'addLink', username: 'jean-k3x9pq' }));
    expect([location.pathname, history.state, nav.tab, nav.depth]).toEqual(['/add/jean-k3x9pq', { nullChatNav: 1 }, 'chats', 1]);
    await act(async () => nav.back());
    expect([location.pathname, history.state, nav.tab, nav.depth]).toEqual(['/', { nullChatNav: 0 }, 'chats', 0]);
  });

  it('a child that navigates while the reset walks back keeps its screen', async () => {
    await act(async () => nav.switchTab('activity'));
    // Hold the walk back, as a real browser does until its popstate.
    const real = history.go.bind(history);
    let held: number | null = null;
    const spy = vi.spyOn(history, 'go').mockImplementation((d?: number) => void (held = d ?? 0));
    await act(async () => {
      nav.reset({ name: 'addLink', username: 'jean-k3x9pq' });
      nav.replace(tab('friends')); // what the shell does with a pending /add/ link
      nav.back(); // ignored: a traversal is in flight
    });
    expect(held).toBe(-1);
    expect([nav.tab, nav.depth]).toEqual(['friends', 0]);
    spy.mockRestore();
    await act(async () => real(held!));
    expect([location.pathname, history.state, nav.tab, nav.depth]).toEqual(['/friends', { nullChatNav: 1 }, 'friends', 0]);
    await act(async () => nav.back());
    expect([location.pathname, nav.tab]).toEqual(['/', 'chats']);
  });

  it('a second reset before the first walk\'s popstate: still one walk, and history ends as the second one\'s (F-M5)', async () => {
    await act(async () => nav.switchTab('activity'));
    await act(async () => nav.push({ name: 'more', page: 'devices' }));
    expect([history.state, nav.tab, nav.depth]).toEqual([{ nullChatNav: 2 }, 'activity', 1]);
    // Hold the walk back, as a real browser does until its popstate (the rail's tab, then its avatar, in a quick pair).
    const real = history.go.bind(history);
    const held: number[] = [];
    const spy = vi.spyOn(history, 'go').mockImplementation((d?: number) => void held.push(d ?? 0));
    await act(async () => {
      nav.reset({ name: 'more', page: 'profile' });
      nav.reset({ name: 'friend', userId: 'u9' });
    });
    expect(held).toEqual([-2]);
    expect(nav.route).toEqual({ name: 'friend', userId: 'u9' });
    spy.mockRestore();
    await act(async () => real(held[0]));
    expect([location.pathname, history.state, nav.tab, nav.depth]).toEqual(['/u/u9', { nullChatNav: 2 }, 'friends', 1]);
    await act(async () => nav.back());
    expect([location.pathname, history.state, nav.tab, nav.depth]).toEqual(['/friends', { nullChatNav: 1 }, 'friends', 0]);
    await act(async () => nav.back());
    expect([location.pathname, nav.tab]).toEqual(['/', 'chats']);
  });

  it('from the base to another screen: history is rewritten in place, no walk', async () => {
    expect([nav.tab, nav.depth, history.state]).toEqual(['chats', 0, { nullChatNav: 0 }]);
    const spy = vi.spyOn(history, 'go');
    await act(async () => nav.reset({ name: 'addLink', username: 'jean-k3x9pq' }));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expect([location.pathname, history.state, nav.tab, nav.depth]).toEqual(['/add/jean-k3x9pq', { nullChatNav: 1 }, 'chats', 1]);
    await act(async () => nav.back());
    expect([location.pathname, history.state, nav.depth]).toEqual(['/', { nullChatNav: 0 }, 0]);
  });

  it('a walk back whose popstate never comes: the next back is the person\'s, not swallowed', async () => {
    await act(async () => nav.switchTab('activity'));
    const go = vi.spyOn(history, 'go').mockImplementation(() => {}); // the walk is lost
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => nav.reset({ name: 'addLink', username: 'jean-k3x9pq' }));
    expect(go).toHaveBeenCalledWith(-1);
    await act(async () => vi.advanceTimersByTime(1000));
    vi.useRealTimers();
    go.mockRestore();
    // History still holds '/' then '/activity'; back now goes down to the base like any back.
    await act(async () => nav.back());
    expect([location.pathname, history.state, nav.tab, nav.depth]).toEqual(['/', { nullChatNav: 0 }, 'chats', 0]);
  });

  it('to the state already shown: nothing happens', async () => {
    const len = history.length;
    const spy = vi.spyOn(history, 'go');
    await act(async () => nav.reset(tab('chats')));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expect([history.length, history.state]).toEqual([len, { nullChatNav: 0 }]);
  });
});

describe('NavProvider: a notification click while the app is open', () => {
  // happy-dom has no service worker container: a stub the worker's `open` message is dispatched on.
  const sw = new EventTarget();
  beforeAll(() => {
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: sw });
  });
  afterAll(() => {
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  });
  mountAt('/');
  const click = (data: unknown) => act(async () => void sw.dispatchEvent(new MessageEvent('message', { data })));
  const open = (url: string) => click({ t: 'open', url });

  it('on a chats root it opens the tab, as before', async () => {
    await open('/activity');
    expect([location.pathname, nav.tab, nav.depth]).toEqual(['/activity', 'activity', 0]);
  });

  it('from a stacked page of the More tab it lands on the tab root, and back reaches chats', async () => {
    await act(async () => nav.switchTab('more'));
    await act(async () => nav.push({ name: 'more', page: 'notifications' }));
    expect(nav.depth).toBe(1);
    await open('/activity');
    expect([location.pathname, nav.tab, nav.depth]).toEqual(['/activity', 'activity', 0]);
    await act(async () => nav.back());
    expect([location.pathname, history.state, nav.tab, nav.depth]).toEqual(['/', { nullChatNav: 0 }, 'chats', 0]);
  });

  it('inside a room it opens the other room on top, over the chats base', async () => {
    await act(async () => nav.push(room('a')));
    await open('/r/b');
    expect([location.pathname, nav.route, nav.depth]).toEqual(['/r/b', room('b'), 1]);
    await act(async () => nav.back());
    expect([location.pathname, nav.tab, nav.depth]).toEqual(['/', 'chats', 0]);
  });

  it('the screen already shown: nothing happens', async () => {
    await act(async () => nav.push(room('a')));
    const len = history.length;
    await open('/r/a');
    expect([history.length, nav.route]).toEqual([len, room('a')]);
    await act(async () => nav.back());
  });

  it('only the room that is on screen hears of its own notification, and nothing is drawn again for it', async () => {
    const heard = vi.fn();
    const off = nav.onRoomReopened!(heard);
    await act(async () => nav.push(room('a')));
    const before = nav;
    await open('/r/a');
    expect(heard).toHaveBeenCalledTimes(1);
    expect(nav).toBe(before);
    // Another room, a tab, and a room under a picture.
    await open('/r/b');
    await open('/activity');
    await open('/r/b');
    await act(async () => nav.push(viewer('b', 'x')));
    await open('/r/b');
    expect(nav.route).toEqual(room('b'));
    expect(heard).toHaveBeenCalledTimes(1);
    off();
    await open('/r/b');
    expect(heard).toHaveBeenCalledTimes(1);
    await act(async () => nav.back());
  });

  it('a message that is not an open, or points off the origin, changes nothing', async () => {
    const before = [location.pathname, nav.tab, nav.depth, history.length];
    await click({ t: 'other', url: '/activity' });
    await click('/activity');
    await click(null);
    await open('https://evil.example/activity');
    await open('//evil.example/activity');
    expect([location.pathname, nav.tab, nav.depth, history.length]).toEqual(before);
  });
});

describe('NavProvider: the viewer', () => {
  mountAt('/r/x');

  it('back in the viewer closes it without leaving the room', async () => {
    const len = history.length;
    await act(async () => nav.push(viewer('x', 'a')));
    expect([location.pathname, history.length, nav.depth, nav.route]).toEqual(['/r/x/v/a', len + 1, 2, viewer('x', 'a')]);
    expect(nav.below).toEqual(room('x'));
    await act(async () => nav.back());
    expect([location.pathname, nav.depth, nav.route]).toEqual(['/r/x', 1, room('x')]);
  });

  it('the system back (popstate) does the same', async () => {
    await act(async () => nav.push(viewer('x', 'b')));
    await act(async () => history.back());
    expect([location.pathname, nav.depth, nav.route]).toEqual(['/r/x', 1, room('x')]);
  });
});

describe('NavProvider: a reload on a viewer URL', () => {
  const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const root = createRoot(document.createElement('div'));
  let len = 0;
  beforeAll(async () => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    // History as it stands after a reload: the base, the room and the viewer, all ours.
    history.replaceState({ nullChatNav: 0 }, '', '/');
    history.pushState({ nullChatNav: 1 }, '', '/r/x');
    history.pushState({ nullChatNav: 2 }, '', '/r/x/v/a');
    len = history.length;
    const app = createElement(NavProvider, { initial: parsePath('/r/x/v/a'), wide: false, children: createElement(Probe) });
    await act(async () => root.render(createElement(StrictMode, null, app)));
  });
  afterAll(async () => {
    await act(async () => root.unmount());
    g.IS_REACT_ACT_ENVIRONMENT = false;
  });

  it('opens the room, writes no extra history entries, and back walks to the chats base', async () => {
    await vi.waitFor(() => expect(location.pathname).toBe('/r/x'));
    expect(history.length).toBe(len);
    expect([nav.depth, nav.route]).toEqual([1, room('x')]);
    await act(async () => nav.back());
    expect([location.pathname, nav.tab, nav.depth]).toEqual(['/', 'chats', 0]);
    expect(history.state).toEqual({ nullChatNav: 0 });
  });
});

describe('NavProvider wide', () => {
  mountAt('/', undefined, true);

  it('opening room a then room b swaps the room in place, and back lands on the chats list', async () => {
    await act(async () => nav.push(room('a')));
    expect([location.pathname, nav.tab, nav.depth]).toEqual(['/r/a', 'chats', 1]);
    const len = history.length;
    await act(async () => nav.push(room('b')));
    expect([location.pathname, history.length, nav.route, nav.depth]).toEqual(['/r/b', len, room('b'), 1]);
    await act(async () => nav.back());
    expect([location.pathname, nav.tab, nav.depth, history.state]).toEqual(['/', 'chats', 0, { nullChatNav: 0 }]);
  });

  it('a room opened from a friend page goes to the chats tab, and back lands on the chats list', async () => {
    await act(async () => nav.switchTab('friends'));
    await act(async () => nav.push(friend('u')));
    expect([location.pathname, nav.tab, nav.depth]).toEqual(['/u/u', 'friends', 1]);
    await act(async () => nav.push(room('a')));
    expect([location.pathname, nav.tab, nav.depth, history.state]).toEqual(['/r/a', 'chats', 1, { nullChatNav: 1 }]);
    await act(async () => nav.back());
    expect([location.pathname, nav.tab, nav.depth, history.state]).toEqual(['/', 'chats', 0, { nullChatNav: 0 }]);
  });

  it('a tab tap over an open room closes it and opens that tab, and back lands on chats', async () => {
    await act(async () => nav.push(room('a')));
    await act(async () => nav.switchTab('friends'));
    expect([location.pathname, nav.tab, nav.depth, history.state]).toEqual(['/friends', 'friends', 0, { nullChatNav: 1 }]);
    await act(async () => nav.back());
    expect([location.pathname, nav.tab, nav.depth, history.state]).toEqual(['/', 'chats', 0, { nullChatNav: 0 }]);
  });

  it('a page opened from another tab root replaces the page open there, on that tab', async () => {
    await act(async () => nav.switchTab('activity'));
    await act(async () => nav.push(friend('u')));
    expect([location.pathname, nav.tab, nav.depth, history.state]).toEqual(['/u/u', 'activity', 1, { nullChatNav: 2 }]);
    const len = history.length;
    await act(async () => nav.push({ name: 'more', page: 'devices' }));
    expect([location.pathname, history.length, nav.tab, nav.depth]).toEqual(['/more/devices', len, 'activity', 1]);
    await act(async () => nav.back());
    expect([location.pathname, nav.tab, nav.depth]).toEqual(['/activity', 'activity', 0]);
    await act(async () => nav.back());
    expect([location.pathname, nav.tab, nav.depth, history.state]).toEqual(['/', 'chats', 0, { nullChatNav: 0 }]);
  });

  it('the viewer stacks over its room, and back closes only the viewer', async () => {
    await act(async () => nav.push(room('a')));
    const len = history.length;
    await act(async () => nav.push(viewer('a', 'x')));
    expect([location.pathname, history.length, nav.depth]).toEqual(['/r/a/v/x', len + 1, 2]);
    await act(async () => nav.back());
    expect([location.pathname, nav.route, nav.depth]).toEqual(['/r/a', room('a'), 1]);
    await act(async () => nav.back());
    expect([location.pathname, nav.depth]).toEqual(['/', 0]);
  });
});

describe('NavProvider wide: a deep-linked room', () => {
  mountAt('/r/a', undefined, true);

  it('opens on the chats tab, and back lands on the chats list', async () => {
    expect([location.pathname, nav.tab, nav.route]).toEqual(['/r/a', 'chats', room('a')]);
    await act(async () => nav.back());
    expect([location.pathname, nav.tab, nav.depth, history.state]).toEqual(['/', 'chats', 0, { nullChatNav: 0 }]);
  });
});

describe('NavProvider wide: a notification tap while another tab is open', () => {
  mountAt('/', undefined, true);

  it('reset to a room from the activity tab lands on the chats tab with the room, and back on the chats list', async () => {
    await act(async () => nav.switchTab('activity'));
    await act(async () => nav.reset(room('a')));
    expect([location.pathname, nav.tab, nav.route, history.state]).toEqual(['/r/a', 'chats', room('a'), { nullChatNav: 1 }]);
    await act(async () => nav.back());
    expect([location.pathname, nav.tab, nav.depth, history.state]).toEqual(['/', 'chats', 0, { nullChatNav: 0 }]);
  });
});

describe('NavProvider: the window crosses the wide edge while open', () => {
  const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const root = createRoot(document.createElement('div'));
  let mounts = 0;
  function Counter() {
    useEffect(() => void mounts++, []);
    return null;
  }
  const render = (wide: boolean) =>
    act(async () =>
      root.render(
        createElement(
          StrictMode,
          null,
          createElement(NavProvider, { initial: parsePath('/'), wide, children: [createElement(Probe, { key: 'p' }), createElement(Counter, { key: 'c' })] }),
        ),
      ),
    );
  beforeAll(async () => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    history.replaceState(null, '', '/');
    await render(true);
  });
  afterAll(async () => {
    await act(async () => root.unmount());
    g.IS_REACT_ACT_ENVIRONMENT = false;
  });

  it('keeps the open room and tab, does not remount, and follows the new width\'s rules', async () => {
    await act(async () => nav.push(room('a')));
    const before = [mounts, history.length, history.state];
    await render(false);
    expect([location.pathname, nav.tab, nav.route, nav.depth]).toEqual(['/r/a', 'chats', room('a'), 1]);
    expect([mounts, history.length, history.state]).toEqual(before);
    // Narrow: the tab bar is hidden over a page, so a tab switch is refused, as on the phone.
    await act(async () => nav.switchTab('friends'));
    expect([location.pathname, nav.route]).toEqual(['/r/a', room('a')]);
    await render(true);
    await act(async () => nav.switchTab('friends'));
    expect([location.pathname, nav.tab, nav.depth]).toEqual(['/friends', 'friends', 0]);
    expect(mounts).toBe(before[0]);
  });
});

describe('NavProvider wide: a page opened from inside an open page', () => {
  let pageNav: ReturnType<typeof useNav>;
  function PageProbe() {
    pageNav = useNav();
    return null;
  }
  const InPage = () => createElement(NavFromPage, null, createElement(PageProbe));
  mountAt('/more/notifications', InPage, true);

  it('stacks over the open page with a new history entry, and back returns to that page', async () => {
    expect([nav.tab, nav.route, nav.depth]).toEqual(['more', { name: 'more', page: 'notifications' }, 1]);
    const len = history.length;
    await act(async () => pageNav.push({ name: 'install' }));
    expect([location.pathname, history.length, nav.tab, nav.depth, history.state]).toEqual(['/install', len + 1, 'more', 2, { nullChatNav: 3 }]);
    expect(nav.below).toEqual({ name: 'more', page: 'notifications' });
    await act(async () => nav.back());
    expect([location.pathname, nav.tab, nav.depth, nav.route]).toEqual(['/more/notifications', 'more', 1, { name: 'more', page: 'notifications' }]);
  });

  it('the same push from outside it (the list) replaces the open page', async () => {
    // Swapped in place: no walk, the same entry index. (history.length is no use here: happy-dom
    // drops forward entries on replaceState, and the closed /install entry is one.)
    const go = vi.spyOn(history, 'go');
    await act(async () => nav.push({ name: 'install' }));
    expect(go).not.toHaveBeenCalled();
    go.mockRestore();
    expect([location.pathname, history.state, nav.tab, nav.depth]).toEqual(['/install', { nullChatNav: 2 }, 'more', 1]);
    await act(async () => nav.back());
    expect([location.pathname, nav.tab, nav.depth]).toEqual(['/more', 'more', 0]);
  });
});

describe('NavProvider narrow: NavFromPage changes nothing', () => {
  let pageNav: ReturnType<typeof useNav>;
  function PageProbe() {
    pageNav = useNav();
    return null;
  }
  mountAt('/more/notifications', () => createElement(NavFromPage, null, createElement(PageProbe)));

  it('a push inside it stacks as any push does on the phone', async () => {
    await act(async () => pageNav.push(room('a')));
    expect([location.pathname, nav.tab, nav.depth]).toEqual(['/r/a', 'more', 2]);
    await act(async () => nav.back());
    expect([location.pathname, nav.depth]).toEqual(['/more/notifications', 1]);
  });
});

describe('NavProvider wide: which history call each change makes', () => {
  mountAt('/', undefined, true);
  /** Spies (calling through) on the three ways history can move, around one change. */
  async function calls(change: () => void) {
    const replace = vi.spyOn(history, 'replaceState');
    const push = vi.spyOn(history, 'pushState');
    const go = vi.spyOn(history, 'go');
    await act(async () => change());
    const out = { replace: replace.mock.calls.map((c) => c[2]), push: push.mock.calls.map((c) => c[2]), go: go.mock.calls.map((c) => c[0]) };
    replace.mockRestore();
    push.mockRestore();
    go.mockRestore();
    return out;
  }

  it('room a → room b on chats is one replaceState', async () => {
    await act(async () => nav.push(room('a')));
    expect(await calls(() => nav.push(room('b')))).toEqual({ replace: ['/r/b'], push: [], go: [] });
  });

  it('a tab tap over an open room walks to the base and rewrites (no in-place replaceState)', async () => {
    expect(await calls(() => nav.switchTab('friends'))).toEqual({ replace: ['/'], push: ['/friends'], go: [-1] });
    expect([location.pathname, nav.tab, nav.depth, history.state]).toEqual(['/friends', 'friends', 0, { nullChatNav: 1 }]);
  });

  it('one tab root to another walks to the base and rewrites too', async () => {
    await act(async () => nav.switchTab('activity'));
    expect(await calls(() => nav.switchTab('friends'))).toEqual({ replace: ['/'], push: ['/friends'], go: [-1] });
    expect([location.pathname, nav.tab, history.state]).toEqual(['/friends', 'friends', { nullChatNav: 1 }]);
    await act(async () => nav.back());
    expect([location.pathname, nav.tab, history.state]).toEqual(['/', 'chats', { nullChatNav: 0 }]);
  });
});
