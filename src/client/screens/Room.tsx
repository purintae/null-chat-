import { useForward } from '../components/useForward';
import { ReactionProvider } from '../components/reactions/ReactionContext';
import { PanelRight, Search } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ClosedRoomBar } from '../components/ClosedRoomBar';
import { Composer } from '../components/Composer';
import { BeforeChange } from '../components/room/BeforeChange';
import { DropOverlay } from '../components/room/DropOverlay';
import { RefreshNotice, useConnectionNotice } from '../components/ConnectionNotice';
import { heldRow, putBack, scrollInList, useBarHeight, useKeyboardInsets, useResize, type HeldRow } from '../components/room/layout';
import { focusAfterPasswordSet, usePasswordNudge } from '../components/room/PasswordNudge';
import { useComposerTarget } from '../components/room/useComposerTarget';
import { PANEL_BUTTON, PANEL_HEADING, RoomPanel } from '../components/room/RoomPanel';
import { RoomInfoError, RoomLoadError, RoomSkeleton, ScrollDownButton } from '../components/room/RoomStates';
import { SearchBar } from '../components/room/SearchBar';
import { SearchResults } from '../components/room/SearchResults';
import { Timeline } from '../components/room/Timeline';
import { useCentred } from '../components/room/useCentred';
import { tripText, useJump, type Trip } from '../components/room/useJump';
import { useMarkSeen } from '../components/room/useMarkSeen';
import { useMessageMenu } from '../components/room/useMessageMenu';
import { usePages } from '../components/room/usePages';
import { usePinActions } from '../components/room/usePinActions';
import { usePinnedBar } from '../components/room/usePinnedBar';
import { useScheduledBar } from '../components/room/useScheduledBar';
import { useScheduleSheet } from '../components/room/useScheduleSheet';
import { usePanel } from '../components/room/usePanel';
import { useQuotes } from '../components/room/useQuotes';
import { resultPlace, useRoomSearch } from '../components/room/useRoomSearch';
import { useSearchTrips } from '../components/room/useSearchTrips';
import { peerDisplayName } from '../copy';
import { deletedPeer } from '../lib/deletedFiles';
import { useFileDrop } from '../lib/fileDrop';
import { finePointer } from '../lib/keyboard';
import { messageSnippet } from '../lib/media';
import { lastStatusId, peerCursors } from '../lib/messageStatus';
import { composerSlot, distanceFromBottom, isNearBottom, showScrollDown, unseenCount } from '../lib/room';
import { buildTimeline, firstUnreadSeq } from '../lib/timeline';
import { useNav } from '../nav/NavProvider';
import type { Route } from '../nav/routes';
import { findMessage, shownList } from '../oldRange';
import { useRoomActions, useRoomsData, useRoomsList } from '../rooms';
import { isUnsent, pinsNeedLoad, type LocalMessage } from '../store';
import { useSession } from '../session';
import { useOnline } from '../useConnBanner';
import { Button } from '../ui/Button';
import { toast } from '../ui/toast';
import { Avatar } from '../ui/Avatar';
import { useLayout } from '../ui/layout';
import { BarButton, FADE, NavBar, useBarChrome } from '../ui/TopBar';

const OFFLINE_TEXT = 'ออฟไลน์อยู่ อ่านข้อความเดิมได้ ส่งได้เมื่อกลับมาออนไลน์';
/** Messages already toasted for a full storage (once each, even if the room is left and opened again). */
const toldFull = new Set<string>();
const SEARCH_LABEL = 'ค้นหาในแชท';
/** How long a list of waiting messages may take to come up by itself: later the reader is at something else. */
const LIST_WAIT_MS = 10_000;
const NO_MESSAGES: ReadonlyMap<string, LocalMessage> = new Map();
/**
 * Where the list has to stand after a change of its rows: a row where it was, a message in the middle, or at its
 * end. `endAt`: the list's height, for a reader who was at the very end of the room and stays there instead;
 * `centred`: the message just gone to, which goes back to the middle.
 */
type Place = { at: 'row'; row: HeldRow; endAt?: number; centred: string | null } | { at: 'middle'; id: string } | { at: 'end' };
/**
 * Arrivals for the waiting list that a room has taken up. Each is taken once: the room can be mounted again with the
 * same route (back from a page over it), and that opens nothing.
 */
const arrived = new WeakSet<Route>();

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
export function Room({ roomId, messageId, arrival }: {
  roomId: string;
  messageId?: string;
  /** The route, when it asks for the list of waiting messages: a new one each time it is asked for. */
  arrival?: Route;
}) {
  const nav = useNav();
  // Keep presence in this room (no extra push) and continue sending delivery receipts.
  // Only the visible timeline may advance read receipts or follow new messages.
  const forward = useForward();
  const { me, status } = useSession();
  const { rooms, roomsError, staleRooms, isOnline } = useRoomsList();
  const { states, meta, outboxStatus, typingUsers, changeFailures, settledSchedule } = useRoomsData();
  const { react, refreshRooms, currentRoom, loadPins, loadScheduled, nextScheduled, schedule, dropHeldId, ackSettledSchedule, openRoom, goTo, toLatest, keepQuote, send, sendFiles, cancelSend, retry, edit, unsend, typing, setViewing, markRead } = useRoomActions();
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
  /** The room stands where it opens: its first scroll is made in the same step as the anchor. */
  const placed = settled && anchor !== undefined;
  const [highlight, setHighlight] = useState<string | null>(null);
  /** The message that is being brought on screen, or was last. */
  const showing = useRef<string | null>(null);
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
  const downButton = useRef<HTMLDivElement>(null);
  const didInitialScroll = useRef(false);
  const nearBottom = useRef(true);
  const lastScrollTop = useRef(-1);
  const prevLast = useRef<string | undefined>(undefined);
  /** Set just before the rows change, for the layout effect right after. */
  const place = useRef<Place | null>(null);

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
    return () => {
      setViewing(null);
      // The room opens at its latest messages again.
      toLatest(roomId);
    };
  }, [roomId, openRoom, setViewing, toLatest]);

  // The room's pins: asked for when the room opens without them, and when one's content is not on this device.
  // After a failure not before the next connection (or change of the pins), so it never loops.
  const needsPins = ready && pinsNeedLoad(state);
  const pinsVersion = state?.pins?.version;
  useEffect(() => {
    if (needsPins && status === 'open') void loadPins(roomId);
  }, [needsPins, pinsVersion, status, roomId, loadPins]);

  // My messages that wait for their time: asked for when the room opens, and again after a reconnect.
  useEffect(() => {
    if (status === 'open') void loadScheduled(roomId);
  }, [status, roomId, loadScheduled]);

  // Two lists: the latest messages (`live`), which say what is new, read and last, and the ones on screen
  // (`shown`), which are an older stretch of the room after going far back (`old`, oldRange.ts).
  const live = useMemo(
    () => (state ? state.order.map((id) => state.messages.get(id)).filter((m): m is NonNullable<typeof m> => !!m) : []),
    [state],
  );
  const sent = useMemo(() => live.filter((m) => m.status === 'sent'), [live]);
  const last = live[live.length - 1];
  const hasMore = roomMeta?.hasMore === true;
  const shown = useMemo(() => state && shownList(state, hasMore), [state, hasMore]);
  const old = shown?.old === true;
  const shownMessages = shown?.messages ?? NO_MESSAGES;
  const rows = useMemo(() => (old ? shown!.order.map((id) => shown!.messages.get(id)!) : live), [old, shown, live]);
  const stretch = state?.range?.target;
  const { centre, held: heldCentred, keep: keepCentred, scrolled: centredScrolled, release: releaseCentred } = useCentred({ list: scroller, topBar, bottomBar, down: downButton, old });

  const connected = status === 'open';
  const online = useOnline();
  const loaded = (id: string) => state?.messages.has(id) === true || state?.range?.messages.has(id) === true;
  const { travel, leave, going } = useJump({
    roomId,
    online,
    loaded,
    goTo: (room, id, o) => goTo(room, id, { ...o, beforeMerge: () => void (place.current = { at: 'middle', id }) }),
  });
  const pinned = usePinnedBar({
    roomId,
    state,
    meId: me.id,
    peerName,
    peerDeleted: peer?.username === '',
    ready,
    placed,
    roomOpen,
    connected,
    loaded,
    going,
    visit,
    focusTitle,
    onMenu: forgetTrips,
  });
  // Unsent as this device was told, or as the message says itself when it is asked for only now.
  const target = useComposerTarget((id) => state !== undefined && (isUnsent(state, id) || !!findMessage(state, id)?.deletedAt), roomOpen);
  const { replyId } = target;
  const time = useScheduleSheet({ roomId });
  const scheduled = useScheduledBar({ roomId, state, roomOpen, online, target, pick: time.pick, onOpen: forgetTrips, onSent: sentNow, focusTitle });
  const { editing } = scheduled;
  const searchField = useRef<HTMLInputElement>(null);
  const results = useSearchTrips({
    search: useRoomSearch({ roomId, state: ready ? state : undefined, online, gonePeer: deletedPeer(summary) }),
    field: searchField,
    visit: visitResult,
    leave,
    onClose: letGo,
    onClosed: focusAfterSearch,
  });
  const { search } = results;
  /** The result the room was taken to last: its words are marked in the bubble, which can make it taller. */
  const found = useMemo(() => (search.at === null ? null : { id: search.at, words: search.words }), [search.at, search.words]);
  const searching = search.mode !== 'off';
  // Everything the list is made of, the line above what is new and the marks of the search included. Not `state`,
  // nor its map of messages: a read receipt makes those new too.
  const shows = useMemo(() => [...live, state?.range, state?.quotes, state?.pendingOps, anchor, found], [live, state, anchor, found]);
  /** The results are over the messages and the composer, which stay as they are under them. */
  const listOpen = search.mode === 'list';
  const covered = nav.route.name === 'viewer' || forward.active || pinned.covering || time.covering || scheduled.covering || listOpen;

  /** After any scroll or size change: pinned or not, the top edge, the jump button and its mark. */
  const syncScroll = useCallback(
    (lastIdNow: string | null) => {
      const el = scroller.current;
      if (!el) return;
      // The end of an older stretch is not the end of the room: staying at it would load the room down to it.
      const near = !old && isNearBottom(el);
      nearBottom.current = near;
      setAtTop(el.scrollTop <= 0);
      setShowDown(showScrollDown(el));
      setSinceId((cur) => (near ? null : (cur ?? lastIdNow)));
    },
    [old],
  );

  const pinToBottom = useCallback(() => {
    const el = scroller.current;
    if (!covered && !old && el) el.scrollTop = el.scrollHeight;
  }, [covered, old]);

  /** After a size change: a message just gone to stays in the middle, a reader at the bottom there, one higher up is left alone. */
  function stayPut() {
    if ((covered || !keepCentred()) && nearBottom.current) pinToBottom();
    markSeen();
  }

  /** `toEnd`: the reader sent a waiting message from under what covers the room, and comes back to its end. */
  const paused = useRef<{ top: number; atEnd: boolean; toEnd?: true; seq: number; lastId: string | null } | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !didInitialScroll.current) return;
    if (covered) {
      // Snapshot once. The divider must be in the layout before measuring on return.
      paused.current ??= { top: el.scrollTop, atEnd: !old && distanceFromBottom(el) <= 1, seq: sent.at(-1)?.seq ?? 0, lastId: last?.id ?? null };
      const read = state?.members[me.id]?.lastReadSeq ?? 0;
      const first = firstUnreadSeq(sent, me.id, Math.max(paused.current.seq, read));
      if (first !== null) setAnchor(first);
    } else if (paused.current) {
      const { top, atEnd, toEnd, lastId } = paused.current;
      paused.current = null;
      // Who was at the end is at the end again, wherever it is by now: the search's keyboard may still be up. Not
      // past what came meanwhile, but for messages of mine that waited and went out.
      const since = live.slice(live.findIndex((m) => m.id === lastId) + 1);
      const stays = atEnd && since.every((m) => scheduled.waited(m.id));
      el.scrollTop = !old && (toEnd || stays) ? el.scrollHeight : top;
      syncScroll(lastId);
      // Do not snap back to the bottom on a resize if even one row is below the fold.
      if (el.scrollHeight > el.scrollTop + el.clientHeight + 1) nearBottom.current = false;
    }
  }, [covered, old, live, sent, last, state, me.id, syncScroll]);

  // Read is what has scrolled into view above the composer (spec 7.2), from the first scroll on: a
  // reader scrolled up to older messages leaves the new ones unread. A scroll asks again, and so does
  // any size change below, which can uncover messages without one (the keyboard closing, the
  // composer shrinking after a send, a taller window).
  const markSeen = useMarkSeen({
    roomId,
    sent,
    readSeq: state?.members[me.id]?.lastReadSeq ?? 0,
    // Read counts everything above the reader, so nothing is read from an older stretch.
    started: !covered && !old && ready && anchor !== undefined,
    bar: bottomBar,
    markRead,
  });

  // The bars and the keyboard resize the list's padding: a reader at the bottom stays there (the
  // latest message never hides under the composer or the keyboard); one higher up stays put.
  useBarHeight(root, topBar, scroller, '--bar-top', (delta, top) => {
    const el = scroller.current;
    if (!el) return;
    if (covered || !keepCentred()) {
      if (nearBottom.current) pinToBottom();
      else if (delta !== 0) el.scrollTop = top + delta;
    }
    // Covered (a picture, forwarding, a sheet of the room): the place to come back to moves as well.
    if (paused.current) paused.current.top += delta;
    markSeen();
  });
  useBarHeight(root, bottomBar, scroller, '--bar-bottom', stayPut);
  useKeyboardInsets(root, stayPut);
  useResize(scroller, stayPut);
  // The list's own content grows without the scroller's box changing: a link preview card lands after its
  // message, a picture or a longer edit settles. A reader at the bottom stays there; one scrolled up is left alone.
  const listShown = !loadFailed && ready && rows.length > 0;
  const onGrow = useRef(() => {});
  useLayoutEffect(() => {
    onGrow.current = () => {
      if (didInitialScroll.current) stayPut();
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
    setAnchor(firstUnreadSeq(live, me.id, state.members[me.id]?.lastReadSeq ?? 0));
  }, [settled, anchor, state, live, me.id]);

  // First scroll: the "new messages" line just under the header, else the bottom.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !ready || anchor === undefined || didInitialScroll.current) return;
    didInitialScroll.current = true;
    const divider = el.querySelector<HTMLElement>('#unread-divider');
    if (divider) scrollInList(el, divider, 'start');
    else el.scrollTop = el.scrollHeight;
    prevLast.current = last?.id;
    syncScroll(prevLast.current ?? null);
  }, [ready, anchor, last, syncScroll]);

  /** The older stretch that was on screen last, by its target; undefined for the latest messages. */
  const shownStretch = useRef<string | undefined>(undefined);
  /**
   * Just before the list changes, above the reader or below: what is on screen stays where it is. It is taken
   * before every change of what the list shows (BeforeChange), so the reader's last scroll counts; a page or an
   * answer that joins takes it as well.
   */
  const holdPlace = useCallback(() => {
    const el = scroller.current;
    // The reader is being taken somewhere in this same step.
    if (!el || !didInitialScroll.current || (place.current && place.current.at !== 'row')) return;
    const row = heldRow(el);
    // Only at the very end, not near it: one row below the fold is already a place to keep. The end of an
    // older stretch is not the end of the room.
    const atEnd = shownStretch.current === undefined && distanceFromBottom(el) <= 1;
    place.current = row && { at: 'row', row, ...(atEnd && { endAt: el.scrollHeight }), centred: heldCentred() };
  }, [heldCentred]);
  const pages = usePages({ roomId, connected, placed, stretch, hasOlder: shown?.hasOlder === true, holdPlace });

  // The rows changed. Before anything is painted the list stands where it has to: a message that was gone to in
  // the middle, the end of the room when an older stretch was left, else what was on screen where it was. A new
  // message then follows the reader at the bottom (or me, when I sent it).
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !didInitialScroll.current) return;
    const left = shownStretch.current;
    shownStretch.current = stretch;
    // An older stretch that did not join the latest messages went away (the room is loaded again): to the end.
    const gone = left !== undefined && stretch === undefined && !state?.messages.has(left);
    if (gone && place.current?.at !== 'middle') place.current = { at: 'end' };
    if (!listShown) return; // still loading: once the list is there
    const to = place.current;
    place.current = null;
    const before = prevLast.current ?? null;
    const lastId = last?.id ?? null;
    prevLast.current = last?.id;
    if (to?.at === 'end') {
      el.scrollTop = el.scrollHeight;
      if (paused.current) paused.current.top = el.scrollTop;
      syncScroll(lastId);
      return;
    }
    if (to?.at === 'middle') {
      centre(to.id);
      paused.current = null;
      syncScroll(lastId);
      return;
    }
    // What the room does itself is no scroll of the reader's: the message stays in the middle.
    if (to?.centred && !covered) centre(to.centred);
    else if (to?.endAt !== undefined && (!paused.current || paused.current.lastId === lastId)) {
      // At the end it is the end that stays: a quote that grew in view would push the last message down. Not over
      // a message that came while the room was covered.
      if (el.scrollHeight !== to.endAt) {
        el.scrollTop = el.scrollHeight;
        if (paused.current) paused.current.top = el.scrollTop;
      }
    } else if (to) {
      const added = putBack(el, to.row);
      // Covered (a sheet of the room): the place to come back to has moved with it.
      if (paused.current) paused.current.top += added;
    }
    if (covered) return;
    if (last && !old && lastId !== before) {
      // One that waited for its time goes out by itself: a reader further up is left alone.
      if (nearBottom.current || (last.senderId === me.id && !scheduled.waited(last.id))) el.scrollTop = el.scrollHeight;
      syncScroll(before);
    } else if (left !== stretch) syncScroll(lastId);
  }, [state, anchor, found, listShown, last, old, stretch, me.id, syncScroll, covered, centre]);

  function onScroll() {
    if (covered) return;
    const el = scroller.current;
    if (!el) return;
    centredScrolled();
    // A resize (window, rotation) fires a scroll event that moved nothing, often before the list's
    // ResizeObserver: it must not unpin a reader at the bottom when the list got shorter.
    if (el.scrollTop === lastScrollTop.current) {
      if (nearBottom.current) pinToBottom();
      return;
    }
    lastScrollTop.current = el.scrollTop;
    syncScroll(last?.id ?? null);
    markSeen();
    pages.scrolled(el);
  }

  /** The reader does something else: a trip on its way is given up, and one that still waits for the room to catch up. */
  function forgetTrips() {
    releaseCentred();
    results.forget();
    pinned.forget();
    setAsked(null);
  }

  /**
   * The message just gone to is no longer kept in the middle. Without its marks, which go with the search, one taller
   * than the screen would be put there by its top, not by its word.
   */
  function letGo() {
    showing.current = null;
    releaseCentred();
  }

  /** A message is on its way: its place is the end of the room, and the search is over. */
  function sentOff() {
    target.clear();
    time.sent();
    search.close();
    backToLatest();
  }

  /**
   * "ส่งเลย" worked: the room is at its end, as after any send. The message can come a moment later, and what the
   * composer is in the middle of goes on.
   */
  function sentNow() {
    search.close();
    backToLatest();
    const el = scroller.current;
    if (paused.current) paused.current.toEnd = true;
    else if (el && !old) el.scrollTop = el.scrollHeight;
  }

  /** The latest messages, at their end, when an older stretch shows. */
  function backToLatest() {
    forgetTrips();
    if (!currentRoom(roomId)?.range) return;
    place.current = { at: 'end' };
    toLatest(roomId);
  }

  /**
   * A notification of this room was tapped while the room shows its search or an older stretch: the new message is
   * at the end of the latest ones. A reader of those is left where they are. One that leads to the waiting
   * messages asks for their list again.
   */
  function showLatest(to: Route) {
    if (to.name === 'room' && to.scheduled) askForList(to);
    if (!searching && !currentRoom(roomId)?.range) return;
    search.close();
    backToLatest();
    // From a result among the latest messages too, and from where the list of results lay over them.
    place.current = { at: 'end' };
  }
  const reopened = useRef(showLatest);
  useLayoutEffect(() => {
    reopened.current = showLatest;
  });
  const { onRoomReopened } = nav;
  useEffect(() => onRoomReopened?.((to) => reopened.current(to)), [onRoomReopened]);

  function scrollToEnd(event: MouseEvent<HTMLElement>) {
    const el = scroller.current;
    if (!el) return;
    if (old) backToLatest();
    else {
      forgetTrips();
      const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    }
    // The button goes away under a keyboard user's focus: hand it on to the composer (the next
    // thing to do at the latest message), or the list itself when the room is closed.
    if (event.currentTarget.matches(':focus-visible')) {
      const field = bottomBar.current?.querySelector<HTMLTextAreaElement>('textarea:not(:disabled)');
      (field ?? el).focus({ preventScroll: true });
    }
  }

  /** Goes to a message, loaded or not, in the middle of the list and ringed for a moment. */
  async function visit(id: string, timeoutMs?: number, viaKeyboard = false): Promise<Trip> {
    const from = document.activeElement;
    const trip = await travel(id, timeoutMs);
    if (trip !== 'found') return trip;
    await showMessage(id);
    // As a link does: Enter on the message then opens its menu. A finger's focus stays where it is, unless what
    // had it went with the rows it was in.
    const lost = from !== null && !from.isConnected && document.activeElement === document.body;
    if (viaKeyboard || lost) focusMessage(id);
    return trip;
  }

  /** Goes to a result of the search. Its list goes away in the same step as the message stands in the middle, its words marked. */
  async function visitResult(id: string, viaKeyboard: boolean): Promise<Trip> {
    const trip = await travel(id);
    if (trip !== 'found') return trip;
    // Not where the room stood under the list.
    place.current = { at: 'middle', id };
    search.arrived(id);
    // A key's focus goes on to the message. A finger's went with the row it was on, and no ring comes up for it.
    void showMessage(id).then(() => viaKeyboard && focusMessage(id));
    return trip;
  }

  const messageAt = (id: string | null) => `[data-msg-id="${CSS.escape(id ?? '')}"]`;
  function focusMessage(id: string) {
    document.querySelector<HTMLElement>(messageAt(id))?.focus({ preventScroll: true });
  }

  /** A message to go to from the activity list, or from a quote tapped while the room was still catching up. */
  const [asked, setAsked] = useState<string | null>(null);
  useEffect(() => {
    if (!messageId) return;
    search.close();
    setAsked(messageId);
  }, [messageId]);
  useEffect(() => {
    if (!placed || asked === null) return;
    setAsked(null);
    void jumpTo(asked);
  }, [placed, asked]);

  /** The waiting messages are to be shown, once their list is in: the activity row or its push led here (spec 6). */
  const [listDue, setListDue] = useState<'loading' | 'loaded' | null>(null);
  const listTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  function askForList(to: Route) {
    if (arrived.has(to)) return;
    arrived.add(to);
    search.close();
    setListDue('loading');
    clearTimeout(listTimer.current);
    listTimer.current = setTimeout(() => setListDue(null), LIST_WAIT_MS);
    void nextScheduled(roomId).then(() => setListDue((due) => due && 'loaded'));
    // A room that was on screen already has its list from before.
    void loadScheduled(roomId);
  }
  useEffect(() => {
    if (arrival) askForList(arrival);
  }, [arrival]);

  async function jumpTo(id: string) {
    // Not before the room's own first scroll, which would move the list away again.
    if (!placed) {
      setAsked(id);
      return;
    }
    const why = tripText(await visit(id));
    if (why !== null) toast(why);
  }

  function openSearch() {
    forgetTrips();
    // The field is there and has the focus before the tap is over: iOS brings the keyboard up for no other focus.
    flushSync(search.open);
    searchField.current?.focus({ preventScroll: true });
  }

  /** Scrolls to a message on the list and rings it for a moment; resolves once it is on screen. */
  function showMessage(id: string): Promise<void> {
    showing.current = id;
    return new Promise((done) =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          // Another message was gone to since: the list is that one's.
          if (showing.current !== id) return done();
          centre(id);
          setHighlight(id);
          // One timer: that of an earlier visit to the same message must not cut this one short.
          clearTimeout(ringTimer.current);
          ringTimer.current = setTimeout(() => {
            setHighlight(null);
            releaseCentred();
          }, 1500);
          done();
        }),
      ),
    );
  }

  // An edit or unsend that got a nack, or no ack in time.
  const failures = changeFailures[roomId] ?? 0;
  const seenFailures = useRef(failures);
  useEffect(() => {
    if (failures > seenFailures.current) toast('ทำไม่สำเร็จ ลองอีกครั้ง');
    seenFailures.current = failures;
  }, [failures]);

  /** What the reply shows of its message is kept first: the reply outlives the older stretch it was begun in. */
  function reply(id: string) {
    keepQuote(roomId, id);
    target.reply(id);
  }
  // Not while the room is loaded again: that drops the answers on their way, and what is missing is asked for after it.
  useQuotes({ roomId, state, shown: shown ?? null, replyId, online: connected && ready, holdPlace });
  // Files dropped on the room join the composer's tray (desktop spec 7.4), when the attach menu would work:
  // the composer is there and in view, its summary is known (`waiting`) and no message is being edited.
  const drop = useFileDrop(root, slot === 'composer' && summary !== undefined && editing === null && !listOpen, (files) => addFiles.current?.(files));
  const openForward = (id: string) => {
    const message = shownMessages.get(id);
    if (message) forward.open(message);
  };
  const pinActions = usePinActions({ roomId, state, meId: me.id, peerName });
  const menu = useMessageMenu({
    pins: state?.pins && roomOpen && status === 'open' ? { has: (id) => pinned.pins.some((p) => p.messageId === id), ...pinActions } : undefined,
    onForward: openForward,
    messages: shownMessages,
    meId: me.id,
    peerName,
    roomOpen,
    onReply: reply,
    onEdit: target.edit,
    unsend: (id) => unsend(roomId, id),
  });

  // The reader did something else on the way to a message: no sheet comes up over it, and the list stays put.
  const elsewhere = nav.route.name === 'viewer' || forward.active || menu.liftedId !== null;
  useEffect(() => {
    if (elsewhere) forgetTrips();
  }, [elsewhere]);

  // Password set from the banner (F12): the banner and its button go, so focus moves on (see focusAfterPasswordSet).
  const nudge = usePasswordNudge(!me.hasPassword && live.some((m) => m.senderId !== me.id), (viaKeyboard) =>
    focusAfterPasswordSet(viaKeyboard, { topBar: topBar.current, list: scroller.current, bottomBar: bottomBar.current }),
  );
  const [composerMenu, setComposerMenu] = useState(false);

  // Not over a picture, a menu or a sheet the reader has opened meanwhile: it comes once they are closed.
  const busy = !placed || (!scheduled.covering && (covered || elsewhere || nudge.covering || composerMenu));
  useEffect(() => {
    if (listDue !== 'loaded' || busy) return;
    setListDue(null);
    // Nothing is said when nothing waits: it was dealt with on another device.
    scheduled.openList();
  }, [listDue, busy]);

  const timeline = useMemo(() => buildTimeline(rows, { now: Date.now(), firstUnreadSeq: anchor ?? null }), [rows, anchor]);
  const cursors = state ? peerCursors(state.members, me.id) : { lastReadSeq: 0, lastDeliveredSeq: 0 };
  const unseen = unseenCount(live, sinceId, me.id);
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
  // The bar is there for as long as a reply is set: a message must never go out as a reply the reader can not see.
  const replyTarget = state && replyId ? findMessage(state, replyId) : undefined;
  const replyTo = replyId === null ? null : {
    id: replyId,
    name: replyTarget ? (replyTarget.senderId === me.id ? 'คุณ' : peerName) : '',
    text: replyTarget ? messageSnippet(replyTarget, 80) : 'ข้อความต้นทาง',
  };

  function closePanel(restoreFocus: boolean) {
    panel.close();
    if (!restoreFocus) return;
    const back = panelOpener.current?.isConnected ? panelOpener.current : panelButton.current;
    if (back) back.focus({ preventScroll: true });
    // While the room is searched the bar has neither. By touch not the field, which would bring the keyboard up.
    else if (finePointer()) results.focusField();
    else (document.querySelector<HTMLElement>(listOpen ? '[data-search-results]' : messageAt(search.at)) ?? scroller.current)?.focus({ preventScroll: true });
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

  /** A key gives the focus back to the button that opens the search, except from the composer, where the reader writes on. */
  function focusAfterSearch(viaKeyboard: boolean) {
    const at = document.activeElement;
    const button = viaKeyboard && !bottomBar.current?.contains(at) && topBar.current?.querySelector<HTMLElement>(`button[aria-label="${SEARCH_LABEL}"]`);
    if (button) button.focus({ preventScroll: true });
    else if (at === document.body) focusTitle();
  }

  // While the room is searched only the connection notice stays under the bar.
  const pinnedBar = !searching && pinned.bar;
  const hint = !searching && nudge.banner;
  const below =
    notice || hint || pinnedBar ? (
      <div className="flex flex-col gap-[8px]">
        {notice}
        {hint}
        {pinnedBar}
      </div>
    ) : null;
  // Not before the room stands still, nor while there is nothing in it.
  const canSearch = settled && live.length > 0;

  let body: ReactNode;
  if (loadFailed) {
    body = <RoomLoadError onRetry={() => openRoom(roomId)} />;
  } else if (!ready) {
    body = <RoomSkeleton />;
  } else if (!shown || rows.length === 0) {
    body = <p className="px-[16px] py-[48px] text-center text-secondary text-sub">ยังไม่มีข้อความ ทักทายกันได้เลย</p>;
  } else {
    body = (
      <div ref={content}>
        {shown.hasOlder && (
          <div className="flex justify-center pt-[8px]">
            <Button kind="ghost" size="sm" label="โหลดข้อความเก่า" onClick={pages.older} />
          </div>
        )}
        <BeforeChange shows={shows} run={holdPlace} hidden={listOpen}>
          <Timeline
            items={timeline}
            messages={shownMessages}
            original={(id) => findMessage(state, id)}
            keepThumbs={!old}
            meId={me.id}
            peerName={peerName}
            cursors={cursors}
            statusId={lastStatusId(live, me.id)}
            highlight={highlight}
            found={found}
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
            onReply={reply}
          />
        </BeforeChange>
      </div>
    );
  }

  const roomContent = (
    // overflow-clip, not hidden: a hidden-overflow box is still a scroll container that iOS can
    // scroll to show the focused composer, which would shift the whole room up.
    <div
      ref={root}
      data-scroll-top={atTop ? '' : undefined}
      // Who types has gone on to something else: the waiting list does not come up over it any more.
      onInputCapture={() => setListDue(null)}
      className={`relative h-full overflow-clip${desktop ? ' min-w-0 flex-1' : ''}`}
      // Desktop, 800–1279 px: a click on the room closes the floating panel (not the click that opened it).
      onClickCapture={desktop ? () => void (toggledNow.current = false) : undefined}
      onClick={desktop ? () => void (!toggledNow.current && panelOpen && layout === 'wide' && closePanel(false)) : undefined}
    >
      {pinned.news}

      <div ref={topBar} className={`absolute inset-x-0 ${listOpen ? 'z-20' : 'z-10'}`} style={{ top: 'var(--vv-top, 0px)' }}>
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
              <>
                {canSearch && (
                  <button type="button" aria-label={SEARCH_LABEL} onClick={openSearch} className={PANEL_BUTTON}>
                    <Search aria-hidden className="size-[20px]" />
                  </button>
                )}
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
              </>
            )
          }
          action={canSearch && <BarButton icon={Search} label={SEARCH_LABEL} onClick={openSearch} />}
          replace={
            searching && (
              <SearchBar
                search={search}
                field={searchField}
                count={resultPlace(search)}
                onOlder={results.older}
                onNewer={results.newer}
                canOlder={results.canOlder}
                canNewer={results.canNewer}
                busy={results.paging || going !== null}
              />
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
        inert={listOpen}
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
        inert={listOpen}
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
        <div className="relative flex flex-col gap-[8px]">
          {scheduled.bar}
          {slot === 'closed' && summary ? (
            <ClosedRoomBar peer={peer} peerName={peerName} blockedByMe={summary.blockedByMe} />
          ) : slot === 'roomsError' ? (
            <RoomInfoError onRetry={refreshRooms} />
          ) : (
            <Composer
              roomId={roomId}
              disabledReason={banner === 'offline' ? 'offline' : null}
              waiting={!summary}
              replyTo={replyTo}
              editing={editing}
              onSend={(text, opts) => {
                const ok = send(roomId, text, replyId ?? undefined, opts);
                if (ok) sentOff();
                return ok;
              }}
              onSendFiles={(files, text, opts) => {
                const res = sendFiles(roomId, files, text, replyId ?? undefined, opts);
                // The reply stays when nothing was sent (every file refused, no text).
                if (res.refused.length < files.length || text.trim() !== '') sentOff();
                return res;
              }}
              onSchedule={(text, clear) => {
                // Nothing that is still on its way may come over the sheet.
                forgetTrips();
                time.pick({
                  text,
                  choose: (at) => schedule(roomId, text, at, replyId ?? undefined),
                  done: () => {
                    clear();
                    target.clear();
                  },
                });
              }}
              onEmptied={() => dropHeldId(roomId)}
              settled={settledSchedule(roomId)}
              onSettled={(emptied) => {
                if (emptied && !editing) target.clear();
                ackSettledSchedule(roomId);
              }}
              onEdit={(id, text) => {
                if (scheduled.saveEdit(text)) return true;
                // Saved unchanged: nothing to send, and no "แก้ไขแล้ว" on a message that wasn't.
                const ok = text.trim() === editing?.text.trim() || edit(roomId, id, text);
                if (ok) target.clear();
                return ok;
              }}
              onCancel={target.clear}
              onTyping={() => typing(roomId)}
              onMenu={setComposerMenu}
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
        The search's results lie over 1 to 3; only the header comes over them then.
      */}
      {listOpen && <SearchResults search={search} field={searchField} meId={me.id} peerName={peerName} going={going} onGo={results.go} onTop={setAtTop} />}
      {(old || showDown) && !listOpen && (
        <div ref={downButton} className="absolute left-1/2 -translate-x-1/2 z-10" style={{ bottom: 'calc(var(--bar-bottom, 0px) + var(--kb, 0px) + 8px)' }}>
          <ScrollDownButton count={unseen} old={old} onClick={scrollToEnd} />
        </div>
      )}

      {menu.overlay}
      {pinned.sheet}
      {scheduled.sheet}
      {time.sheet}
      {forward.dialog}
      {drop.over && <DropOverlay name={peerName} />}
      {nudge.sheet}
    </div>
  );

  const view = (
    <ReactionProvider me={me.id} peer={peerName} avatarId={peer?.avatarId} messages={shownMessages}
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
