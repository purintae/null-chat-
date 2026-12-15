import { Suspense, useEffect, useRef, useState } from 'react';
import { useActivity } from './activity';
import { NavFromPage, useNav } from './nav/NavProvider';
import { toPath, type Tab } from './nav/routes';
import { useTotalUnread } from './rooms';
import { useSession } from './session';
import { Page, PageFrame, PageState, ROOT_TABS, TabRoot, TabRootFailed, Viewer } from './shell/parts';
import { EmptyPane } from './ui/EmptyPane';
import { LoadError, LoadFailed, Loading } from './ui/LoadError';
import { Rail } from './ui/Rail';

/**
 * The signed-in frame on the desktop layouts (desktop spec 5.1–5.3, 6): the rail (72 px), the tab's
 * list in the middle column (340 px) and the main area with the open page, or the tab's empty pane.
 * The tab roots stay mounted once opened, as on the phone, and the current one stays on screen beside
 * the page. A page in the main area is wrapped in NavFromPage, so a page opened from inside it stacks
 * over it (with a back button) while the list's rows swap it. The viewer lies over the whole window;
 * under it the rest is inert. Bottom sheets, dialogs and toasts are the phone's.
 */
export function WideShell() {
  const nav = useNav();
  const { me } = useSession();
  const totalUnread = useTotalUnread();
  const { unseen } = useActivity();

  const [opened, setOpened] = useState<ReadonlySet<Tab>>(() => new Set([nav.tab]));
  if (!opened.has(nav.tab)) setOpened(new Set(opened).add(nav.tab));

  const viewer = nav.route.name === 'viewer' ? nav.route : null;
  const pageRoute = viewer ? nav.below : nav.route;
  const pageKey = nav.depth > 0 && pageRoute ? toPath(pageRoute) : null;
  const lastFocus = useRef<Partial<Record<Tab, HTMLElement>>>({});
  /** The tab whose list a page was opened beside, while it is open. */
  const covered = useRef<Tab | null>(null);

  useEffect(() => {
    // A new page takes the focus itself (PageFrame).
    if (pageKey !== null) covered.current = nav.tab;
    else if (covered.current !== null) {
      // Closed back to the empty pane on the same tab, the focus gone with the page: back to the
      // row that opened it. A tab picked on the rail keeps the focus there.
      const tab = covered.current;
      covered.current = null;
      const el = lastFocus.current[tab];
      const lost = document.activeElement === null || document.activeElement === document.body;
      if (tab === nav.tab && lost && el?.isConnected) el.focus({ preventScroll: true });
    }
  }, [pageKey, nav.tab]);

  return (
    <div className="app-shell relative flex w-full overflow-clip">
      <div inert={viewer !== null} className="contents">
        <Rail tab={nav.tab} onChange={nav.switchTab} me={{ name: me.profileName, avatarId: me.avatarId }} badges={{ chats: totalUnread, activity: nav.tab === 'activity' ? 0 : unseen }} />
        <div className="relative w-[340px] shrink-0 border-r border-line bg-bg">
          {ROOT_TABS.map((t) => (
            <div
              key={t}
              hidden={t !== nav.tab}
              onFocus={(event) => {
                if (event.target instanceof HTMLElement) lastFocus.current[t] = event.target;
              }}
              className="absolute inset-0"
            >
              {opened.has(t) && (
                <LoadFailed failed={<TabRootFailed tab={t} />}>
                  <Suspense fallback={<div className="h-full bg-bg" />}>
                    <TabRoot tab={t} />
                  </Suspense>
                </LoadFailed>
              )}
            </div>
          ))}
        </div>
      </div>
      <main className="relative min-w-0 flex-1 bg-bg">
        {pageRoute && pageKey !== null ? (
          <LoadFailed key={pageKey} failed={<PageState><LoadError title="โหลดไม่สำเร็จ" onRetry={() => location.reload()} /></PageState>}>
            <Suspense fallback={<PageState><Loading /></PageState>}>
              <PageFrame inert={viewer !== null}>
                <NavFromPage>
                  <Page route={pageRoute} />
                </NavFromPage>
              </PageFrame>
            </Suspense>
          </LoadFailed>
        ) : (
          <EmptyPane tab={nav.tab} />
        )}
      </main>
      {viewer && (
        <Suspense fallback={<div aria-hidden className="absolute inset-0 z-40 bg-media-bg" />}>
          <Viewer key={viewer.roomId} roomId={viewer.roomId} attachmentId={viewer.attachmentId} />
        </Suspense>
      )}
    </div>
  );
}
