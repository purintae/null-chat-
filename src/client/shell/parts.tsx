import { lazy, memo, Suspense, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { api } from '../api';
import { peerDisplayName } from '../copy';
import { lazyPage } from '../lazyPage';
import { sendAddLinkRequest } from '../lib/friends';
import { otherRoomToast } from '../lib/otherRoomToast';
import { short } from '../lib/room';
import type { SwitchEntry } from '../lib/quickSwitch';
import { previewText, roomPreview, sortRooms } from '../lib/roomPreview';
import { currentMacKeyboard } from '../lib/platform';
import { adjacentRoom, inOtherTextField, shortcutOf } from '../lib/shortcuts';
import { useNav } from '../nav/NavProvider';
import type { MorePage, Route, Tab } from '../nav/routes';
import { Activity, AddFriend, Admin, Blocked, Devices, FriendPage, FriendPicker, Notifications, Password, preloadPages, Profile, Room } from '../pages';
import { useRoomActions, useRoomsData, useRoomsList } from '../rooms';
import { Chats } from '../screens/Chats';
import { Friends } from '../screens/Friends';
import { More } from '../screens/More';
import { useSession, type PendingAdd } from '../session';
import { useConfirm } from '../ui/confirm';
import { useLayout } from '../ui/layout';
import { LoadError, LoadFailed } from '../ui/LoadError';
import { Screen } from '../ui/Screen';
import { TAB_LABEL } from '../ui/TabBar';
import { failedToast, toast } from '../ui/toast';
import { LargeTitleBar, NavBar } from '../ui/TopBar';
import { Install } from '../wayIn';

/**
 * The pieces both signed-in frames share (the phone's AppShell and the desktop's WideShell): the
 * tab roots, the page on top of the stack and its frame, and the shell's hooks.
 */

/** The viewer is its own chunk: it is only needed once a picture or video is opened. */
export const Viewer = lazy(() => import('../components/Viewer').then((m) => ({ default: m.Viewer })));

/** The Cmd/Ctrl+K switcher is its own chunk too: fetched at idle with the pages, or on the first press. */
const QuickSwitcher = lazyPage(() => import('../components/QuickSwitcher').then((m) => m.QuickSwitcher));

/** Spec 5.1 order; the DOM order of the roots does not matter (one shows at a time). */
export const ROOT_TABS: readonly Tab[] = ['friends', 'chats', 'activity', 'more'];

export const PAGE = 'nav-page absolute inset-0 z-30 bg-bg outline-none';

/**
 * A page over the tab root. It mounts together with the page's content (the Suspense boundary is
 * outside it), and then focuses the page's title (or the page), so keyboard and screen reader users
 * start there: for a lazy page that is its own title, never the "กำลังโหลด…" shown before it.
 */
export function PageFrame({ inert, children }: { inert: boolean; children: ReactNode }) {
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
export function TabRootFailed({ tab }: { tab: Tab }) {
  return (
    <Screen tabBar bar={<LargeTitleBar title={TAB_LABEL[tab]} />}>
      <LoadError title="โหลดไม่สำเร็จ" onRetry={() => location.reload()} />
    </Screen>
  );
}

/** In place of a page whose code is still loading, or could not load: a bar to go back with, and what happened. */
export function PageState({ children }: { children: ReactNode }) {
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
export const TabRoot = memo(function TabRoot({ tab }: { tab: Tab }) {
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
export function Page({ route }: { route: Route }) {
  switch (route.name) {
    case 'room':
      return <Room key={route.roomId} roomId={route.roomId} messageId={route.messageId} arrival={route.scheduled ? route : undefined} />;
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
export function usePendingAdd() {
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
export function useOtherRoomToast() {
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
          livePair: m.livePair,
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
 * Once the shell is on screen, the pages in their own chunks (pages.ts) and the quick switcher are
 * fetched while the browser is idle, so opening one later renders it at once. Without
 * requestIdleCallback (Safari): a short timer.
 */
export function usePreloadPages() {
  useEffect(() => {
    const preload = () => {
      preloadPages();
      void QuickSwitcher.preload();
    };
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(preload, { timeout: 3000 });
      return () => cancelIdleCallback(id);
    }
    const timer = setTimeout(preload, 500);
    return () => clearTimeout(timer);
  }, []);
}

/** Spec 12: a failed sign-out is a toast with a retry (it used to be a strip under the old header). */
export function useLogoutFailedToast() {
  const { logoutFailed, logout } = useSession();
  useEffect(() => {
    // One toast however often it fails: a retry that fails again updates it in place.
    if (logoutFailed) toast('ออกจากระบบไม่สำเร็จ', { id: 'logout-failed', action: { label: 'ลองใหม่', onAction: () => void logout() } });
  }, [logoutFailed, logout]);
}

/**
 * Desktop keyboard shortcuts (desktop spec 7.3), registered once on `window` by the frame above the
 * shell swap. Alt+Up and Alt+Down open the previous or next chat in the order the chats list shows
 * (from 800 px; the phone has no such key), but not from a text field other than the composer (R26).
 * `onSwitcher` is Cmd+K on a Mac and Ctrl+K elsewhere (R24), at every width (spec 7.2), from the
 * composer too: a press while the switcher is open is kept from the browser and opens no second one.
 * The floating room panel does not count as a layer over them (R23: spec 7.3 puts the switcher over
 * it, and another room closes it); behind the viewer, a dialog, a sheet or an open menu the browser
 * keeps the key. While `onSwitcher` is null the browser keeps it too. Nothing fires while an IME is
 * composing; only a handled key is prevented.
 */
const MODAL = '[aria-modal="true"]:not([data-room-panel]), [role="dialog"]:not([data-room-panel]), [role="alertdialog"], [role="menu"]';
const SWITCHER = '[data-quick-switcher]';

/**
 * The shortcuts as a leaf of the frame: it reads the rooms list and their data to know the chat
 * order, and re-renders with every message, typing change and upload, so the frame and the shell
 * above do not (rooms.tsx: each screen re-renders only with what it shows). It draws nothing.
 */
export function Shortcuts({ onSwitcher }: { onSwitcher: (() => void) | null }) {
  useShortcuts(onSwitcher);
  return null;
}

function useShortcuts(onSwitcher: (() => void) | null) {
  const nav = useNav();
  const { me } = useSession();
  const { rooms } = useRoomsList();
  const { states } = useRoomsData();
  const layout = useLayout();
  const latest = useRef({ nav, me, rooms, states, layout, onSwitcher });
  latest.current = { nav, me, rooms, states, layout, onSwitcher };
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const action = shortcutOf(e, currentMacKeyboard());
      if (!action) return;
      const { nav, me, rooms, states, layout, onSwitcher } = latest.current;
      if (action === 'switcher') {
        if (!onSwitcher) return;
        if (document.querySelector(SWITCHER)) {
          e.preventDefault();
          return;
        }
        if (nav.route.name === 'viewer' || document.querySelector(MODAL)) return;
        e.preventDefault();
        onSwitcher();
        return;
      }
      // Not behind the viewer or an open dialog, sheet or menu, nor from another text field: the key does nothing there.
      if (layout === 'narrow' || nav.route.name === 'viewer' || document.querySelector(MODAL) || inOtherTextField(e.target)) return;
      e.preventDefault();
      const ordered = sortRooms((rooms ?? []).map((room) => ({ id: room.id, ...roomPreview(room, states[room.id], me.id) })));
      const current = nav.route.name === 'room' ? nav.route.roomId : null;
      const next = adjacentRoom(ordered.map((r) => r.id), current, action === 'nextRoom' ? 1 : -1);
      if (next) nav.push({ name: 'room', roomId: next });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

/**
 * The Cmd/Ctrl+K box while it is open (the frame mounts it on the key and drops it on `onClose`):
 * the rooms in the chats list's order with the list's last-message line. A chosen room opens in the
 * chats tab: from 800 px it takes the main area (`push` replaces the open page there); on the phone
 * it takes the place of a room on top (`replace`, so back still goes to the list), or else stacks.
 * The room already open just closes the box. Its code in its own chunk: until it is in nothing
 * shows, and if it cannot load the box closes again.
 */
export function QuickSwitch({ onClose }: { onClose(): void }) {
  const nav = useNav();
  const { me } = useSession();
  const { rooms } = useRoomsList();
  const { states } = useRoomsData();
  const narrow = useLayout() === 'narrow';
  const entries = useMemo<SwitchEntry[]>(
    () =>
      sortRooms((rooms ?? []).map((room) => ({ room, ...roomPreview(room, states[room.id], me.id) }))).map(({ room, lastMessage }) => ({
        roomId: room.id,
        name: room.peer ? peerDisplayName(room.peer) : 'แชท',
        username: room.peer?.username ?? '',
        hasMessages: lastMessage !== null,
        preview: previewText(lastMessage, me.id),
        avatarId: room.peer?.avatarId ?? null,
      })),
    [rooms, states, me.id],
  );

  function open(roomId: string) {
    onClose();
    if (nav.route.name === 'room' && nav.route.roomId === roomId) return;
    const route = { name: 'room', roomId } as const;
    if (narrow && nav.route.name === 'room') nav.replace(route);
    else nav.push(route);
  }

  return (
    <LoadFailed failed={<CloseAtOnce onClose={onClose} />}>
      <Suspense fallback={null}>
        <QuickSwitcher entries={entries} onOpen={open} onClose={onClose} />
      </Suspense>
    </LoadFailed>
  );
}

function CloseAtOnce({ onClose }: { onClose(): void }) {
  useEffect(() => onClose(), [onClose]);
  return null;
}
