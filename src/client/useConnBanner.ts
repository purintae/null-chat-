import { useEffect, useState, useSyncExternalStore } from 'react';
import { connBanner, downSince, type ConnBanner } from './lib/connection';
import { useSession } from './session';

function subscribeOnline(onChange: () => void) {
  addEventListener('online', onChange);
  addEventListener('offline', onChange);
  return () => {
    removeEventListener('online', onChange);
    removeEventListener('offline', onChange);
  };
}

/** `navigator.onLine`, kept current by the online/offline events. */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}

/** How long "connecting" waits before it shows (spec 12: so a quick reconnect doesn't flash). */
const CONNECTING_DELAY_MS = 1000;

/**
 * Which connection notice to show now (spec 12): offline, failed or connecting, one at a time.
 * While the socket is down it re-renders once, when the connecting delay has passed; while it is
 * open it sets no timer at all.
 */
export function useConnBanner(): ConnBanner {
  const { status, connectionFailed } = useSession();
  const online = useOnline();
  const [since, setSince] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setSince((prev) => downSince(prev, status, Date.now()));
  }, [status]);

  useEffect(() => {
    if (since === null) return;
    const left = since + CONNECTING_DELAY_MS - Date.now();
    if (left <= 0) {
      setNow(Date.now());
      return;
    }
    const timer = setTimeout(() => setNow(Date.now()), left);
    return () => clearTimeout(timer);
  }, [since]);

  return connBanner({ online, status, failed: connectionFailed, notOpenForMs: since === null ? 0 : Math.max(0, now - since) });
}
