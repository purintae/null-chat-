import { Suspense } from 'react';
import type { Peer } from '@/shared/types';
import { useNav } from '../nav/NavProvider';
import type { Tab } from '../nav/routes';
import { FriendSheets } from '../pages';
import { PageState } from '../shell/parts';
import { LoadError, LoadFailed, Loading } from '../ui/LoadError';

/** Only the initiating tab owns the sheet. Other visited tabs remain mounted. */
export function FriendOverlay({ tab, ...props }: { tab: Tab; outgoing?: Peer[]; onSent?(): void }) {
  const nav = useNav();
  if (nav.depth === 0 || nav.wide || nav.tab !== tab || nav.route.name !== 'addFriend') return null;
  return (
    <LoadFailed failed={<PageState><LoadError title="โหลดไม่สำเร็จ" onRetry={() => location.reload()} /></PageState>}>
      <Suspense fallback={<PageState><Loading /></PageState>}>
        <FriendSheets {...props} />
      </Suspense>
    </LoadFailed>
  );
}
