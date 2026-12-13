import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type FriendLists } from './api';
import { useFriendsVersion } from './rooms';

/**
 * My friend lists (`GET /friends`), loaded on mount and again on every `friends.changed` frame and
 * reconnect (`friendsVersion`). `lists` keeps the last good answer when a reload fails; `failed`
 * says the last load failed (screens show it only while `lists` is still null). `reload` resolves
 * once the new lists are in.
 */
export function useFriendLists(): { lists: FriendLists | null; failed: boolean; reload(): Promise<void> } {
  const friendsVersion = useFriendsVersion();
  const [lists, setLists] = useState<FriendLists | null>(null);
  const [failed, setFailed] = useState(false);
  // Only the newest load may land: an older one that answers late would put back old lists.
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const call = ++latest.current;
    try {
      const next = await api.friends();
      if (call !== latest.current) return;
      setLists(next);
      setFailed(false);
    } catch {
      if (call === latest.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload, friendsVersion]);

  return { lists, failed, reload };
}
