import { Bell, ChevronRight, Copy, KeyRound, LogOut, ShieldBan, Smartphone, SquarePlus, Wrench } from 'lucide-react';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { api, type SessionInfo } from '../api';
import { copyText } from '../lib/clipboard';
import { blockedValue, devicesValue, LOGOUT_QUESTION, logoutAsk, otherDeviceCount, passwordValue } from '../lib/more';
import { isStandalone } from '../lib/platform';
import { useNav } from '../nav/NavProvider';
import { toPath, type MorePage } from '../nav/routes';
import { LogoutSheet } from '../pages';
import { LoadFailed, LoadError, Loading } from '../ui/LoadError';
import { useSession } from '../session';
import { useListShowing, useOpenPage } from '../shell/openPage';
import { useFriendLists } from '../useFriendLists';
import { Avatar } from '../ui/Avatar';
import { Banner } from '../ui/Banner';
import { Button, FOCUS_RING } from '../ui/Button';
import { useConfirm } from '../ui/confirm';
import { ListGroup } from '../ui/ListGroup';
import { ListRow } from '../ui/ListRow';
import { Phrases } from '../ui/Phrases';
import { Screen } from '../ui/Screen';
import { toast } from '../ui/toast';
import { LargeTitleBar } from '../ui/TopBar';
import { serverNow } from '../clock';

/** Opened as a home-screen app (iOS sets `navigator.standalone`; others match the display mode). */
function openedStandalone(): boolean {
  return isStandalone(navigator as { standalone?: boolean }, matchMedia('(display-mode: standalone)').matches);
}

/**
 * The more tab's root (spec 6.5, Figma 07): my profile card, the password nudge until a password is
 * set, then the groups: account and security, the app, admin (admins only), and sign out at the
 * bottom, always asked first. The device and block counts load again each time the root comes back
 * on screen, so a device signed out on the devices page, or an unblock, shows at once. On the desktop
 * layouts the menu stays on screen beside the page it opened, so they also load again whenever that
 * page changes or closes.
 */
export function More() {
  const nav = useNav();
  const { me, logout } = useSession();
  const confirm = useConfirm();
  const { lists, reload: reloadLists } = useFriendLists();
  const [standalone] = useState(openedStandalone);
  const showing = useListShowing('more');
  // The page open beside the menu on the desktop layouts: its row is marked.
  const openPage = useOpenPage();
  const isOpen = (page: MorePage) => openPage?.name === 'more' && openPage.page === page;

  // The last good list (a failed reload keeps it); each call answers with its own result, or null.
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const latest = useRef(0);
  const loadSessions = useCallback(async (): Promise<SessionInfo[] | null> => {
    const call = ++latest.current;
    try {
      const list = await api.sessions();
      if (call === latest.current) setSessions(list);
      return list;
    } catch {
      return null;
    }
  }, []);

  // The page beside the menu (desktop only; always null on the phone): another page, or none, is a
  // return to the menu for the counts.
  const beside = openPage ? toPath(openPage) : null;

  // useFriendLists loads by itself when it mounts: only a return to the root reloads it here.
  const shownBefore = useRef(false);
  useEffect(() => {
    if (!showing) return;
    void loadSessions();
    if (shownBefore.current) void reloadLists();
    shownBefore.current = true;
  }, [showing, beside, loadSessions, reloadLists]);

  const open = (page: MorePage) => nav.push({ name: 'more', page });

  const [warning, setWarning] = useState(false);
  const busy = useRef(false);
  async function signOut() {
    if (busy.current || warning) return;
    busy.current = true;
    try {
      // Without a password, how many devices are in decides the warning, so it is asked again now
      // (the count on screen may be old: another device may have signed out since). Not known: null.
      const list = me.hasPassword ? sessions : await loadSessions();
      // logoutAsk counts this device too: recent other devices + 1.
      const count = list ? otherDeviceCount(list, serverNow()) + 1 : null;
      const ask = logoutAsk(me.hasPassword, count);
      if (ask === 'last-way-in') setWarning(true);
      else if (await confirm(LOGOUT_QUESTION)) await logout();
    } finally {
      busy.current = false;
    }
  }

  return (
    <Screen tabBar bar={<LargeTitleBar title="เพิ่มเติม" />}>
      <ProfileCard name={me.profileName} avatarId={me.avatarId} username={me.username} onOpen={() => open('profile')} current={isOpen('profile')} />

      {!me.hasPassword && (
        <div className="px-[16px] pt-[8px]">
          <Banner action={<Button size="sm" label="ตั้งเลย" onClick={() => open('password')} />}>
            <p className="font-bold">ยังไม่ได้ตั้งรหัสผ่าน</p>
            <p className="text-caption">
              <Phrases text="ตั้งไว้ เผื่อเครื่องหายจะได้กลับเข้ามาได้" />
            </p>
          </Banner>
        </div>
      )}

      <ListGroup title="บัญชีและความปลอดภัย" className="pt-[16px]">
        <li>
          <ListRow leading={<KeyRound aria-hidden />} title="รหัสผ่าน" trailing={<Value text={passwordValue(me.hasPassword)} />} onClick={() => open('password')} current={isOpen('password')} />
        </li>
        <li>
          <ListRow leading={<Smartphone aria-hidden />} title="อุปกรณ์" trailing={<Value text={devicesValue(sessions?.length ?? null)} />} onClick={() => open('devices')} current={isOpen('devices')} />
        </li>
        <li>
          {/* The block confirms point here by this name: "เพิ่มเติม › บัญชีที่บล็อก". */}
          <ListRow leading={<ShieldBan aria-hidden />} title="บัญชีที่บล็อก" trailing={<Value text={blockedValue(lists?.blocked.length ?? null)} />} onClick={() => open('blocked')} current={isOpen('blocked')} />
        </li>
      </ListGroup>

      <ListGroup title="แอป" className="pt-[16px]">
        <li>
          <ListRow leading={<Bell aria-hidden />} title="การแจ้งเตือน" trailing={<Value />} onClick={() => open('notifications')} current={isOpen('notifications')} />
        </li>
        {!standalone && (
          <li>
            <ListRow leading={<SquarePlus aria-hidden />} title="ติดตั้งบนหน้าจอโฮม" trailing={<Value />} onClick={() => nav.push({ name: 'install' })} current={openPage?.name === 'install'} />
          </li>
        )}
      </ListGroup>

      {me.isAdmin && (
        <ListGroup title="admin" className="pt-[16px]">
          <li>
            <ListRow leading={<Wrench aria-hidden />} title="เครื่องมือ admin" trailing={<Value />} onClick={() => open('admin')} current={isOpen('admin')} />
          </li>
        </ListGroup>
      )}

      <ListGroup className="pt-[24px]">
        <li>
          <ListRow leading={<LogOut aria-hidden />} title="ออกจากระบบ" danger onClick={() => void signOut()} />
        </li>
      </ListGroup>
      {warning && (
        <LoadFailed failed={<LoadError title="โหลดไม่สำเร็จ" onRetry={() => location.reload()} />}>
          <Suspense fallback={<Loading />}>
            <LogoutSheet onClosed={() => setWarning(false)} />
          </Suspense>
        </LoadFailed>
      )}
    </Screen>
  );
}

/** A row's value (15 `sub`) and the chevron of a row that opens a page. */
function Value({ text }: { text?: string }) {
  return (
    <>
      {text}
      <ChevronRight aria-hidden />
    </>
  );
}

/**
 * My card at the top (Figma 07): avatar 56, name, username. The card opens my profile page; the
 * username is its own button, which copies it. Two buttons can't nest, so the name's button
 * stretches over the whole card (its ::after) and the rest of the card lets presses through to it;
 * the username button sits above. `current`: my profile is open beside the menu (desktop layouts).
 */
function ProfileCard({ name, avatarId, username, onOpen, current }: { name: string; avatarId: string | null; username: string; onOpen(): void; current: boolean }) {
  async function copyUsername() {
    toast((await copyText(username)) ? 'คัดลอกแล้ว' : 'ทำไม่สำเร็จ ลองอีกครั้ง');
  }
  return (
    <div className="relative isolate flex items-center gap-[12px] px-[16px] py-[8px]">
      <span className="pointer-events-none">
        <Avatar name={name} avatarId={avatarId} size={56} />
      </span>
      <div className="pointer-events-none flex min-w-0 flex-1 flex-col items-start">
        <button
          type="button"
          onClick={onOpen}
          aria-current={current ? 'page' : undefined}
          className={`pointer-events-auto max-w-full cursor-pointer truncate text-left text-title font-bold text-ink outline-none after:absolute after:inset-0 after:-z-10 after:content-[''] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ink ${current ? 'after:bg-chip' : 'hover:after:bg-chip/60 active:after:bg-chip'}`}
        >
          {name}
          <span className="sr-only"> แก้ไขโปรไฟล์</span>
        </button>
        <button
          type="button"
          onClick={() => void copyUsername()}
          aria-label={`คัดลอก ${username}`}
          className={`pointer-events-auto -ml-[8px] inline-flex min-h-[32px] max-w-full cursor-pointer items-center gap-[4px] rounded-full px-[8px] text-secondary text-sub hover:bg-chip active:bg-chip ${FOCUS_RING}`}
        >
          <span className="truncate">{username}</span>
          <Copy aria-hidden className="size-[16px] shrink-0" />
        </button>
      </div>
      <ChevronRight aria-hidden className="pointer-events-none size-[18px] shrink-0 text-sub" />
    </div>
  );
}
