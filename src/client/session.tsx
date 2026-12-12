import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CLOSE_SESSION_REVOKED, type ServerMsg } from '@/shared/protocol';
import type { Me } from '@/shared/types';
import { api, ApiError } from './api';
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
  /** Re-read `/api/me` (after a profile or password change). */
  refreshMe(): Promise<void>;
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
  pendingAdd: PendingAdd | null;
  clearPendingAdd(): void;
  /** Called after logout or when the server revokes this session (close 4001). */
  onSignedOut(): void;
  children: ReactNode;
}

/** Owns the one ChatSocket for the signed-in session. */
export function SessionProvider({ me: initialMe, pendingAdd, clearPendingAdd, onSignedOut, children }: Props) {
  const [me, setMe] = useState(initialMe);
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
            if (s === 'open') setConnectionFailed(false);
            if (s === 'closed' && info?.permanent) {
              if (info.code === CLOSE_SESSION_REVOKED) signedOutRef.current();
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

  const refreshMe = useCallback(async () => {
    const { user } = await api.me();
    setMe(user);
  }, []);

  const signOutHere = useCallback(() => {
    socket.close();
    clearPendingAddRef.current();
    signedOutRef.current();
  }, [socket]);

  // The socket keeps failing before it opens: a revoked or disabled session is
  // refused at upgrade, which the browser only reports as 1006. Ask over HTTP.
  const checking = useRef(false);
  checkSessionRef.current = () => {
    if (checking.current) return;
    checking.current = true;
    api
      .me()
      .then(({ user }) => setMe(user))
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) signOutHere();
        // anything else (offline, server error): keep retrying the socket
      })
      .finally(() => {
        checking.current = false;
      });
  };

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
    setBadge(0);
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
      logout,
      logoutFailed,
    }),
    [me, socket, status, subscribe, subscribeSendFailed, setCursorSource, connectionFailed, reconnect, pendingAdd, clearPendingAdd, refreshMe, logout, logoutFailed],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
