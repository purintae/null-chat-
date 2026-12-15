import { useNav } from '../nav/NavProvider';
import { FriendProfile } from '../components/FriendProfile';
import { Screen } from '../ui/Screen';
import { NavBar } from '../ui/TopBar';

/**
 * A friend's page, `/u/:userId` (spec 6.4, Figma 05): from a friends-tab row or a room's title on the
 * phone, the same screen either way. Its content is FriendProfile, which the room's right panel on the
 * desktop also shows (without "แชท").
 */
export function FriendPage({ userId }: { userId: string }) {
  const nav = useNav();
  return (
    <Screen bar={<NavBar onBack={nav.back} />}>
      <FriendProfile userId={userId} inPanel={false} />
    </Screen>
  );
}
