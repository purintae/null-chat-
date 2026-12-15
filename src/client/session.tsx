import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CLOSE_SESSION_REVOKED, type ServerMsg } from '@/shared/protocol';
import type { Me } from '@/shared/types';
import { api, ApiError } from './api';
import { signOutLocal } from './local/account';
import { useLocal } from './local/context';
import { networkBack } from './lib/networkEpoch';
import { saveMe } from './local/persist';
import { disablePush, resyncPush, setBadge } from './push/push';
import { ChatSocket, socketUrl, type SocketStatus } from './socket';

export interface Session {
  me: Me;
  socket: ChatSocket;
  status: SocketStatus;
  /** Listen to every server message. Returns the unsubscribe function. */
  subscribe(fn: (m: ServerMsg) => void): () => void;
  /** Listen for outbox messages that failed to send (nack or ack timeout). */
  subscribeSendFailed(fn: (id: string) => void): () => void;
  /** Where the socket reads the per-room cursors for `hello`; set by the room-state holder. */
  setCursorSource(fn: () => Record<string, number>): void;
  /** The server closed the socket for good with a policy error (1008); `reconnect()` tries again. */
  connectionFailed: boolean;
  reconnect(): void;
  /** A directly opened `/add/:username` link, until it is sent or cancelled. */
  pendingAdd: PendingAdd | null;
  clearPendingAdd(): void;
  /** Re-read `/api/me` (after a profile or password change); a 401 signs out here. */
  refreshMe(): Promise<void>;
  /**
   * The server took a password: `me.hasPassword` is true from now on, without waiting for `/api/me`
   * (a failed re-read must not bring the set-a-password nudge back).
   */
  passwordSet(): void;
  /** Signs out on success or 401; otherwise keeps the session, sets `logoutFailed` and resolves false. */
  logout(): Promise<boolean>;
  logoutFailed: boolean;
}

/**
 * `confirm` is true unless the user signed up right after opening the link
 * (spec 7.1: only then is the request sent without asking).
 */
export interface PendingAdd {
  username: string;
  confirm: boolean;
}

/** The longest sign-out waits for the push unsubscribe. */
const DISABLE_PUSH_WAIT_MS = 3000;

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession must be used inside <SessionProvider>');
  return s;
}

interface Props {
  me: Me;
  /** Started from the cached Me (the network was down): the first socket open asks `/api/me` again. */
  offline?: boolean;
  pendingAdd: PendingAdd | null;
  clearPendingAdd(): void;
  /**
   * Called after logout, when the server revokes this session (close 4001) or `/api/me` answers 401; the
   * account's data on this device is already being wiped (spec 7.1).
   */
  onSignedOut(): void;
  children: ReactNode;
}

/** Owns the one ChatSocket for the signed-in session. */
export function SessionProvider({ me: initialMe, offline = false, pendingAdd, clearPendingAdd, onSignedOut, children }: Props) {
  const [me, setMe] = useState(initialMe);
  const local = useLocal();
  const localRef = useRef(local);
  localRef.current = local;
  /** Booted from the cache: Me is asked again once the socket opens. */
  const askOnOpen = useRef(offline);
  const askMeRef = useRef<() => void>(() => {});
  /** Ends the session here; the socket (created once) reaches the current one through this ref. */
  const endSessionRef = useRef<() => void>(() => {});
  const listeners = useRef(new Set<(m: ServerMsg) => void>());
  const failListeners = useRef(new Set<(id: string) => void>());
  const cursorSource = useRef<() => Record<string, number>>(() => ({}));
  const [connectionFailed, setConnectionFailed] = useState(false);
  const signedOutRef = useRef(onSignedOut);
  signedOutRef.current = onSignedOut;
  const clearPendingAddRef = useRef(clearPendingAdd);
  clearPendingAddRef.current = clearPendingAdd;
  const [status, setStatus] = useState<SocketStatus>('connecting');
  const [logoutFailed, setLogoutFailed] = useState(false);
  const checkSessionRef = useRef<() => void>(() => {});

  const [socket] = useState(
    () =>
      new ChatSocket(
        socketUrl(),
        {
          onMessage: (m) => listeners.current.forEach((fn) => fn(m)),
          onSendFailed: (id) => failListeners.current.forEach((fn) => fn(id)),
          onOpenFailures: () => checkSessionRef.current(),
          onStatus: (s, info) => {
            setStatus(s);
            if (s === 'open') {
              setConnectionFailed(false);
              // The server is reachable: pictures that failed meanwhile try again.
              networkBack();
              if (askOnOpen.current) askMeRef.current();
            }
            if (s === 'closed' && info?.permanent) {
              if (info.code === CLOSE_SESSION_REVOKED) endSessionRef.current();
              else setConnectionFailed(true);
            }
          },
        },
        { getCursors: () => cursorSource.current() },
      ),
  );

  // Children's effects run first, so their subscriptions exist before connect().
  useEffect(() => {
    socket.connect();
    return () => socket.close();
  }, [socket]);

  // Signed in: bind this browser's existing push subscription to this session (fire and forget).
  useEffect(() => {
    void resyncPush();
  }, []);

  const subscribe = useCallback((fn: (m: ServerMsg) => void) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  const subscribeSendFailed = useCallback((fn: (id: string) => void) => {
    failListeners.current.add(fn);
    return () => {
      failListeners.current.delete(fn);
    };
  }, []);

  const setCursorSource = useCallback((fn: () => Record<string, number>) => {
    cursorSource.current = fn;
  }, []);

  const reconnect = useCallback(() => {
    setConnectionFailed(false);
    socket.connect();
  }, [socket]);

  /**
   * The one way a session ends here: logout, close 4001, a 401 from `/api/me`, or another account's Me.
   * Once (a late answer after that changes nothing): the socket closes, the account's data leaves the
   * device (the handle closes and pending writes stop first; the delete itself is not waited for), the
   * app icon's count goes, and then the signed-out screen.
   */
  const ended = useRef(false);
  const signOutHere = useCallback(() => {
    if (ended.current) return;
    ended.current = true;
    socket.close();
    const l = localRef.current;
    if (l) void signOutLocal(l);
    setBadge(0);
    clearPendingAddRef.current();
    signedOutRef.current();
  }, [socket]);
  endSessionRef.current = signOutHere;

  /** A fresh Me from `/api/me`. Another account's (signed in elsewhere on this device meanwhile) ends this one here. */
  const tookMe = useCallback(
    (user: Me) => {
      askOnOpen.current = false;
      if (user.id !== initialMe.id) {
        signOutHere();
        return;
      }
      setMe(user);
      const db = localRef.current?.db;
      if (db) void saveMe(db, user);
    },
    [initialMe.id, signOutHere],
  );

  const refreshMe = useCallback(async () => {
    let user: Me;
    try {
      ({ user } = await api.me());
    } catch (err) {
      // The session is gone: signed out here (no "could not reload" toast over the way in).
      if (err instanceof ApiError && err.status === 401) {
        signOutHere();
        return;
      }
      throw err;
    }
    tookMe(user);
  }, [signOutHere, tookMe]);

  const passwordSet = useCallback(() => {
    if (me.hasPassword) return;
    const next = { ...me, hasPassword: true };
    setMe(next);
    const db = localRef.current?.db;
    if (db) void saveMe(db, next);
  }, [me]);

  // The socket keeps failing before it opens: a revoked or disabled session is refused at upgrade, which
  // the browser only reports as 1006. Ask over HTTP; also on the first open after an offline start.
  const checking = useRef(false);
  askMeRef.current = () => {
    if (checking.current) return;
    checking.current = true;
    api
      .me()
      .then(({ user }) => tookMe(user))
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) signOutHere();
        // anything else (offline, server error): keep retrying the socket
      })
      .finally(() => {
        checking.current = false;
      });
  };
  checkSessionRef.current = () => askMeRef.current();

  const logout = useCallback(async (): Promise<boolean> => {
    setLogoutFailed(false);
    // Unsubscribe this browser first (the server drops a revoked session's subscription itself,
    // but the browser's own is only ours to end). Never blocks or fails the sign-out.
    await Promise.race([disablePush().catch(() => {}), new Promise<void>((r) => setTimeout(r, DISABLE_PUSH_WAIT_MS))]);
    try {
      await api.logout();
    } catch (err) {
      // 401: this session is already gone on the server, so leaving is right.
      if (!(err instanceof ApiError && err.status === 401)) {
        setLogoutFailed(true);
        return false;
      }
    }
    signOutHere();
    return true;
  }, [signOutHere]);

  const value = useMemo<Session>(
    () => ({
      me,
      socket,
      status,
      subscribe,
      subscribeSendFailed,
      setCursorSource,
      connectionFailed,
      reconnect,
      pendingAdd,
      clearPendingAdd,
      refreshMe,
      passwordSet,
      logout,
      logoutFailed,
    }),
    [me, socket, status, subscribe, subscribeSendFailed, setCursorSource, connectionFailed, reconnect, pendingAdd, clearPendingAdd, refreshMe, passwordSet, logout, logoutFailed],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
