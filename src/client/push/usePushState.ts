import { useCallback, useEffect, useRef, useState } from 'react';
import { isPushOn, pushSupport, type PushSupport } from './push';

/** Shown when turning notifications on failed (the switch and the chat-tab strip say the same). */
export const ENABLE_FAILED = 'เปิดการแจ้งเตือนไม่สำเร็จ ลองอีกครั้ง';

/**
 * What this browser says about notifications, always read from it, never assumed: on mount, each time
 * `active` turns true (the screen comes back to the front), and when the page becomes visible again
 * (the person may have changed the device's setting). `refresh` reads again after a change; a read
 * that was overtaken by a newer one is dropped.
 */
export function usePushState(active = true): { support: PushSupport; on: boolean; refresh(): Promise<void> } {
  const [state, setState] = useState<{ support: PushSupport; on: boolean }>(() => ({ support: pushSupport(), on: false }));
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const call = ++latest.current;
    const support = pushSupport();
    const on = support === 'ok' ? await isPushOn() : false;
    if (call === latest.current) setState({ support, on });
  }, []);

  useEffect(() => {
    if (!active) return;
    void refresh();
    const again = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [active, refresh]);

  return { ...state, refresh };
}
