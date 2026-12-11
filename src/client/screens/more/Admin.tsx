import { AdminPanel } from '../../components/AdminPanel';
import { useNav } from '../../nav/NavProvider';
import { useSession } from '../../session';
import { Phrases } from '../../ui/Phrases';
import { Screen } from '../../ui/Screen';
import { NavBar } from '../../ui/TopBar';

/**
 * "เครื่องมือ admin", `/more/admin` (spec 6.5): the existing AdminPanel in a page. The more tab shows
 * its row only to admins; a link opened by anyone else says so (the server refuses the calls anyway).
 */
export function Admin() {
  const nav = useNav();
  const { me } = useSession();
  return (
    <Screen bar={<NavBar onBack={nav.back} title="เครื่องมือ admin" />}>
      {me.isAdmin ? (
        <AdminPanel />
      ) : (
        <p className="px-[32px] py-[48px] text-center text-secondary text-sub">
          <Phrases text="หน้านี้ใช้ได้เฉพาะ admin" />
        </p>
      )}
    </Screen>
  );
}
