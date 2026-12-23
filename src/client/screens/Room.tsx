import { useForward } from '../components/useForward';
import { ReactionProvider } from '../components/reactions/ReactionContext';
import { PanelRight } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { ClosedRoomBar } from '../components/ClosedRoomBar';
import { Composer } from '../components/Composer';
import { DropOverlay } from '../components/room/DropOverlay';
import { PinnedBar } from '../components/room/PinnedBar';
import { RefreshNotice, useConnectionNotice } from '../components/ConnectionNotice';
import { scrollInList, useBarHeight, useKeyboardInsets, useResize } from '../components/room/layout';
import { focusAfterPasswordSet, usePasswordNudge } from '../components/room/PasswordNudge';
import { useComposerTarget } from '../components/room/useComposerTarget';
import { PANEL_BUTTON, PANEL_HEADING, RoomPanel } from '../components/room/RoomPanel';
import { RoomInfoError, RoomLoadError, RoomSkeleton, ScrollDownButton } from '../components/room/RoomStates';
import { Timeline } from '../components/room/Timeline';
import { useMarkSeen } from '../components/room/useMarkSeen';
import { useMessageMenu } from '../components/room/useMessageMenu';
import { usePinActions } from '../components/room/usePinActions';
import { usePanel } from '../components/room/usePanel';
import { peerDisplayName } from '../copy';
import { cycleNext, cycleOn, PIN_JUMP_MS, pinChangeText, pinnedByText, pinText, type Cycle, type Miss } from '../lib/pins';
import { useFileDrop } from '../lib/fileDrop';
import { messageSnippet } from '../lib/media';
import { lastStatusId, peerCursors } from '../lib/messageStatus';
import { composerSlot, isNearBottom, showScrollDown, unseenCount } from '../lib/room';
import { buildTimeline, firstUnreadSeq } from '../lib/timeline';
import type { PinRef } from '@/shared/protocol';
import { useNav } from '../nav/NavProvider';
import { useRoomActions, useRoomsData, useRoomsList } from '../rooms';
import { isUnsent, pinnedMessage, pinsNeedLoad, type LocalMessage } from '../store';
import { useSession } from '../session';
import { Button } from '../ui/Button';
import { toast } from '../ui/toast';
import { Avatar } from '../ui/Avatar';
import { useLayout } from '../ui/layout';
import { FADE, NavBar, useBarChrome } from '../ui/TopBar';

const PinnedSheet = lazy(() => import('../components/room/PinnedSheet'));

const OFFLINE_TEXT = 'ออฟไลน์อยู่ อ่านข้อความเดิมได้ ส่งได้เมื่อกลับมาออนไลน์';
/** Messages already toasted for a full storage (once each, even if the room is left and opened again). */
const toldFull = new Set<string>();
const NO_MESSAGES: ReadonlyMap<string, LocalMessage> = new Map();
const NO_PINS: readonly PinRef[] = [];
/** Why looking for a pinned message stopped: the room is not on screen any more. */
const LEFT = 'left';

/**
 * The one scroll layer's padding (spec 7.2): the floating bars' heights (safe areas included), the
 * keyboard and iOS's pan. Under the last message, room for the bottom scroll edge's whole fade
 * (FADE, plus 2 px), so at the end of the list the last message and its status line sit clear of
 * the blur and tint. Scroll padding keeps focused messages out from under the bars.
 */
export const LIST_SPACE: CSSProperties = {
  paddingTop: 'calc(var(--bar-top, 0px) + var(--vv-top, 0px) + 8px)',
  paddingBottom: `calc(var(--bar-bottom, 0px) + var(--kb, 0px) + ${FADE + 2}px)`,
  scrollPaddingTop: 'calc(var(--bar-top, 0px) + var(--vv-top, 0px))',
  scrollPaddingBottom: 'calc(var(--bar-bottom, 0px) + var(--kb, 0px))',
};

/**
 * A chat room (spec 7.2, Figma 02, D11, D12, D17–D19). The message list is the page's only scroll
 * layer; the header and the composer float over it (glass passed, R15: each on an iOS 26 scroll
 * edge) and follow the keyboard through CSS variables (components/room/layout.ts).
 */
export function Room({ roomId, messageId }: { roomId: string; messageId?: string }) {
  const nav = useNav();
  // Keep presence in this room (no extra push) and continue sending delivery receipts.
  // Only the visible timeline may advance read receipts or follow new messages.
  const forward = useForward();
  /** A pinned message shown in a sheet, as the list can not be scrolled to it. `closing`: on its way out. */
  const [sheet, setSheet] = useState<{ id: string; miss: Miss; closing?: true } | null>(null);
  const covered = nav.route.name === 'viewer' || forward.active || (sheet !== null && !sheet.closing);
  const { me, status } = useSession();
  const { rooms, roomsError, staleRooms, isOnline } = useRoomsList();
  const { states, meta, outboxStatus, typingUsers, changeFailures } = useRoomsData();
  const { react, refreshRooms, currentRoom, loadPins, unpin, openRoom, loadOlder, ensureMessage, send, sendFiles, cancelSend, retry, edit, unsend, typing, setViewing, markRead } = useRoomActions();
  const { banner, notice: connection } = useConnectionNotice(OFFLINE_TEXT);
  const notice = connection ?? (staleRooms.includes(roomId) && <RefreshNotice onRetry={refreshRooms} />);
  const bottomChrome = useBarChrome('bottom');

  const state = states[roomId];
  const roomMeta = meta[roomId];
  const summary = rooms?.find((r) => r.id === roomId);
  const peer = summary?.peer ?? null;
  const peerName = peer ? peerDisplayName(peer) : '';
  const ready = roomMeta?.status === 'ready' && state !== undefined;
  // A room read from the cache shows its messages at once, but where the unread line goes, the first
  // scroll and "read" wait until it has caught up with the server (rooms.tsx, RoomMeta `catchingUp`).
  const settled = ready && roomMeta.catchingUp !== true;
  const loadFailed = roomMeta?.status === 'error';
  // Blocked or unfriended (spec 7.2, D12): no composer, no presence in the header.
  const closed = summary !== undefined && !summary.canSend;
  const slot = composerSlot(summary, roomsError);
  /** Known to take messages: reply, edit and unsend need it. */
  const roomOpen = summary?.canSend === true;

  const [anchor, setAnchor] = useState<number | null | undefined>(undefined);
  const [highlight, setHighlight] = useState<string | null>(null);
  const ringTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The header's scroll edge starts shown: a room opens scrolled to its end, and an edge that faded
  // in after the first scroll left messages bare under the title while the page slid in.
  const [atTop, setAtTop] = useState(false);
  const [showDown, setShowDown] = useState(false);
  /** The last message when the reader left the bottom: the jump button counts what came after it. */
  const [sinceId, setSinceId] = useState<string | null>(null);

  const root = useRef<HTMLDivElement>(null);
  const addFiles = useRef<((files: File[]) => void) | null>(null);
  const topBar = useRef<HTMLDivElement>(null);
  const bottomBar = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const didInitialScroll = useRef(false);
  const nearBottom = useRef(true);
  const lastScrollTop = useRef(-1);
  const prevLast = useRef<string | undefined>(undefined);
  const prependSnap = useRef<{ h: number; top: number } | null>(null);
  const loadingOlder = useRef(false);
  /** An older page failed: scrolling to the top stops asking again until the reader retries. */
  const olderFailed = useRef(false);

  // The right panel (desktop spec 5.4): not on the phone, where the title opens the friend's page.
  const layout = useLayout();
  const desktop = layout !== 'narrow';
  const panel = usePanel(layout, roomId);
  const panelOpen = desktop && panel.open && summary !== undefined;
  const frame = useRef<HTMLDivElement>(null);
  const panelButton = useRef<HTMLButtonElement>(null);
  /** Where focus goes back when the panel closes: the control that opened it. */
  const panelOpener = useRef<HTMLElement | null>(null);
  /** The reader opened the panel: its heading takes focus once it is on screen (not when a kept panel opens with the room). */
  const focusPanel = useRef(false);
  /** This click toggled the panel, so the room's own "a click on the room closes it" leaves it be. */
  const toggledNow = useRef(false);

  useEffect(() => {
    void openRoom(roomId);
    setViewing(roomId);
    return () => setViewing(null);
  }, [roomId, openRoom, setViewing]);

  // The room's pins: asked for when the room opens without them, and when one's content is not on this device.
  // After a failure not before the next connection (or change of the pins), so it never loops.
  const needsPins = ready && pinsNeedLoad(state);
  const pinsVersion = state?.pins?.version;
  useEffect(() => {
    if (needsPins && status === 'open') void loadPins(roomId);
  }, [needsPins, pinsVersion, status, roomId, loadPins]);

  const messages = useMemo(
    () => (state ? state.order.map((id) => state.messages.get(id)).filter((m): m is NonNullable<typeof m> => !!m) : []),
    [state],
  );
  const sent = useMemo(() => messages.filter((m) => m.status === 'sent'), [messages]);
  const firstId = messages[0]?.id;
  const last = messages[messages.length - 1];

  /** After any scroll or size change: pinned or not, the top edge, the jump button and its mark. */
  const syncScroll = useCallback((lastIdNow: string | null) => {
    const el = scroller.current;
    if (!el) return;
    const near = isNearBottom(el);
    nearBottom.current = near;
    setAtTop(el.scrollTop <= 0);
    setShowDown(showScrollDown(el));
    setSinceId((cur) => (near ? null : (cur ?? lastIdNow)));
  }, []);

  const pinToBottom = useCallback(() => {
    const el = scroller.current;
    if (!covered && el) el.scrollTop = el.scrollHeight;
  }, [covered]);

  const paused = useRef<{ top: number; seq: number; lastId: string | null } | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !didInitialScroll.current) return;
    if (covered) {
      // Snapshot once. The divider must be in the layout before measuring on return.
      paused.current ??= { top: el.scrollTop, seq: sent.at(-1)?.seq ?? 0, lastId: last?.id ?? null };
      const read = state?.members[me.id]?.lastReadSeq ?? 0;
      const first = firstUnreadSeq(sent, me.id, Math.max(paused.current.seq, read));
      if (first !== null) setAnchor(first);
    } else if (paused.current) {
      const { top, lastId } = paused.current;
      paused.current = null;
      el.scrollTop = top;
      syncScroll(lastId);
      // Do not snap back to the bottom on a resize if even one row is below the fold.
      if (el.scrollHeight > el.scrollTop + el.clientHeight + 1) nearBottom.current = false;
    }
  }, [covered, sent, last, state, me.id, syncScroll]);

  // Read is what has scrolled into view above the composer (spec 7.2), from the first scroll on: a
  // reader scrolled up to older messages leaves the new ones unread. A scroll asks again, and so does
  // any size change below, which can uncover messages without one (the keyboard closing, the
  // composer shrinking after a send, a taller window).
  const markSeen = useMarkSeen({
    roomId,
    sent,
    readSeq: state?.members[me.id]?.lastReadSeq ?? 0,
    started: !covered && ready && anchor !== undefined,
    bar: bottomBar,
    markRead,
  });

  // The bars and the keyboard resize the list's padding: a reader at the bottom stays there (the
  // latest message never hides under the composer or the keyboard); one higher up stays put.
  useBarHeight(root, topBar, '--bar-top', (delta) => {
    const el = scroller.current;
    if (!el) return;
    if (nearBottom.current) pinToBottom();
    else if (delta !== 0) el.scrollTop += delta;
    // Covered (a picture, forwarding, a pinned message's sheet): the place to come back to moves as well.
    if (paused.current) paused.current.top += delta;
    markSeen();
  });
  useBarHeight(root, bottomBar, '--bar-bottom', () => {
    if (nearBottom.current) pinToBottom();
    markSeen();
  });
  useKeyboardInsets(root, () => {
    if (nearBottom.current) pinToBottom();
    markSeen();
  });
  useResize(scroller, () => {
    if (nearBottom.current) pinToBottom();
    markSeen();
  });
  // The list's own content grows without the scroller's box changing: a link preview card lands after its
  // message, a picture or a longer edit settles. A reader at the bottom stays there; one scrolled up is left alone.
  const listShown = !loadFailed && ready && messages.length > 0;
  const onGrow = useRef(() => {});
  useLayoutEffect(() => {
    onGrow.current = () => {
      if (!didInitialScroll.current) return;
      if (nearBottom.current) pinToBottom();
      markSeen();
    };
  });
  useLayoutEffect(() => {
    const el = content.current;
    if (!listShown || !el) return;
    const ro = new ResizeObserver(() => onGrow.current());
    ro.observe(el);
    return () => ro.disconnect();
  }, [listShown]);

  // Snapshot the unread position once, when the room first shows messages it is sure of (settled).
  useEffect(() => {
    if (!settled || anchor !== undefined || !state) return;
    setAnchor(firstUnreadSeq(messages, me.id, state.members[me.id]?.lastReadSeq ?? 0));
  }, [settled, anchor, state, messages, me.id]);

  // First scroll: the "new messages" line just under the header, else the bottom.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !ready || anchor === undefined || didInitialScroll.current) return;
    didInitialScroll.current = true;
    const divider = el.querySelector<HTMLElement>('#unread-divider');
    if (divider) scrollInList(el, divider, 'start');
    else el.scrollTop = el.scrollHeight;
    prevLast.current = messages[messages.length - 1]?.id;
    syncScroll(prevLast.current ?? null);
  }, [ready, anchor, messages, syncScroll]);

  // Older messages keep what is on screen in place; a new one follows the reader at the bottom
  // (or me, when I sent it).
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !didInitialScroll.current) return;
    if (prependSnap.current) {
      // Set, not added to: Chrome may have moved the list by itself already (scroll anchoring), Safari not.
      const top = prependSnap.current.top + (el.scrollHeight - prependSnap.current.h);
      el.scrollTop = top;
      // Covered (a pinned message's sheet): the place to come back to has moved with it.
      if (paused.current) paused.current.top = top;
      prependSnap.current = null;
      return;
    }
    if (last && last.id !== prevLast.current) {
      const before = prevLast.current ?? null;
      prevLast.current = last.id;
      if (covered) return;
      if (nearBottom.current || last.senderId === me.id) el.scrollTop = el.scrollHeight;
      syncScroll(before);
    }
  }, [firstId, last, messages.length, me.id, syncScroll, covered]);

  /**
   * Just before older messages join the list above the reader: what is on screen stays where it is. Taken as
   * they join, not when they were asked for: the reader may have gone somewhere else meanwhile.
   */
  const keepPlace = useCallback(() => {
    const el = scroller.current;
    if (el && didInitialScroll.current) prependSnap.current = { h: el.scrollHeight, top: el.scrollTop };
  }, []);

  const fetchOlder = useCallback(
    (byHand: boolean) => {
      const el = scroller.current;
      // Not before the first scroll (a cached room catching up): the page's place could not be kept, and
      // the first scroll moves the list anyway.
      if (!el || !didInitialScroll.current || loadingOlder.current || !roomMeta?.hasMore || (olderFailed.current && !byHand)) return;
      loadingOlder.current = true;
      olderFailed.current = false;
      loadOlder(roomId, keepPlace)
        .catch(() => {
          prependSnap.current = null;
          olderFailed.current = true;
          // Spec 12: a toast, the page stays as it is.
          toast('โหลดข้อความเก่าไม่สำเร็จ', { action: { label: 'ลองใหม่', onAction: () => fetchOlder(true) } });
        })
        .finally(() => {
          loadingOlder.current = false;
        });
    },
    [loadOlder, keepPlace, roomId, roomMeta?.hasMore],
  );

  function onScroll() {
    if (covered) return;
    const el = scroller.current;
    if (!el) return;
    // A resize (window, rotation) fires a scroll event that moved nothing, often before the list's
    // ResizeObserver: it must not unpin a reader at the bottom when the list got shorter.
    if (el.scrollTop === lastScrollTop.current) {
      if (nearBottom.current) pinToBottom();
      return;
    }
    lastScrollTop.current = el.scrollTop;
    syncScroll(last?.id ?? null);
    markSeen();
    if (el.scrollTop < 60) fetchOlder(false);
  }

  function scrollToEnd(event: MouseEvent<HTMLElement>) {
    const el = scroller.current;
    if (!el) return;
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    // The button goes away under a keyboard user's focus: hand it on to the composer (the next
    // thing to do at the latest message), or the list itself when the room is closed.
    if (event.currentTarget.matches(':focus-visible')) {
      const field = bottomBar.current?.querySelector<HTMLTextAreaElement>('textarea:not(:disabled)');
      (field ?? el).focus({ preventScroll: true });
    }
  }

  async function jumpTo(id: string) {
    if ((await ensureMessage(roomId, id)) !== 'found') {
      toast('ไม่พบข้อความต้นทาง');
      return;
    }
    await showMessage(id);
  }

  /** Scrolls to a loaded message and rings it for a moment; resolves once it is on screen. */
  function showMessage(id: string): Promise<void> {
    prependSnap.current = null;
    return new Promise((done) =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const el = scroller.current;
          const target = document.getElementById(`msg-${id}`);
          if (el && target) scrollInList(el, target, 'center');
          setHighlight(id);
          // One timer: that of an earlier visit to the same message must not cut this one short.
          clearTimeout(ringTimer.current);
          ringTimer.current = setTimeout(() => setHighlight(null), 1500);
          done();
        }),
      ),
    );
  }

  // The pinned bar goes round the room's pins, newest first (lib/pins); where it is belongs to this visit.
  const pins = state?.pins?.items ?? NO_PINS;
  const [storedCycle, setCycle] = useState<Cycle | null>(null);
  const cycle = cycleOn(storedCycle, pins);
  if (cycle !== storedCycle) setCycle(cycle);
  const pinsNow = useRef(pins);
  useLayoutEffect(() => {
    pinsNow.current = pins;
  });
  /** On its way to a pinned message; aborted when that takes too long, or (LEFT) when the reader went elsewhere. */
  const onTheWay = useRef<AbortController | null>(null);
  const [going, setGoing] = useState(false);
  useEffect(() => () => onTheWay.current?.abort(LEFT), [roomId]);
  /** A press on the bar while the room was still catching up: it counts once it has. */
  const [tapped, setTapped] = useState<{ viaKeyboard: boolean } | null>(null);
  useEffect(() => {
    if (!settled || anchor === undefined || !tapped) return;
    setTapped(null);
    void goToPin(tapped.viaKeyboard);
  }, [settled, anchor, tapped]);

  async function goToPin(viaKeyboard: boolean) {
    if (!cycle || onTheWay.current) return;
    // Not before the room's own first scroll, which would move the list away again: once it has been made.
    if (!settled) {
      setTapped({ viaKeyboard });
      return;
    }
    const id = cycle.shown;
    const way = new AbortController();
    onTheWay.current = way;
    // Shown only when there is something to wait for: a loaded message is there at once.
    setGoing(!state?.messages.has(id));
    const timer = setTimeout(() => way.abort(), PIN_JUMP_MS);
    try {
      const miss = await missOf(id, way.signal);
      if (way.signal.reason === LEFT) return;
      if (miss) {
        const now = currentRoom(roomId);
        if (now && pinnedMessage(now, id)) setSheet({ id, miss });
        else toast('ไม่พบข้อความต้นทาง');
        return;
      }
      await showMessage(id);
      // As a link does: Enter on the message then opens its menu. A finger's focus stays where it is.
      if (viaKeyboard) document.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
      nextPin(id);
    } finally {
      clearTimeout(timer);
      onTheWay.current = null;
      setGoing(false);
    }
  }

  /** Loads the list back to the message; null once it is there, else why it is not. */
  async function missOf(id: string, signal: AbortSignal): Promise<Miss | null> {
    if (state?.messages.has(id)) return null;
    if (status !== 'open') return 'offline';
    const reach = await ensureMessage(roomId, id, { signal, beforeMerge: keepPlace });
    if (reach === 'found') return null;
    return reach === 'too_old' ? 'old' : 'slow';
  }

  /** The visit to `id` is over; a pin that came meanwhile keeps its place in the bar. */
  const nextPin = (id: string) => setCycle((c) => (c?.shown === id ? cycleNext(c, pinsNow.current) : c));

  const sheetPinned = sheet !== null && pins.some((p) => p.messageId === sheet.id);
  const sheetMessage = sheetPinned ? pinnedMessage(state!, sheet.id) : undefined;
  // Gone from under the reader (unpinned, replaced, unsent): the room is not covered any more.
  if (sheet && !sheet.closing && !sheetMessage) setSheet({ ...sheet, closing: true });

  // What the friend just did to the pins, for a screen reader: only what happens while the room is open, and
  // not what I did on another device. The bar itself says it to everyone else.
  const change = state?.pins?.change;
  const [oldChange] = useState(change?.cursor);
  const pinNews = change && change.cursor !== oldChange && change.actor !== me.id ? pinChangeText(change, peerName) : '';

  const jumped = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!settled || !messageId || jumped.current === messageId) return;
    jumped.current = messageId;
    void jumpTo(messageId);
  }, [settled, messageId]);

  // An edit or unsend that got a nack, or no ack in time.
  const failures = changeFailures[roomId] ?? 0;
  const seenFailures = useRef(failures);
  useEffect(() => {
    if (failures > seenFailures.current) toast('ทำไม่สำเร็จ ลองอีกครั้ง');
    seenFailures.current = failures;
  }, [failures]);

  const target = useComposerTarget(state?.messages, roomOpen);
  const { replyId, editing } = target;
  // Files dropped on the room join the composer's tray (desktop spec 7.4), when the attach menu would work:
  // the composer is there, its summary is known (`waiting`) and no message is being edited.
  const drop = useFileDrop(root, slot === 'composer' && summary !== undefined && editing === null, (files) => addFiles.current?.(files));
  const openForward = (id: string) => {
    const message = state?.messages.get(id);
    if (message) forward.open(message);
  };
  const pinActions = usePinActions({ roomId, state, meId: me.id, peerName });
  const menu = useMessageMenu({
    pins: state?.pins && roomOpen && status === 'open' ? { has: (id) => pins.some((p) => p.messageId === id), ...pinActions } : undefined,
    onForward: openForward,
    messages: state?.messages ?? NO_MESSAGES,
    meId: me.id,
    peerName,
    roomOpen,
    onReply: target.reply,
    onEdit: target.edit,
    unsend: (id) => unsend(roomId, id),
  });

  // The reader did something else on the way to a pin: no sheet comes up over it, and the list stays put.
  const elsewhere = nav.route.name === 'viewer' || forward.active || menu.liftedId !== null;
  useEffect(() => {
    if (!elsewhere) return;
    onTheWay.current?.abort(LEFT);
    setTapped(null);
  }, [elsewhere]);

  const timeline = useMemo(() => buildTimeline(messages, { now: Date.now(), firstUnreadSeq: anchor ?? null }), [messages, anchor]);
  const cursors = state ? peerCursors(state.members, me.id) : { lastReadSeq: 0, lastDeliveredSeq: 0 };
  const unseen = unseenCount(messages, sinceId, me.id);
  // Password set from the banner (F12): the banner and its button go, so focus moves on (see focusAfterPasswordSet).
  const { banner: nudge, sheet: passwordSheet } = usePasswordNudge(!me.hasPassword && messages.some((m) => m.senderId !== me.id), (viaKeyboard) =>
    focusAfterPasswordSet(viaKeyboard, { topBar: topBar.current, list: scroller.current, bottomBar: bottomBar.current }),
  );
  // A picture or video was tapped: the viewer opens over this room, which stays mounted under it.
  const { push } = nav;
  const onOpenMedia = useCallback((_messageId: string, attachmentId: string) => push({ name: 'viewer', roomId, attachmentId }), [push, roomId]);
  // The app's storage is full: said once for the message that hit it, not at every render (Figma P10.2).
  useEffect(() => {
    for (const [id, st] of Object.entries(outboxStatus)) {
      if (st.kind !== 'failed' || st.reason !== 'storage_full' || toldFull.has(id) || !state?.messages.has(id)) continue;
      toldFull.add(id);
      toast('พื้นที่เก็บไฟล์ของแอปเต็มแล้ว', { id: 'storage-full', description: 'ตอนนี้ส่งได้แค่ข้อความ' });
    }
  }, [outboxStatus, state?.messages]);
  const typingNow = typingUsers(roomId).length > 0;
  const replyTarget = replyId ? state?.messages.get(replyId) : undefined;

  function closePanel(restoreFocus: boolean) {
    panel.close();
    if (!restoreFocus) return;
    const back = panelOpener.current?.isConnected ? panelOpener.current : panelButton.current;
    back?.focus({ preventScroll: true });
  }

  /** The bar's button and the title block, picture included (R3, F15): each opens the panel, or closes it. */
  function togglePanel() {
    toggledNow.current = true;
    if (panelOpen) {
      closePanel(true);
      return;
    }
    // Focus comes back to what opened it (the title or the bar's button); anything else hands over to the button.
    const at = document.activeElement;
    const fromBar = at instanceof HTMLElement && topBar.current?.contains(at) && !at.closest('[aria-hidden="true"]');
    panelOpener.current = fromBar ? at : panelButton.current;
    focusPanel.current = true;
    if (!panel.open) panel.toggle();
  }

  useEffect(() => {
    if (!panelOpen || !focusPanel.current) return;
    focusPanel.current = false;
    frame.current?.querySelector<HTMLElement>('[data-room-panel] h2')?.focus({ preventScroll: true });
  }, [panelOpen]);

  let subtitle: string | undefined;
  if (summary && !closed) subtitle = typingNow ? 'กำลังพิมพ์…' : peer && isOnline(peer) ? 'ออนไลน์' : undefined;

  /** Where focus lands when what had it is gone: the room's name, never the composer (it raises the keyboard). */
  function focusTitle() {
    focusAfterPasswordSet(false, { topBar: topBar.current, list: scroller.current, bottomBar: bottomBar.current })?.focus({ preventScroll: true });
  }

  const shownPin = cycle ? pins.findIndex((p) => p.messageId === cycle.shown) : -1;
  const pinnedBar = ready && shownPin >= 0 && (
    <PinnedBar
      index={shownPin}
      count={pins.length}
      text={pinText(pinnedMessage(state, pins[shownPin]!.messageId))}
      by={pinnedByText(pins[shownPin]!.by, me.id, peerName, peer?.username === '')}
      busy={going || tapped !== null}
      onGo={(viaKeyboard) => void goToPin(viaKeyboard)}
      onGoneFocused={focusTitle}
    />
  );

  const below =
    notice || nudge || pinnedBar ? (
      <div className="flex flex-col gap-[8px]">
        {notice}
        {nudge}
        {pinnedBar}
      </div>
    ) : null;

  let body: ReactNode;
  if (loadFailed) {
    body = <RoomLoadError onRetry={() => openRoom(roomId)} />;
  } else if (!ready) {
    body = <RoomSkeleton />;
  } else if (messages.length === 0) {
    body = <p className="px-[16px] py-[48px] text-center text-secondary text-sub">ยังไม่มีข้อความ ทักทายกันได้เลย</p>;
  } else {
    body = (
      <div ref={content}>
        {roomMeta?.hasMore && (
          <div className="flex justify-center pt-[8px]">
            <Button kind="ghost" size="sm" label="โหลดข้อความเก่า" onClick={() => fetchOlder(true)} />
          </div>
        )}
        <Timeline
          items={timeline}
          state={state!}
          meId={me.id}
          peerName={peerName}
          cursors={cursors}
          statusId={lastStatusId(messages, me.id)}
          highlight={highlight}
          roomOpen={roomOpen}
          liftedId={menu.liftedId}
          editingId={editing?.id ?? null}
          outbox={outboxStatus}
          onRetry={(id) => retry(roomId, id)}
          onCancel={(id) => cancelSend(roomId, id)}
          onOpenMedia={onOpenMedia}
          onJump={(id) => void jumpTo(id)}
          onOpenMenu={menu.openMenu}
          onForward={openForward}
          onReply={target.reply}
        />
      </div>
    );
  }

  const roomContent = (
    // overflow-clip, not hidden: a hidden-overflow box is still a scroll container that iOS can
    // scroll to show the focused composer, which would shift the whole room up.
    <div
      ref={root}
      data-scroll-top={atTop ? '' : undefined}
      className={`relative h-full overflow-clip${desktop ? ' min-w-0 flex-1' : ''}`}
      // Desktop, 800–1279 px: a click on the room closes the floating panel (not the click that opened it).
      onClickCapture={desktop ? () => void (toggledNow.current = false) : undefined}
      onClick={desktop ? () => void (!toggledNow.current && panelOpen && layout === 'wide' && closePanel(false)) : undefined}
    >
      <p role="status" data-pin-news className="sr-only">
        {/* A new node each time, so the same words twice in a row are read out twice. */}
        {pinNews && <span key={change?.cursor}>{pinNews}</span>}
      </p>

      <div ref={topBar} className="absolute inset-x-0 z-10" style={{ top: 'var(--vv-top, 0px)' }}>
        <NavBar
          onBack={nav.back}
          title={summary ? (peer ? peerName : 'แชท') : undefined}
          subtitle={subtitle}
          // Desktop: the 40 px slot is there from the first frame, so the bar does not appear when the room's summary arrives.
          // The picture is part of the title's block (F15), so a click on it toggles the panel as the title does (R3).
          leading={
            peer ? (
              <span aria-hidden data-panel-avatar className="shrink-0">
                <Avatar name={peerName} size={40} avatarId={peer.avatarId} />
              </span>
            ) : (
              <span aria-hidden className="size-[40px] shrink-0" />
            )
          }
          trailing={
            desktop && (
              <button
                ref={panelButton}
                type="button"
                aria-label={PANEL_HEADING}
                aria-pressed={panelOpen}
                onClick={togglePanel}
                className={`${PANEL_BUTTON}${panelOpen ? ' bg-chip' : ''}`}
              >
                <PanelRight aria-hidden className="size-[20px]" />
              </button>
            )
          }
          onTitleTap={
            desktop
              ? summary
                ? togglePanel
                : undefined
              : peer && peer.username !== ''
                ? () => nav.push({ name: 'friend', userId: peer.userId })
                : undefined
          }
          muted={summary?.notify === 'none'}
          below={below}
        />
      </div>

      <div
        ref={scroller}
        onScroll={onScroll}
        role="region"
        aria-label="ข้อความ"
        aria-busy={!ready && !loadFailed}
        tabIndex={-1}
        data-chat-scroller
        style={LIST_SPACE}
        // overflow-x-clip: a swiped bubble (up to 72 px past its edge) must not make the list scroll sideways.
        className="absolute inset-0 overflow-x-clip overflow-y-auto overscroll-contain px-[16px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink"
      >
        {body}
      </div>

      <div
        ref={bottomBar}
        style={{ bottom: 'var(--kb, 0px)' }}
        className={`absolute inset-x-0 z-10 px-[16px] pt-[8px] pb-[max(8px,calc(var(--safe-b,env(safe-area-inset-bottom))_+_4px))] ${bottomChrome.className}`}
      >
        {/* Fade the existing wash to solid behind the composer, then cover the transparent
            iOS keyboard toolbar. Keep this out of the measured bar height. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0"
          style={{
            bottom: 'calc(0px - var(--kb, 0px))',
            height: 'calc(var(--kb, 0px) + min(32px, var(--kb, 0px)))',
            background: 'linear-gradient(to bottom, transparent, var(--color-bg) min(32px, var(--kb, 0px)))',
          }}
        />
        {bottomChrome.backdrop}
        <div className="relative">
          {slot === 'closed' && summary ? (
            <ClosedRoomBar peer={peer} peerName={peerName} blockedByMe={summary.blockedByMe} />
          ) : slot === 'roomsError' ? (
            <RoomInfoError onRetry={refreshRooms} />
          ) : (
            <Composer
              roomId={roomId}
              disabledReason={banner === 'offline' ? 'offline' : null}
              waiting={!summary}
              replyTo={replyTarget ? { name: replyTarget.senderId === me.id ? 'คุณ' : peerName, text: messageSnippet(replyTarget, 80) } : null}
              editing={editing}
              onSend={(text) => {
                const ok = send(roomId, text, replyId ?? undefined);
                if (ok) target.clear();
                return ok;
              }}
              onSendFiles={(files, text) => {
                const res = sendFiles(roomId, files, text, replyId ?? undefined);
                // The reply stays when nothing was sent (every file refused, no text).
                if (res.refused.length < files.length || text.trim() !== '') target.clear();
                return res;
              }}
              onEdit={(id, text) => {
                // Saved unchanged: nothing to send, and no "แก้ไขแล้ว" on a message that wasn't.
                const ok = text.trim() === editing?.text.trim() || edit(roomId, id, text);
                if (ok) target.clear();
                return ok;
              }}
              onCancel={target.clear}
              onTyping={() => typing(roomId)}
              addFiles={addFiles}
            />
          )}
        </div>
      </div>

      {/*
        Layer order in the room, bottom to top:
        1. messages;
        2. the bars (top chrome, composer), with their scroll edges;
        3. floating controls such as the scroll-down button, which come after the bars so no edge blurs them;
        4. the message menu overlay.
      */}
      {showDown && (
        <div className="absolute left-1/2 -translate-x-1/2 z-10" style={{ bottom: 'calc(var(--bar-bottom, 0px) + var(--kb, 0px) + 8px)' }}>
          <ScrollDownButton count={unseen} onClick={scrollToEnd} />
        </div>
      )}

      {menu.overlay}
      {sheet && state && (
        <Suspense fallback={null}>
          <PinnedSheet
            key={sheet.id}
            roomId={roomId}
            message={sheetMessage}
            unsent={isUnsent(state, sheet.id)}
            meId={me.id}
            peerName={peerName}
            miss={sheet.miss}
            canUnpin={roomOpen && status === 'open'}
            onUnpin={() => void unpin(roomId, sheet.id)}
            onClose={() => {
              setSheet({ ...sheet, closing: true });
              nextPin(sheet.id);
            }}
            onClosed={() => {
              setSheet(null);
              // The bar it came from may be gone with the last pin.
              if (document.activeElement === document.body) focusTitle();
            }}
          />
        </Suspense>
      )}
      {forward.dialog}
      {drop.over && <DropOverlay name={peerName} />}
      {passwordSheet}
    </div>
  );

  const view = (
    <ReactionProvider me={me.id} peer={peerName} avatarId={peer?.avatarId} messages={state?.messages ?? NO_MESSAGES}
      write={react && roomOpen && status === 'open' ? (id, emoji, active) => react(roomId, id, emoji, active) : undefined}>
      {roomContent}
    </ReactionProvider>
  );
  if (!desktop) return view;
  // Desktop: the room and its panel side by side (dock), or the panel over the room's right edge
  // (float). One frame for both, so crossing 1280 px moves the panel without mounting it again.
  return (
    <div ref={frame} className="relative flex h-full">
      {view}
      {panelOpen && <RoomPanel room={summary} mode={layout === 'dock' ? 'dock' : 'float'} onClose={() => closePanel(true)} />}
    </div>
  );
}
