import { RefreshCw } from 'lucide-react';
import { Component, lazy, Suspense, useMemo, useState, type ReactNode } from 'react';
import { useNav } from '../../nav/NavProvider';
import { useSession } from '../../session';
import { Button } from '../../ui/Button';
import { Phrases } from '../../ui/Phrases';
import { Screen } from '../../ui/Screen';
import { NavBar } from '../../ui/TopBar';

/** The panel is its own chunk: only admins open this page, so nobody else downloads it. */
const loadPanel = () => import('../../components/AdminPanel').then((m) => ({ default: m.AdminPanel }));

/**
 * "เครื่องมือ admin", `/more/admin` (spec 6.5): the existing AdminPanel in a page. The more tab shows
 * its row only to admins; a link opened by anyone else says so (the server refuses the calls anyway).
 * The page and its title render at once (the shell focuses the title); the panel follows when its
 * chunk arrives, and a chunk that fails to load (offline, or an old page after a deploy) offers a retry.
 */
export function Admin() {
  const nav = useNav();
  const { me } = useSession();
  const [attempt, setAttempt] = useState(0);
  // A failed React.lazy keeps its failure: each retry (`attempt`) makes a new one.
  const Panel = useMemo(() => lazy(loadPanel), [attempt]);
  return (
    <Screen bar={<NavBar onBack={nav.back} title="เครื่องมือ admin" />}>
      {me.isAdmin ? (
        <LoadFailed key={attempt} onRetry={() => setAttempt((n) => n + 1)}>
          <Suspense
            fallback={
              <p role="status" className="px-[16px] py-[48px] text-center text-secondary text-sub">
                กำลังโหลด…
              </p>
            }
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
    return (
      <div className="flex flex-col items-center px-[32px] py-[48px] text-center">
        <h2 className="text-title font-bold text-ink">โหลดไม่สำเร็จ</h2>
        <p className="mt-[4px] text-secondary text-sub">ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง</p>
        <div className="mt-[24px]">
          <Button kind="secondary" size="md" icon={RefreshCw} label="ลองใหม่" onClick={this.props.onRetry} />
        </div>
      </div>
    );
  }
}
