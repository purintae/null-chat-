import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityProvider, useActivity } from './activity';
import { LoginApprovalDialog } from './components/LoginApprovalDialog';
import { useBlockFileDrop } from './lib/fileDrop';
import { useSignedInShell } from './nav/LayoutNav';
import { useNav } from './nav/NavProvider';
import { toPath, type Tab } from './nav/routes';
import { RoomsProvider, useTotalUnread } from './rooms';
import {
  Page,
  PageFrame,
  PageState,
  QuickSwitch,
  ROOT_TABS,
  Shortcuts,
  TabRoot,
  TabRootFailed,
  useLogoutFailedToast,
  useOtherRoomToast,
  usePendingAdd,
  usePreloadPages,
  Viewer,
} from './shell/parts';
import { ConfirmProvider } from './ui/confirm';
import { useLayout } from './ui/layout';
import { LoadError, LoadFailed, Loading } from './ui/LoadError';
import { TabBar } from './ui/TabBar';
import { AppToaster } from './ui/toast';
import { WideShell } from './WideShell';

/**
 * Signed-in frame: the four tab roots, the page over them and the tab bar on the phone (spec 5.1);
 * the rail, the tab's list and the open page side by side from 800 px (WideShell, desktop spec 5).
 */
export function AppShell() {
  return (
    <RoomsProvider>
      <ActivityProvider>
        <ConfirmProvider>
          <Frame />
          <AppToaster />
        </ConfirmProvider>
      </ActivityProvider>
    </RoomsProvider>
  );
}

/**
 * The frame for the window's layout. Crossing 800 px swaps the frames, so the open page mounts
 * again (the navigator keeps the tab and the stack, the draft store keeps the typed text); the
 * shell's hooks, the login approval question and the quick switcher live here, above the swap, so
 * none runs twice nor closes when the window is resized.
 */
function Frame() {
  // The navigator follows the desktop rules only while this shell is on screen (desktop spec 6, 8).
  useSignedInShell();
  useBlockFileDrop();
  usePendingAdd();
  useLogoutFailedToast();
  useOtherRoomToast();
  usePreloadPages();
  // Cmd/Ctrl+K: the quick switcher, above the swap too, so a resize does not close it.
  const [switcher, setSwitcher] = useState(false);
  const openSwitcher = useCallback(() => setSwitcher(true), []);
  const closeSwitcher = useCallback(() => setSwitcher(false), []);
  const narrow = useLayout() === 'narrow';
  return (
    <>
      {/* A leaf: it re-renders with the rooms' data, the frame does not. */}
      <Shortcuts onSwitcher={openSwitcher} />
      {narrow ? <Shell /> : <WideShell />}
      <LoginApprovalDialog />
      {switcher && <QuickSwitch onClose={closeSwitcher} />}
    </>
  );
}

/**
 * Every tab root stays mounted once opened (hidden, never unmounted), so its scroll position
 * survives tab switches and pages. The top page renders over the current root, which is hidden
 * too: the glass kit works from the DOM, so a root left under the page (even invisible) showed its
 * sticky title through the page's clear back button and melted its own glass buttons into the
 * page's. The page transition keeps the root's old picture on screen while a page slides over it.
 * The tab bar shows only on a root. Up to 799 px wide it is one centred column.
 */
function Shell() {
  const nav = useNav();
  const totalUnread = useTotalUnread();
  const { unseen } = useActivity();

  // A root mounts the first time its tab opens (as the old tabs did), then stays.
  const [opened, setOpened] = useState<ReadonlySet<Tab>>(() => new Set([nav.tab]));
  if (!opened.has(nav.tab)) setOpened(new Set(opened).add(nav.tab));

  // A viewer is no page: the room it opened from stays where it is (mounted, scrolled, its tile in
  // place) and the viewer lies over it. The page under it is then the one that counts for focus too.
  const viewer = nav.route.name === 'viewer' ? nav.route : null;
  const friendSheet = nav.route.name === 'addFriend' && (nav.tab === 'friends' || nav.tab === 'chats');
  const pageRoute = friendSheet ? null : viewer ? nav.below : nav.route;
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
      {ROOT_TABS.map((t) => (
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
      {(nav.depth === 0 || friendSheet) && (
        <div className="absolute inset-x-0 bottom-0 z-20">
          {/* On its own tab the activity list is on screen and marks itself seen: no count there
              (it would flash between an item arriving and the seen mark). */}
          <TabBar tab={nav.tab} onChange={nav.switchTab} badges={{ chats: totalUnread, activity: nav.tab === 'activity' ? 0 : unseen }} />
        </div>
      )}
    </div>
  );
}
