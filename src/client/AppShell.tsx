import { lazy, memo, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityProvider, useActivity } from './activity';
import { api } from './api';
import { LoginApprovalDialog } from './components/LoginApprovalDialog';
import { peerDisplayName } from './copy';
import { sendAddLinkRequest } from './lib/friends';
import { otherRoomToast } from './lib/otherRoomToast';
import { short } from './lib/room';
import { useNav } from './nav/NavProvider';
import { toPath, type MorePage, type Route, type Tab } from './nav/routes';
import { Activity, AddFriend, Admin, Blocked, Devices, FriendPage, FriendPicker, Notifications, Password, preloadPages, Profile, Room } from './pages';
import { RoomsProvider, useRoomActions, useTotalUnread } from './rooms';
import { Chats } from './screens/Chats';
import { Friends } from './screens/Friends';
import { More } from './screens/More';
import { useSession, type PendingAdd } from './session';
import { ConfirmProvider, useConfirm } from './ui/confirm';
import { LoadError, LoadFailed, Loading } from './ui/LoadError';
import { Screen } from './ui/Screen';
import { TAB_LABEL, TabBar } from './ui/TabBar';
import { AppToaster, failedToast, toast } from './ui/toast';
import { LargeTitleBar, NavBar } from './ui/TopBar';
import { Install } from './wayIn';

/** The viewer is its own chunk: it is only needed once a picture or video is opened. */
const Viewer = lazy(() => import('./components/Viewer').then((m) => ({ default: m.Viewer })));

/** Signed-in frame: the four tab roots, the page stacked over them and the tab bar (spec 5.1). */
export function AppShell() {
  return (
    <RoomsProvider>
      <ActivityProvider>
        <ConfirmProvider>
          <Shell />
          <AppToaster />
        </ConfirmProvider>
      </ActivityProvider>
    </RoomsProvider>
  );
}

/** Spec 5.1 order; the DOM order of the roots does not matter (one shows at a time). */
const TABS: readonly Tab[] = ['friends', 'chats', 'activity', 'more'];

/**
 * Every tab root stays mounted once opened (hidden, never unmounted), so its scroll position
 * survives tab switches and pages. The top page renders over the current root, which is hidden
 * too: the glass kit works from the DOM, so a root left under the page (even invisible) showed its
 * sticky title through the page's clear back button and melted its own glass buttons into the
 * page's. The page transition keeps the root's old picture on screen while a page slides over it.
 * The tab bar shows only on a root. On a wide screen it is one centred column.
 */
function Shell() {
  const nav = useNav();
  const totalUnread = useTotalUnread();
  const { unseen } = useActivity();
  usePendingAdd();
  useLogoutFailedToast();
  useOtherRoomToast();
  usePreloadPages();

  // A root mounts the first time its tab opens (as the old tabs did), then stays.
  const [opened, setOpened] = useState<ReadonlySet<Tab>>(() => new Set([nav.tab]));
  if (!opened.has(nav.tab)) setOpened(new Set(opened).add(nav.tab));

  // A viewer is no page: the room it opened from stays where it is (mounted, scrolled, its tile in
  // place) and the viewer lies over it. The page under it is then the one that counts for focus too.
  const viewer = nav.route.name === 'viewer' ? nav.route : null;
  const pageRoute = viewer ? nav.below : nav.route;
  const page = nav.depth > 0 && pageRoute ? <Page route={pageRoute} /> : null;
  const pageKey = nav.depth > 0 && pageRoute ? toPath(pageRoute) : null;
  const lastFocus = useRef<Partial<Record<Tab, HTMLElement>>>({});
  const covered = useRef(false);

  useEffect(() => {
    // A new page takes the focus itself (PageFrame).
    if (pageKey !== null) covered.current = true;
    else if (covered.current) {
      // Back on the root: focus goes back to what had it there (the row that opened the page).
      covered.current = false;
      const el = lastFocus.current[nav.tab];
      if (el?.isConnected) el.focus({ preventScroll: true });
    }
  }, [pageKey, nav.tab]);

  return (
    // overflow-clip, not hidden: the tab bar's glass lens canvas reaches past the bottom edge, and a
    // hidden-overflow box is still a scroll container that focus can scroll (the whole app shifted up).
    <div className="app-shell relative mx-auto w-full max-w-[560px] overflow-clip min-[600px]:border-x min-[600px]:border-line">
      {TABS.map((t) => (
        <div
          key={t}
          hidden={t !== nav.tab || page !== null}
          onFocus={(event) => {
            if (event.target instanceof HTMLElement) lastFocus.current[t] = event.target;
          }}
          className="absolute inset-0"
        >
          {opened.has(t) && (
            // A root in its own chunk (the activity tab) is the page's background until its code is in,
            // and "โหลดไม่สำเร็จ" under its title if it cannot load; the tab bar and the other roots stay.
            <LoadFailed failed={<TabRootFailed tab={t} />}>
              <Suspense fallback={<div className="h-full bg-bg" />}>
                <TabRoot tab={t} />
              </Suspense>
            </LoadFailed>
          )}
        </div>
      ))}
      {page && pageKey !== null && (
        // One boundary per page (keyed): a lazy page (the install guide) shows its bar and "กำลังโหลด…"
        // until its code is in, or "โหลดไม่สำเร็จ" if it cannot load.
        <LoadFailed key={pageKey} failed={<PageState><LoadError title="โหลดไม่สำเร็จ" onRetry={() => location.reload()} /></PageState>}>
          <Suspense fallback={<PageState><Loading /></PageState>}>
            {/* inert under the viewer: nothing of the room takes focus or is read while it is covered. */}
            <PageFrame inert={viewer !== null}>{page}</PageFrame>
          </Suspense>
        </LoadFailed>
      )}
      {viewer && (
        <Suspense fallback={<div aria-hidden className="absolute inset-0 z-40 bg-media-bg" />}>
          <Viewer key={viewer.roomId} roomId={viewer.roomId} attachmentId={viewer.attachmentId} />
        </Suspense>
      )}
      {nav.depth === 0 && (
        <div className="absolute inset-x-0 bottom-0 z-20">
          {/* On its own tab the activity list is on screen and marks itself seen: no count there
              (it would flash between an item arriving and the seen mark). */}
          <TabBar tab={nav.tab} onChange={nav.switchTab} badges={{ chats: totalUnread, activity: nav.tab === 'activity' ? 0 : unseen }} />
        </div>
      )}
      <LoginApprovalDialog />
    </div>
  );
}

const PAGE = 'nav-page absolute inset-0 z-30 bg-bg outline-none';

/**
 * A page over the tab root. It mounts together with the page's content (the Suspense boundary is
 * outside it), and then focuses the page's title (or the page), so keyboard and screen reader users
 * start there: for a lazy page that is its own title, never the "กำลังโหลด…" shown before it.
 */
function PageFrame({ inert, children }: { inert: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const target = el?.querySelector<HTMLElement>('h1') ?? el;
    if (target && !target.hasAttribute('tabindex')) target.tabIndex = -1;
    target?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={ref} inert={inert} className={PAGE}>
      {children}
    </div>
  );
}

/** In place of a tab root whose code could not load: its large title, and "โหลดไม่สำเร็จ" with ลองใหม่ (a reload). */
function TabRootFailed({ tab }: { tab: Tab }) {
  return (
    <Screen tabBar bar={<LargeTitleBar title={TAB_LABEL[tab]} />}>
      <LoadError title="โหลดไม่สำเร็จ" onRetry={() => location.reload()} />
    </Screen>
  );
}

/** In place of a page whose code is still loading, or could not load: a bar to go back with, and what happened. */
function PageState({ children }: { children: ReactNode }) {
  const nav = useNav();
  return (
    <div className={PAGE}>
      <Screen bar={<NavBar onBack={nav.back} />}>{children}</Screen>
    </div>
  );
}

/**
 * A tab root. Memoized: the shell re-renders with the chats tab's count and every navigation, and a
 * root that is not on screen (or one that is) has nothing to draw again for those; each reads what it
 * shows from its own contexts.
 */
const TabRoot = memo(function TabRoot({ tab }: { tab: Tab }) {
  switch (tab) {
    case 'chats':
      return <Chats />;
    case 'friends':
      return <Friends />;
    case 'activity':
      return <Activity />;
    case 'more':
      return <More />;
  }
});

const MORE_PAGE: Record<MorePage, () => ReactNode> = {
  profile: () => <Profile />,
  password: () => <Password />,
  devices: () => <Devices />,
  blocked: () => <Blocked />,
  admin: () => <Admin />,
  notifications: () => <Notifications />,
};

/** The page on top of the stack. Signed-out routes (/add/, /signin) have none here: the shell leaves them. */
function Page({ route }: { route: Route }) {
  switch (route.name) {
    case 'room':
      return <Room key={route.roomId} roomId={route.roomId} />;
    case 'newChat':
      return <FriendPicker />;
    case 'addFriend':
      return <AddFriend />;
    // The same page from a friends-tab row and from a room's title.
    case 'friend':
      return <FriendPage key={route.userId} userId={route.userId} />;
    case 'more':
      return MORE_PAGE[route.page]();
    // From เพิ่มเติม: the guide as a page, without "ใช้ใน Safari ต่อ" (spec 6.1, 14).
    case 'install':
      return <InstallPage />;
    default:
      return null;
  }
}

/** The install guide is in the way-in chunk (wayIn.ts): the shell's page boundary shows "กำลังโหลด…" until it is in. */
function InstallPage() {
  const nav = useNav();
  return <Install reader="signedIn" onBack={nav.back} />;
}

const ADD_LINK_TOAST = 'add-link';

/**
 * A `/add/:username` link (spec 6.3): the friends tab replaces the link's page at once, so no
 * stale /add/ URL is left behind. A user who was already signed in confirms first (false or a
 * dismissed dialog sends nothing); one who signed up from the link sends at once. Any answer from
 * the server reads the same "ส่งคำขอแล้ว", so nobody can probe which usernames exist; only a request
 * that got no answer (offline, a server error, rate limited) says so, with ลองใหม่.
 * A signed-out screen's URL while signed in (/signin, a stale /add/) goes back to the chats list.
 */
function usePendingAdd() {
  const { replace, back, route } = useNav();
  const confirm = useConfirm();
  const { pendingAdd, clearPendingAdd } = useSession();
  const handled = useRef<PendingAdd | null>(null);

  useEffect(() => {
    if (!pendingAdd || handled.current === pendingAdd) return;
    handled.current = pendingAdd;
    const { username } = pendingAdd;
    replace({ name: 'tab', tab: 'friends' });
    void (async () => {
      if (pendingAdd.confirm) {
        const answer = await confirm({ title: `ส่งคำขอเป็นเพื่อนถึง ${username}?`, confirmLabel: 'ส่งคำขอ', cancelLabel: 'ยกเลิก' });
        if (answer !== true) {
          clearPendingAdd();
          return;
        }
      }
      // The retry keeps the username; one toast for the link, updated in place by a retry.
      await sendAddLinkRequest(() => api.requestFriend(username), {
        sent: () => toast('ส่งคำขอแล้ว', { id: ADD_LINK_TOAST }),
        failed: (err, retry) => failedToast(err, ADD_LINK_TOAST, () => void retry()),
      });
      clearPendingAdd();
    })();
  }, [pendingAdd, clearPendingAdd, confirm, replace]);

  // By name: /signin/wait pops to /signin, which must go back once more.
  const routeName = route.name;
  useEffect(() => {
    if ((routeName === 'addLink' || routeName === 'signin' || routeName === 'signinWait') && !pendingAdd) back();
  }, [routeName, pendingAdd, back]);
}

/**
 * A new message in another room (spec 7.2): a toast at the top with the sender's name, one line of
 * the message and "เปิด", which opens that room (the toast itself is not the button: a press on the
 * kit's pile opens the list). `otherRoomToast` decides when; one toast per room, updated in place
 * while it shows.
 */
function useOtherRoomToast() {
  const nav = useNav();
  const { me, subscribe } = useSession();
  // The rooms list is read as each frame arrives: the shell does not re-render with the list.
  const { currentRooms } = useRoomActions();
  const latest = useRef({ nav });
  useEffect(() => {
    latest.current = { nav };
  });

  const meId = me.id;
  useEffect(
    () =>
      subscribe((m) => {
        if (m.t !== 'events') return;
        const { nav } = latest.current;
        const room = currentRooms()?.find((r) => r.id === m.roomId);
        const message = otherRoomToast({
          events: m.events,
          roomId: m.roomId,
          meId,
          openRoomId: nav.route.name === 'room' || nav.route.name === 'viewer' ? nav.route.roomId : null,
          chatsRootShowing: nav.depth === 0 && nav.tab === 'chats',
          room,
          visible: document.visibilityState === 'visible',
        });
        if (!message || !room?.peer) return;
        const roomId = m.roomId;
        toast(peerDisplayName(room.peer), {
          id: `room:${roomId}`,
          // One line (spec 7.2), cut where the toast ends, not at a character count.
          description: <span className="line-clamp-1 [overflow-wrap:anywhere]">{short(message.text, 120)}</span>,
          action: { label: 'เปิด', onAction: () => latest.current.nav.push({ name: 'room', roomId }) },
        });
      }),
    [subscribe, meId, currentRooms],
  );
}

/**
 * Once the shell is on screen, the pages in their own chunks (pages.ts) are fetched while the browser
 * is idle, so opening one later renders it at once. Without requestIdleCallback (Safari): a short timer.
 */
function usePreloadPages() {
  useEffect(() => {
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(preloadPages, { timeout: 3000 });
      return () => cancelIdleCallback(id);
    }
    const timer = setTimeout(preloadPages, 500);
    return () => clearTimeout(timer);
  }, []);
}

/** Spec 12: a failed sign-out is a toast with a retry (it used to be a strip under the old header). */
function useLogoutFailedToast() {
  const { logoutFailed, logout } = useSession();
  useEffect(() => {
    // One toast however often it fails: a retry that fails again updates it in place.
    if (logoutFailed) toast('ออกจากระบบไม่สำเร็จ', { id: 'logout-failed', action: { label: 'ลองใหม่', onAction: () => void logout() } });
  }, [logoutFailed, logout]);
}
