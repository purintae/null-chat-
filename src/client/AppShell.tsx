import { Bell } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from './api';
import { FriendPicker } from './components/FriendPicker';
import { LoginApprovalDialog } from './components/LoginApprovalDialog';
import { peerDisplayName } from './copy';
import { otherRoomToast } from './lib/otherRoomToast';
import { short } from './lib/room';
import { useNav } from './nav/NavProvider';
import { toPath, type MorePage, type Route, type Tab } from './nav/routes';
import { RoomsProvider, useRooms } from './rooms';
import { Chats } from './screens/Chats';
import { Friends } from './screens/Friends';
import { Room } from './screens/Room';
import { Settings } from './screens/Settings';
import { useSession, type PendingAdd } from './session';
import { ConfirmProvider, useConfirm } from './ui/confirm';
import { EmptyState } from './ui/EmptyState';
import { Screen } from './ui/Screen';
import { TabBar } from './ui/TabBar';
import { AppToaster, toast } from './ui/toast';
import { LargeTitleBar, NavBar } from './ui/TopBar';

/** Signed-in frame: the four tab roots, the page stacked over them and the tab bar (spec 5.1). */
export function AppShell() {
  return (
    <RoomsProvider>
      <ConfirmProvider>
        <Shell />
        <AppToaster />
      </ConfirmProvider>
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
  const { totalUnread } = useRooms();
  usePendingAdd();
  useLogoutFailedToast();
  useOtherRoomToast();

  // A root mounts the first time its tab opens (as the old tabs did), then stays.
  const [opened, setOpened] = useState<ReadonlySet<Tab>>(() => new Set([nav.tab]));
  if (!opened.has(nav.tab)) setOpened(new Set(opened).add(nav.tab));

  const page = nav.depth > 0 ? <Page route={nav.route} /> : null;
  const pageKey = nav.depth > 0 ? toPath(nav.route) : null;
  const pageRef = useRef<HTMLDivElement>(null);
  const lastFocus = useRef<Partial<Record<Tab, HTMLElement>>>({});
  const covered = useRef(false);

  useEffect(() => {
    if (pageKey !== null) {
      // A new page: focus its title (or the page), so keyboard and screen reader users start there.
      covered.current = true;
      const el = pageRef.current;
      const target = el?.querySelector<HTMLElement>('h1') ?? el;
      if (target && !target.hasAttribute('tabindex')) target.tabIndex = -1;
      target?.focus({ preventScroll: true });
    } else if (covered.current) {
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
          {opened.has(t) && <TabRoot tab={t} />}
        </div>
      ))}
      {page && pageKey !== null && (
        <div key={pageKey} ref={pageRef} className="nav-page absolute inset-0 z-30 bg-bg outline-none">
          {page}
        </div>
      )}
      {nav.depth === 0 && (
        <div className="absolute inset-x-0 bottom-0 z-20">
          {/* The activity count arrives with the activity tab (Task 12). */}
          <TabBar tab={nav.tab} onChange={nav.switchTab} badges={{ chats: totalUnread, activity: 0 }} />
        </div>
      )}
      <LoginApprovalDialog />
    </div>
  );
}

function TabRoot({ tab }: { tab: Tab }) {
  const nav = useNav();
  switch (tab) {
    case 'chats':
      return <Chats />;
    // TEMPORARY (R4): the old friends screen until Task 11.
    case 'friends':
      return (
        <Screen tabBar bar={<LargeTitleBar title="เพื่อน" />}>
          <div className="px-4 pt-2">
            <Friends onOpenRoom={(roomId) => nav.push({ name: 'room', roomId })} addedNotice={false} />
          </div>
        </Screen>
      );
    // TEMPORARY (R4): the activity list comes in Task 12.
    case 'activity':
      return (
        <Screen tabBar bar={<LargeTitleBar title="การแจ้งเตือน" />}>
          <div className="pt-[12dvh]">
            <EmptyState icon={Bell} title="ยังไม่มีการแจ้งเตือน" body="คำขอเป็นเพื่อน และการเข้าบัญชีจากเครื่องอื่น จะขึ้นที่นี่" />
          </div>
        </Screen>
      );
    // TEMPORARY (R4): the old settings screen until Task 13.
    case 'more':
      return (
        <Screen tabBar bar={<LargeTitleBar title="เพิ่มเติม" />}>
          <div className="px-4 pt-2">
            <Settings />
          </div>
        </Screen>
      );
  }
}

const MORE_TITLE: Record<MorePage, string> = {
  profile: 'โปรไฟล์',
  password: 'รหัสผ่าน',
  devices: 'อุปกรณ์',
  blocked: 'บัญชีที่บล็อก',
  admin: 'admin',
};

/** The page on top of the stack. Signed-out routes (/add/, /signin) have none here: the shell leaves them. */
function Page({ route }: { route: Route }) {
  const nav = useNav();
  switch (route.name) {
    case 'room':
      return <Room key={route.roomId} roomId={route.roomId} />;
    case 'newChat':
      return <FriendPicker />;
    // TEMPORARY (R4): the old friends screen, which holds the add form, until Task 11.
    case 'addFriend':
      return (
        <Screen bar={<NavBar onBack={nav.back} title="เพิ่มเพื่อน" />}>
          <div className="px-4 pt-2">
            <Friends onOpenRoom={(roomId) => nav.push({ name: 'room', roomId })} addedNotice={false} />
          </div>
        </Screen>
      );
    // TEMPORARY (R4): these pages come in Tasks 11, 13 and 14.
    case 'friend':
      return <Placeholder title="หน้าของเพื่อน" />;
    case 'more':
      return <Placeholder title={MORE_TITLE[route.page]} />;
    case 'install':
      return <Placeholder title="ติดตั้งบนหน้าจอโฮม" />;
    default:
      return null;
  }
}

function Placeholder({ title }: { title: ReactNode }) {
  const nav = useNav();
  return (
    <Screen bar={<NavBar onBack={nav.back} title={title} />}>
      <p className="px-8 py-12 text-center text-secondary text-sub">หน้านี้ยังไม่พร้อม</p>
    </Screen>
  );
}

/**
 * A `/add/:username` link (spec 6.3): the friends tab replaces the link's page at once, so no
 * stale /add/ URL is left behind. A user who was already signed in confirms first (false or a
 * dismissed dialog sends nothing); one who signed up from the link sends at once. Either way the
 * answer is the same "ส่งคำขอแล้ว", so nobody can probe which usernames exist.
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
      try {
        await api.requestFriend(username);
      } catch {
        /* the same answer either way */
      }
      toast('ส่งคำขอแล้ว');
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
  const { rooms } = useRooms();
  const latest = useRef({ nav, rooms });
  useEffect(() => {
    latest.current = { nav, rooms };
  });

  const meId = me.id;
  useEffect(
    () =>
      subscribe((m) => {
        if (m.t !== 'events') return;
        const { nav, rooms } = latest.current;
        const room = rooms?.find((r) => r.id === m.roomId);
        const message = otherRoomToast({
          events: m.events,
          roomId: m.roomId,
          meId,
          openRoomId: nav.route.name === 'room' ? nav.route.roomId : null,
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
    [subscribe, meId],
  );
}

/** Spec 12: a failed sign-out is a toast with a retry (it used to be a strip under the old header). */
function useLogoutFailedToast() {
  const { logoutFailed, logout } = useSession();
  useEffect(() => {
    if (logoutFailed) toast('ออกจากระบบไม่สำเร็จ', { action: { label: 'ลองใหม่', onAction: () => void logout() } });
  }, [logoutFailed, logout]);
}
