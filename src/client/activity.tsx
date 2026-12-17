import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ActivityItem, ActivityResolution } from '@/shared/activity';
import { api, ApiError } from './api';
import { appendOlder, applySeen, cursorOf, mergeFirstPage, outcomeKey, seenMark, settledOutcomes, withOutcomes, type Feed } from './lib/activity';
import { useSession } from './session';
import { ACK_TIMEOUT_MS } from './socket';
import { toast } from './ui/toast';
import { serverNow } from './clock';

export interface Activity {
  /** Newest first, with the outcomes this device already knows; null until the first load. */
  items: ActivityItem[] | null;
  /** The activity tab's count (spec 9.3). */
  unseen: number;
  /** Seen up to here (server time). */
  seenAt: number;
  hasMore: boolean;
  /** The last first-page load failed (screens show it only while `items` is null). */
  failed: boolean;
  /** The older page being loaded, or the last one that failed. */
  more: 'idle' | 'loading' | 'failed';
  loadMore(): Promise<void>;
  /** Seen up to the newest loaded item, on every device (the count goes at once here). */
  markSeen(): void;
  reportView?(visible: boolean): void;
  refresh(): Promise<void>;
  /** Shows an open item as answered at once; the server's row catches up with `activity.changed`. */
  settle(item: Pick<ActivityItem, 'kind' | 'refId'>, resolution: ActivityResolution): void;
  /**
   * Approves or denies a login request over the socket (the only way the server takes it).
   * False when the socket is not open, so nothing was sent. If the server's row has not changed
   * a while later, the answer is taken back with a toast.
   */
  decideLogin(requestId: string, approve: boolean): boolean;
}

const ActivityContext = createContext<Activity | null>(null);

/** Waits before sending "seen" again after a failure: longer each time, from the last value on. */
const SEEN_RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000];

export function useActivity(): Activity {
  const a = useContext(ActivityContext);
  if (!a) throw new Error('useActivity must be used inside <ActivityProvider>');
  return a;
}

/**
 * The signed-in user's activity list (spec 9): loaded on mount, on `activity.changed` and after a
 * reconnect; `activity.seen` (from any of my devices) moves the seen marker. One holder for the
 * tab, its count on the tab bar and the login-approval dialog.
 */
export function ActivityProvider({ children }: { children: ReactNode }) {
  const { socket, status, subscribe } = useSession();
  const [feed, setFeedState] = useState<Feed | null>(null);
  const [failed, setFailed] = useState(false);
  const [more, setMore] = useState<Activity['more']>('idle');
  const [outcomes, setOutcomes] = useState<Record<string, ActivityResolution>>({});
  const feedRef = useRef<Feed | null>(null);
  const statusRef = useRef(status);
  statusRef.current = status;
  // One first-page load at a time; asked again meanwhile, it loads once more when it is done, so
  // what it resolves with is never older than the ask (and an old answer never lands last).
  const loading = useRef<Promise<boolean> | null>(null);
  const loadAgain = useRef(false);
  const moreBusy = useRef(false);
  /** "Seen up to" the server has not taken yet (0: none). It only grows, as the server's marker does. */
  const seenOwed = useRef(0);
  const seenTries = useRef(0);
  const seenTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const loginChecks = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  // The ref is the source of truth (computed here, not in a state updater), so code that awaits a
  // load reads the list it brought at once.
  const setFeed = useCallback((fn: (f: Feed | null) => Feed | null) => {
    const next = fn(feedRef.current);
    feedRef.current = next;
    setFeedState(next);
  }, []);

  /** Resolves true once the newest first page is in, false if loading it failed. */
  const load = useCallback((): Promise<boolean> => {
    if (loading.current) {
      loadAgain.current = true;
      return loading.current;
    }
    const run = (async () => {
      let ok = true;
      do {
        loadAgain.current = false;
        try {
          let page = await api.activity();
          // Unsend and withdrawals can change a previously seen group far below page one.
          // Refresh only as far as the oldest reaction already loaded by scrolling.
          const oldest = feedRef.current?.items.slice().reverse().find(i => i.kind === 'message.reaction');
          while (page.hasMore && oldest) {
            const edge = cursorOf(page.items);
            if (!edge || edge.before < oldest.createdAt ||
                (edge.before === oldest.createdAt && edge.beforeId <= oldest.id)) break;
            const older = await api.activity(edge.before, edge.beforeId);
            if (!older.items.length) {
              page.hasMore = false;
              break;
            }
            page = { ...page, items: [...page.items, ...older.items], hasMore: older.hasMore };
          }
          setFeed((f) => mergeFirstPage(f, page));
          setFailed(false);
          ok = true;
        } catch {
          setFailed(true);
          ok = false;
        }
      } while (loadAgain.current);
      return ok;
    })().finally(() => {
      loading.current = null;
    });
    loading.current = run;
    return run;
  }, [setFeed]);

  const refresh = useCallback(async () => {
    await load();
  }, [load]);

  const loadMore = useCallback(async () => {
    const cur = feedRef.current;
    const cursor = cur && cur.hasMore ? cursorOf(cur.items) : null;
    if (!cursor || moreBusy.current) return;
    moreBusy.current = true;
    setMore('loading');
    try {
      const page = await api.activity(cursor.before, cursor.beforeId);
      setFeed((f) => (f ? appendOlder(f, page, cursor) : f));
      setMore('idle');
    } catch {
      setMore('failed');
    } finally {
      moreBusy.current = false;
    }
  }, [setFeed]);

  /**
   * Sends what is owed. A failure that may pass (offline, busy, a server error) is sent again later,
   * and at once after a reconnect, until the server takes it; then every device's count agrees.
   */
  const sendSeen = useCallback(function send() {
    const at = seenOwed.current;
    clearTimeout(seenTimer.current);
    if (!at) return;
    api.activitySeen(at).then(
      () => {
        seenTries.current = 0;
        if (seenOwed.current === at) seenOwed.current = 0;
      },
      (err: unknown) => {
        const passing = !(err instanceof ApiError) || err.status === 429 || err.status >= 500;
        if (!passing) {
          // Refused for good (the session is gone, or the value): nothing left to send.
          if (seenOwed.current === at) seenOwed.current = 0;
          return;
        }
        const wait = SEEN_RETRY_MS[Math.min(seenTries.current++, SEEN_RETRY_MS.length - 1)];
        seenTimer.current = setTimeout(send, wait);
      },
    );
  }, []);

  // The count goes here at once; the server's marker follows (sendSeen), and until it has, a load
  // keeps this device's later marker (mergeFirstPage), so the count does not come back here.
  const markSeen = useCallback(() => {
    const at = seenMark(feedRef.current);
    if (at === null) return;
    setFeed((f) => (f ? applySeen(f, at) : f));
    seenOwed.current = Math.max(seenOwed.current, at);
    seenTries.current = 0;
    sendSeen();
  }, [setFeed, sendSeen]);

  const settle = useCallback((item: Pick<ActivityItem, 'kind' | 'refId'>, resolution: ActivityResolution) => {
    setOutcomes((o) => ({ ...o, [outcomeKey(item.kind, item.refId)]: resolution }));
  }, []);

  const decideLogin = useCallback(
    (requestId: string, approve: boolean) => {
      if (statusRef.current !== 'open') return false;
      socket.send({ t: 'login.decide', requestId, approve });
      const key = outcomeKey('login.request', requestId);
      setOutcomes((o) => ({ ...o, [key]: approve ? 'approved' : 'denied' }));
      // The socket has no answer for this frame: check the server's row a little later.
      clearTimeout(loginChecks.current.get(requestId));
      loginChecks.current.set(
        requestId,
        setTimeout(() => {
          loginChecks.current.delete(requestId);
          void load().then((ok) => {
            const row = feedRef.current?.items.find((i) => i.kind === 'login.request' && i.refId === requestId);
            if (!ok || !row || row.resolution !== null || (row.data.expiresAt ?? 0) <= serverNow()) return;
            setOutcomes((o) => {
              const { [key]: _gone, ...rest } = o;
              return rest;
            });
            toast('ทำไม่สำเร็จ ลองอีกครั้ง');
          });
        }, ACK_TIMEOUT_MS),
      );
      return true;
    },
    [socket, load],
  );

  // Outcomes the server has caught up with are no longer needed (a new request from the same
  // person, later, must show its buttons again).
  useEffect(() => {
    if (!feed) return;
    const done = settledOutcomes(feed.items, outcomes);
    if (done.length === 0) return;
    setOutcomes((o) => {
      const next = { ...o };
      for (const k of done) delete next[k];
      return next;
    });
  }, [feed, outcomes]);

  useEffect(
    () =>
      subscribe((m) => {
        if (m.t === 'activity.changed') void refresh();
        else if (m.t === 'activity.seen') {
          setFeed((f) => (f ? applySeen(f, m.seenAt) : f));
          // The server holds this marker (or a later one) now: nothing owed up to it.
          if (seenOwed.current && m.seenAt >= seenOwed.current) {
            seenOwed.current = 0;
            clearTimeout(seenTimer.current);
          }
        }
      }),
    [subscribe, refresh, setFeed],
  );

  // First load.
  useEffect(() => {
    void refresh();
  }, [refresh]);

  // After a reconnect: whatever changed while the socket was down.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (status !== 'open') return;
    if (wasOpen.current) {
      void refresh();
      seenTries.current = 0;
      sendSeen();
    }
    wasOpen.current = true;
  }, [status, refresh, sendSeen]);

  useEffect(
    () => () => {
      for (const t of loginChecks.current.values()) clearTimeout(t);
      clearTimeout(seenTimer.current);
    },
    [],
  );

  const items = useMemo(() => (feed ? withOutcomes(feed.items, outcomes, serverNow()) : null), [feed, outcomes]);

  const reportView = useCallback((visible: boolean) => {
    if (status === 'open') socket.send({ t: 'activity.view', visible });
  }, [status, socket]);
  const value = useMemo<Activity>(
    () => ({
      items,
      unseen: feed?.unseen ?? 0,
      seenAt: feed?.seenAt ?? 0,
      hasMore: feed?.hasMore ?? false,
      failed,
      more,
      loadMore,
      markSeen,
      reportView,
      refresh,
      settle,
      decideLogin,
    }),
    [items, feed, failed, more, loadMore, markSeen, reportView, refresh, settle, decideLogin],
  );
  return <ActivityContext.Provider value={value}>{children}</ActivityContext.Provider>;
}

/**
 * serverNow(), again every `everyMs` while `on` (a countdown, relative times), and at once when the
 * page shows again (a background page's timers are slowed down).
 */
export function useNow(everyMs: number, on = true): number {
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    if (!on) return;
    const tick = () => setNow(serverNow());
    tick();
    const t = setInterval(tick, everyMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [everyMs, on]);
  return now;
}
