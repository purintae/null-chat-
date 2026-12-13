import { Component, lazy, Suspense, type ReactNode } from 'react';
import { useNav } from '../../nav/NavProvider';
import { useSession } from '../../session';
import { LoadError, Loading } from '../../ui/LoadError';
import { Phrases } from '../../ui/Phrases';
import { Screen } from '../../ui/Screen';
import { NavBar } from '../../ui/TopBar';

/** The panel is its own chunk: only admins open this page, so nobody else downloads it. */
const loadPanel = () => import('../../components/AdminPanel').then((m) => ({ default: m.AdminPanel }));
const Panel = lazy(loadPanel);

/**
 * "เครื่องมือ admin", `/more/admin` (spec 6.5): the existing AdminPanel in a page. The more tab shows
 * its row only to admins; a link opened by anyone else says so (the server refuses the calls anyway).
 * The page and its title render at once (the shell focuses the title); the panel follows when its
 * chunk arrives. A chunk that fails to load (offline, or an old page after a deploy, when the page
 * already reloaded itself once: lib/staleChunk.ts) offers a retry, which reloads the page: a failed
 * import() is not fetched again, and after a deploy only a new page names the new chunk.
 */
export function Admin() {
  const nav = useNav();
  const { me } = useSession();
  return (
    <Screen bar={<NavBar onBack={nav.back} title="เครื่องมือ admin" />}>
      {me.isAdmin ? (
        <LoadFailed onRetry={() => location.reload()}>
          <Suspense
            fallback={<Loading />}
          >
            <Panel />
          </Suspense>
        </LoadFailed>
      ) : (
        <p className="px-[32px] py-[48px] text-center text-secondary text-sub">
          <Phrases text="หน้านี้ใช้ได้เฉพาะ admin" />
        </p>
      )}
    </Screen>
  );
}

/** Catches the panel's chunk failing to load (React needs a class for this). */
class LoadFailed extends Component<{ onRetry(): void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return <LoadError title="โหลดไม่สำเร็จ" onRetry={this.props.onRetry} />;
  }
}
