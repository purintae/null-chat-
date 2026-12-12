import { Ban, Bell, ChevronRight, Ellipsis, Laptop, RefreshCw, ShieldCheck, Smartphone, Tablet, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { SURFACE_CARD } from '@/components/liquid-glass/glass-popup';
import type { ActivityItem, ActivityResolution } from '@/shared/activity';
import { useActivity, useNow } from '../activity';
import { api, ApiError } from '../api';
import { apiErrorText } from '../copy';
import { countdown } from '../lib/format';
import { isLiveLogin, personName, rowModel, splitSections, type DeviceKind, type RowModel, type RowOpen } from '../lib/activity';
import { roomsByPeer } from '../lib/friends';
import { useNav } from '../nav/NavProvider';
import { useRooms, type Rooms } from '../rooms';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { useConfirm } from '../ui/confirm';
import { EmptyState } from '../ui/EmptyState';
import { ROW_PRESSABLE } from '../ui/ListRow';
import { Phrases } from '../ui/Phrases';
import { Screen } from '../ui/Screen';
import { toast } from '../ui/toast';
import { LargeTitleBar } from '../ui/TopBar';
import { serverNow } from '../clock';

/**
 * The activity tab's root (spec 9, Figma 03, D14): friend requests, accepted requests and sign-ins,
 * under "ใหม่" and "ก่อนหน้า".
 * Opening the tab marks everything seen at once (the count goes on every device), but the sections
 * keep the seen marker the tab was opened with, and whatever was shown under "ใหม่", until the user
 * leaves the tab (a page opened from a row keeps the tab), so nothing moves under the reader.
 * Older pages load as the end of the list comes near.
 */
export function Activity() {
  const nav = useNav();
  const { items, unseen, seenAt, hasMore, failed, more, loadMore, markSeen, refresh } = useActivity();
  const onTab = nav.tab === 'activity';
  const showing = onTab && nav.depth === 0;
  const awake = useDocumentVisible();

  // The marker as it was when the tab opened (once the list is in).
  const [openSeenAt, setOpenSeenAt] = useState<number | null>(null);
  if (!onTab && openSeenAt !== null) setOpenSeenAt(null);
  if (onTab && openSeenAt === null && items !== null) setOpenSeenAt(seenAt);

  // Seen at once on open, and what arrives while the list is on screen.
  useEffect(() => {
    if (showing && awake && openSeenAt !== null && unseen > 0) markSeen();
  }, [showing, awake, openSeenAt, unseen, markSeen]);

  // The clock is read at each render. The list renders again every 30 s (for "5 นาทีที่แล้ว") and
  // when a login request runs out; the seconds of a countdown tick in its own line (LiveLeft), so
  // the rows around it are not drawn again every second.
  useNow(30_000, showing && awake);
  const now = serverNow();
  const nextEnd = items?.reduce((end, i) => (isLiveLogin(i, now) ? Math.min(end, i.data.expiresAt!) : end), Infinity) ?? Infinity;
  const [, wake] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!Number.isFinite(nextEnd) || !showing) return;
    const t = setTimeout(wake, Math.max(0, nextEnd - serverNow()) + 50);
    return () => clearTimeout(t);
  }, [nextEnd, showing]);

  // Shown under "ใหม่" during this visit: stays there (spec 9.1).
  const sticky = useRef(new Set<string>());
  useEffect(() => {
    if (!onTab) sticky.current = new Set();
  }, [onTab]);
  const { fresh, earlier } = items ? splitSections(items, openSeenAt ?? seenAt, now, sticky.current) : { fresh: [], earlier: [] };
  useEffect(() => {
    if (onTab) for (const i of fresh) sticky.current.add(i.id);
  });

  // Older pages: when the end of the list comes within a screen of view. Watched again after each
  // page, so a page that did not fill the screen is followed by the next.
  const end = useRef<HTMLDivElement>(null);
  const count = items?.length ?? 0;
  useEffect(() => {
    const el = end.current;
    if (!el || !hasMore || more !== 'idle' || !showing || typeof IntersectionObserver === 'undefined') return;
    const watch = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void loadMore();
    }, { root: scrollParent(el), rootMargin: '0px 0px 100% 0px' });
    watch.observe(el);
    return () => watch.disconnect();
  }, [hasMore, more, showing, loadMore, count]);

  // The rooms list, read when a row is pressed: the list does not re-render with every message.
  const rooms = useRef<RoomsNow | null>(null);
  const freshId = useId();
  const earlierId = useId();
  const seenLine = openSeenAt ?? seenAt;

  let body: ReactNode;
  if (items === null) {
    body = failed ? (
      <div className="flex flex-col items-center px-[32px] py-[48px] text-center">
        <h2 className="text-title font-bold text-ink">โหลดการแจ้งเตือนไม่สำเร็จ</h2>
        <p className="mt-[4px] text-secondary text-sub">ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง</p>
        <div className="mt-[24px]">
          <Button kind="secondary" size="md" icon={RefreshCw} label="ลองใหม่" onClick={() => refresh()} />
        </div>
      </div>
    ) : (
      <p role="status" className="px-[16px] py-[48px] text-center text-secondary text-sub">
        กำลังโหลด…
      </p>
    );
  } else if (fresh.length === 0 && earlier.length === 0 && !hasMore) {
    body = (
      <div className="pt-[12dvh]">
        <EmptyState icon={Bell} title="ยังไม่มีการแจ้งเตือน" body="คำขอเป็นเพื่อน และการเข้าบัญชีจากเครื่องอื่น จะขึ้นที่นี่" />
      </div>
    );
  } else {
    const section = (id: string, title: string, list: ActivityItem[]) =>
      list.length > 0 && (
        <section aria-labelledby={id}>
          <h2 id={id} className="px-[16px] pt-[12px] pb-[4px] text-caption font-bold text-sub">
            {title}
          </h2>
          <ul>
            {list.map((item) => {
              const model = rowModel(item, now);
              return model && (
                <li key={item.id}>
                  <ActivityRow item={item} model={model} unseen={item.createdAt > seenLine} rooms={rooms} />
                </li>
              );
            })}
          </ul>
        </section>
      );
    body = (
      <>
        {section(freshId, 'ใหม่', fresh)}
        {section(earlierId, 'ก่อนหน้า', earlier)}
        {hasMore && (
          <div ref={end} className="flex min-h-[64px] flex-col items-center justify-center gap-[8px] px-[16px] py-[12px]">
            {more === 'failed' ? (
              <>
                <p className="text-caption text-sub">โหลดไม่สำเร็จ</p>
                <Button kind="ghost" size="md" icon={RefreshCw} label="ลองใหม่" onClick={() => loadMore()} />
              </>
            ) : (
              <p role="status" className="text-caption text-sub">
                {more === 'loading' ? 'กำลังโหลด…' : ''}
              </p>
            )}
          </div>
        )}
      </>
    );
  }

  return (
    <Screen tabBar bar={<LargeTitleBar title="การแจ้งเตือน" />}>
      <RoomsInto target={rooms} />
      {body}
    </Screen>
  );
}

const DEVICE_ICON: Record<DeviceKind, LucideIcon> = { phone: Smartphone, tablet: Tablet, computer: Laptop };

type RoomsNow = Pick<Rooms, 'rooms' | 'refreshRooms'>;

/**
 * Keeps `target` on the latest rooms list. The rooms context changes with every message in any room;
 * only this empty component re-renders then, not the activity list (which stays mounted, hidden,
 * once the tab has been opened).
 */
function RoomsInto({ target }: { target: RefObject<RoomsNow | null> }) {
  const { rooms, refreshRooms } = useRooms();
  useLayoutEffect(() => {
    target.current = { rooms, refreshRooms };
  });
  return null;
}

/**
 * One item (spec 9.1): the person's avatar, or the device's (or a sign-in's shield) bare line icon,
 * both 48; the 15 px sentence with the name or device in Bold; the 13 px line under it; the compact
 * 32 px buttons; the `primary` dot of an item not seen yet ("ใหม่" to a screen reader). A row that
 * goes somewhere is one button with a chevron.
 * Once answered, its buttons give way to the outcome in the line under the sentence, and focus
 * (if it was on the buttons) goes to that line.
 */
function ActivityRow({ item, model, unseen, rooms }: { item: ActivityItem; model: RowModel; unseen: boolean; rooms: RefObject<RoomsNow | null> }) {
  const titleId = useId();
  const row = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLSpanElement>(null);
  const focusOutcome = useRef(false);
  const openRow = useOpenRow(rooms);

  // Focus follows the answer to its outcome, if it was on the row (or lost with the buttons). An
  // answer given in the block's confirm is focused once that dialog has closed (it hands focus
  // back to the "…" button, which is gone by then).
  const waiting = useRef(0);
  useEffect(() => () => cancelAnimationFrame(waiting.current), []);
  useEffect(() => {
    if (!focusOutcome.current || model.actions) return;
    focusOutcome.current = false;
    const dialogOpen = () => document.querySelector('[role="alertdialog"]') !== null;
    const fromDialog = dialogOpen();
    const until = performance.now() + 1500;
    let settled = false;
    const land = () => {
      // Wait for the dialog to be gone (it puts focus back as it goes), then one frame more.
      if (fromDialog && (dialogOpen() || !settled) && performance.now() < until) {
        settled = !dialogOpen();
        waiting.current = requestAnimationFrame(land);
        return;
      }
      if (dialogOpen()) return; // another question is on screen: its focus stays
      const active = document.activeElement;
      if (!(fromDialog || !active || active === document.body || row.current?.contains(active))) return;
      detail.current?.focus({ preventScroll: true });
      // A popup that finishes closing a moment later can still drop focus to the page: put it back.
      waiting.current = requestAnimationFrame(() => {
        if (document.activeElement === document.body && !dialogOpen()) detail.current?.focus({ preventScroll: true });
      });
    };
    land();
  });
  const answered = () => {
    focusOutcome.current = true;
  };

  const leading =
    'avatar' in model.leading ? (
      <Avatar name={model.leading.avatar} avatarId={model.leading.avatarId} size={48} />
    ) : (
      <Glyph icon={'shield' in model.leading ? ShieldCheck : DEVICE_ICON[model.leading.device]} />
    );
  const text = (
    <span className="flex min-w-0 flex-1 flex-col">
      <span id={titleId} className="text-secondary text-ink [overflow-wrap:anywhere]">
        <Phrases text={model.lead} />
        {/* A device ("iPhone · Safari") stays on one line; a person's name may wrap. */}
        <b className={`font-bold ${'avatar' in model.leading ? '' : 'whitespace-nowrap'}`}>{model.bold}</b>
        <Phrases text={model.tail} />
      </span>
      <span ref={detail} tabIndex={model.open ? undefined : -1} className="mt-[2px] self-start rounded-[4px] text-caption text-sub tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">
        {model.live ? <LiveLeft expiresAt={item.data.expiresAt!} /> : <Phrases text={model.detail} />}
      </span>
    </span>
  );
  const dot = unseen && (
    <>
      <span aria-hidden className="size-[8px] rounded-full bg-primary" />
      <span className="sr-only">ใหม่</span>
    </>
  );

  if (model.open) {
    const open = model.open;
    return (
      <button type="button" onClick={() => openRow(open)} className={`flex w-full items-start gap-[12px] px-[16px] py-[12px] text-left ${ROW_PRESSABLE}`}>
        {leading}
        {text}
        <span className="flex shrink-0 items-center gap-[8px] self-center">
          {dot}
          <ChevronRight aria-hidden className="size-[18px] text-sub" />
        </span>
      </button>
    );
  }
  return (
    <div ref={row} className="flex items-start gap-[12px] px-[16px] py-[12px]">
      {leading}
      <div className="flex min-w-0 flex-1 flex-col">
        {text}
        {model.actions === 'friend' && <FriendActions item={item} describedBy={titleId} onAnswered={answered} rooms={rooms} />}
        {model.actions === 'login' && <LoginActions item={item} describedBy={titleId} onAnswered={answered} />}
      </div>
      {dot && <span className="flex shrink-0 pt-[7px]">{dot}</span>}
    </div>
  );
}

/** "เหลือ m:ss" of a live login request, ticking each second by itself (not a live region). */
function LiveLeft({ expiresAt }: { expiresAt: number }) {
  const now = useNow(1000);
  return <>เหลือ {countdown(expiresAt - now)}</>;
}

/** A bare 48 slot (rem, as the avatar's circle is) with a line icon: no box behind it (spec 9.1, 10.4). */
function Glyph({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span aria-hidden className="flex size-12 shrink-0 items-center justify-center text-ink">
      <Icon className="size-[26px]" strokeWidth={1.75} />
    </span>
  );
}

/** Where a pressable row goes: an accepted request to the chat with them (their page if the list has no room yet), a sign-in to the devices page. */
function useOpenRow(rooms: RefObject<RoomsNow | null>) {
  const nav = useNav();
  return (open: RowOpen) => {
    if (open.to === 'devices') {
      nav.push({ name: 'more', page: 'devices' });
      return;
    }
    const room = roomsByPeer(rooms.current?.rooms ?? null).get(open.userId);
    if (room) {
      nav.push({ name: 'room', roomId: room.id });
      return;
    }
    void rooms.current?.refreshRooms();
    nav.push({ name: 'friend', userId: open.userId });
  };
}

/**
 * A failed answer (spec 12): a toast; "ลองใหม่" only when trying again can help (offline, busy, a
 * server error). A request that is gone (the requester left, or blocked me: the server says the same
 * 404 for both, so nothing here tells them apart) just refreshes the list.
 */
function answerFailed(err: unknown, retry: () => void, refresh: () => Promise<void>) {
  const transient = !(err instanceof ApiError) || err.status === 429 || err.status >= 500;
  toast(apiErrorText(err), transient ? { action: { label: 'ลองใหม่', onAction: retry } } : undefined);
  void refresh();
}

type FriendStep = 'accept' | 'decline' | 'block';

/** [รับ] [ปฏิเสธ] [… → บล็อก], each calling the friends endpoint it always did. */
function FriendActions({ item, describedBy, onAnswered, rooms }: { item: ActivityItem; describedBy: string; onAnswered(): void; rooms: RefObject<RoomsNow | null> }) {
  const { settle, refresh } = useActivity();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<FriendStep | null>(null);
  // A second press before the first call returns sends nothing (state would only stop it a render later).
  const running = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const userId = item.actor!.userId;
  const name = personName(item);

  const CALL: Record<FriendStep, [() => Promise<unknown>, ActivityResolution]> = {
    accept: [() => api.acceptFriend(userId), 'accepted'],
    decline: [() => api.declineFriend(userId), 'declined'],
    block: [() => api.blockUser(userId), 'blocked'],
  };

  async function run(step: FriendStep): Promise<void> {
    if (running.current) return;
    running.current = true;
    const [call, outcome] = CALL[step];
    setBusy(step);
    try {
      await call();
      onAnswered();
      settle(item, outcome);
      void refresh();
    } catch (err) {
      answerFailed(err, () => void run(step), refresh);
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  // "…" stays enabled while its own block runs (`running` stops a second one): the dialog hands
  // focus back to it, and a disabled button would drop focus to another row.
  async function block() {
    if (running.current) return;
    // The choice is made inside the menu, which is going away: the question is asked from "…", so
    // focus has somewhere to go back to when it is dismissed.
    box.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus({ preventScroll: true });
    // Not a friend yet, so this page is not where it is undone (spec 6.5's list is).
    const hadRoom = roomsByPeer(rooms.current?.rooms ?? null).has(userId);
    const answer = await confirm({
      title: `บล็อก ${name}?`,
      body: (
        <>
          เขาจะส่งคำขอเป็นเพื่อนหรือข้อความถึงคุณไม่ได้ {hadRoom ? 'ห้องแชทเดิมยังเปิดอ่านได้ และยกเลิกการบล็อกได้ใน' : 'ยกเลิกการบล็อกได้ใน'}{' '}
          <span className="whitespace-nowrap">เพิ่มเติม › บัญชีที่บล็อก</span>
        </>
      ),
      confirmLabel: 'บล็อก',
      cancelLabel: 'ยกเลิก',
      destructive: 'confirm',
    });
    if (answer === true) await run('block');
  }

  const off = (step: FriendStep) => busy !== null && busy !== step;
  return (
    <div ref={box} className="mt-[8px] flex flex-wrap items-center gap-[8px]">
      <Button size="sm" label="รับ" aria-describedby={describedBy} disabled={off('accept')} onClick={() => run('accept')} />
      <Button size="sm" kind="secondary" label="ปฏิเสธ" aria-describedby={describedBy} disabled={off('decline')} onClick={() => run('decline')} />
      {/* Spec 11.2 step 2 as R20 (the message menu): the kit's GlassButton sm is the trigger, so its
          `size` sets the row's 32 px; the list is UI SDK's menu drawn as the kit's surface card. */}
      <Menu>
        <MenuTrigger render={<Button size="sm" kind="secondary" iconOnly icon={Ellipsis} label={`ตัวเลือกเพิ่มเติม ${name}`} disabled={busy !== null && busy !== 'block'} />} />
        <MenuContent
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          data-glass-skip=""
          render={
            <GlassCard
              {...SURFACE_CARD}
              className="min-w-[176px] overflow-visible! rounded-[24px] p-1.5 text-ink! outline-none origin-(--transform-origin) transition-[opacity,scale] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[ending-style]:duration-100 data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 motion-reduce:scale-100!"
            />
          }
        >
          <MenuItem
            label="บล็อก"
            destructive
            onSelect={() => void block()}
            className="relative flex min-h-[44px] cursor-pointer items-center justify-between gap-6 rounded-[16px] px-[14px] py-2 text-body whitespace-nowrap text-danger outline-none select-none data-[highlighted]:bg-ink/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink [&_svg]:size-5 [&_svg]:shrink-0"
          >
            <span>บล็อก</span>
            <Ban aria-hidden />
          </MenuItem>
        </MenuContent>
      </Menu>
    </div>
  );
}

/** [อนุญาต] [ปฏิเสธ] for a live sign-in request, sent the way the dialog sends them. */
function LoginActions({ item, describedBy, onAnswered }: { item: ActivityItem; describedBy: string; onAnswered(): void }) {
  const { decideLogin } = useActivity();
  const sent = useRef(false);
  const decide = (approve: boolean) => {
    if (!item.refId || sent.current) return;
    sent.current = decideLogin(item.refId, approve);
    if (sent.current) onAnswered();
    else toast('เชื่อมต่อไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง');
  };
  return (
    <div className="mt-[8px] flex flex-wrap items-center gap-[8px]">
      <Button size="sm" label="อนุญาต" aria-describedby={describedBy} onClick={() => decide(true)} />
      <Button size="sm" kind="secondary" label="ปฏิเสธ" aria-describedby={describedBy} onClick={() => decide(false)} />
    </div>
  );
}

/** The nearest box that scrolls: the screen's one scroll layer. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if (overflowY === 'auto' || overflowY === 'scroll') return p;
  }
  return null;
}

/** Whether the page is on screen (not a background tab or a sleeping app). */
function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const on = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return visible;
}
