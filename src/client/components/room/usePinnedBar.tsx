import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { PinRef } from '@/shared/protocol';
import { cycleNext, cycleOn, PIN_JUMP_MS, pinChangeText, pinnedByText, pinText, type Cycle, type Miss } from '../../lib/pins';
import { useRoomActions } from '../../rooms';
import { isUnsent, pinnedMessage, type RoomState } from '../../store';
import { toast } from '../../ui/toast';
import { PinnedBar } from './PinnedBar';
import { tripText, type Trip } from './useJump';

const PinnedSheet = lazy(() => import('./PinnedSheet'));

const NO_PINS: readonly PinRef[] = [];

/**
 * The room's pins (pinned messages spec): the bar that goes round them, newest first (lib/pins), the sheet
 * that shows a message the list could not be scrolled to, and what a screen reader is told when the friend
 * changes them. Where the bar is belongs to this visit.
 */
export function usePinnedBar(o: {
  roomId: string;
  state: RoomState | undefined;
  meId: string;
  peerName: string;
  peerDeleted: boolean;
  /** The room has loaded. */
  ready: boolean;
  /** ... and has made its own first scroll, which would move the list away again. */
  placed: boolean;
  /** The room takes changes. */
  roomOpen: boolean;
  /** The socket is open. */
  connected: boolean;
  /** The message is on this device, in one of the room's lists. */
  loaded(id: string): boolean;
  /** The message that is being loaded to go to. */
  going: string | null;
  visit(id: string, timeoutMs: number, viaKeyboard: boolean): Promise<Trip>;
  /** The bar went away with the focus on it. */
  focusTitle(): void;
  /** The bar's menu came up: nothing that is still on its way may come over it. */
  onMenu(): void;
}): {
  pins: readonly PinRef[];
  bar: ReactNode;
  sheet: ReactNode;
  news: ReactNode;
  /** The sheet is over the room. */
  covering: boolean;
  /** Forgets a press that still waits for the room to catch up. */
  forget(): void;
} {
  const { roomId, state, meId, peerName, ready, placed, connected, going } = o;
  const { currentRoom, unpin } = useRoomActions();
  /** A pinned message shown in a sheet, as the list can not be scrolled to it. `closing`: on its way out. */
  const [sheet, setSheet] = useState<{ id: string; miss: Miss; closing?: true } | null>(null);

  const pins = state?.pins?.items ?? NO_PINS;
  const [storedCycle, setCycle] = useState<Cycle | null>(null);
  const cycle = cycleOn(storedCycle, pins);
  if (cycle !== storedCycle) setCycle(cycle);
  const pinsNow = useRef(pins);
  useLayoutEffect(() => {
    pinsNow.current = pins;
  });
  /** A press on the bar while the room was still catching up: it counts once it has. */
  const [tapped, setTapped] = useState<{ viaKeyboard: boolean } | null>(null);
  useEffect(() => {
    if (!placed || !tapped) return;
    setTapped(null);
    void go(tapped.viaKeyboard);
  }, [placed, tapped]);

  async function go(viaKeyboard: boolean) {
    // One trip at a time, whoever began it.
    if (!cycle || going !== null) return;
    if (!placed) {
      setTapped({ viaKeyboard });
      return;
    }
    const id = cycle.shown;
    // While the socket is down the words that are here already are the quicker way: nothing is waited for.
    const trip = connected || o.loaded(id) ? await o.visit(id, PIN_JUMP_MS, viaKeyboard) : 'offline';
    if (trip === 'found') {
      nextPin(id);
      return;
    }
    const why = tripText(trip);
    if (why === null) return;
    const now = currentRoom(roomId);
    // The sheet needs the words, and they can be missing too: the friend pinned something far back and the pins did not load.
    if (trip !== 'missing' && now && pinnedMessage(now, id)) setSheet({ id, miss: trip === 'offline' ? 'offline' : 'slow' });
    else toast(why);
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
  const told = change && change.cursor !== oldChange && change.actor !== meId ? pinChangeText(change, peerName) : '';

  const shown = cycle ? pins.findIndex((p) => p.messageId === cycle.shown) : -1;
  return {
    pins,
    covering: sheet !== null && !sheet.closing,
    forget: () => setTapped(null),
    news: (
      <p role="status" data-pin-news className="sr-only">
        {/* A new node each time, so the same words twice in a row are read out twice. */}
        {told && <span key={change?.cursor}>{told}</span>}
      </p>
    ),
    bar: ready && state && shown >= 0 && (
      <PinnedBar
        index={shown}
        count={pins.length}
        text={pinText(pinnedMessage(state, pins[shown]!.messageId))}
        by={pinnedByText(pins[shown]!.by, meId, peerName, o.peerDeleted)}
        busy={tapped !== null || going === cycle!.shown}
        id={cycle!.shown}
        onGo={(viaKeyboard) => void go(viaKeyboard)}
        onMenu={o.onMenu}
        onUnpin={o.roomOpen && connected ? (id) => void unpin(roomId, id) : undefined}
        onGoneFocused={o.focusTitle}
      />
    ),
    sheet: sheet && state && (
      <Suspense fallback={null}>
        <PinnedSheet
          key={sheet.id}
          roomId={roomId}
          message={sheetMessage}
          unsent={isUnsent(state, sheet.id)}
          meId={meId}
          peerName={peerName}
          miss={sheet.miss}
          canUnpin={o.roomOpen && connected}
          onUnpin={() => void unpin(roomId, sheet.id)}
          onClose={() => {
            setSheet({ ...sheet, closing: true });
            nextPin(sheet.id);
          }}
          onClosed={() => {
            setSheet(null);
            // The bar it came from may be gone with the last pin.
            if (document.activeElement === document.body) o.focusTitle();
          }}
        />
      </Suspense>
    ),
  };
}
