import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CLOSE_SESSION_REVOKED, type ServerMsg } from '@/shared/protocol';
import type { Me } from '@/shared/types';
import { api } from './api';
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
  /** Username from a directly opened `/add/:username` path, until it is sent. */
  pendingAdd: string | null;
  clearPendingAdd(): void;
  /** Re-read `/api/me` (after a profile or password change). */
  refreshMe(): Promise<void>;
  logout(): Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession must be used inside <SessionProvider>');
  return s;
}

interface Props {
  me: Me;
  pendingAdd: string | null;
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

  const [socket] = useState(
    () =>
      new ChatSocket(
        socketUrl(),
        {
          onMessage: (m) => listeners.current.forEach((fn) => fn(m)),
          onSendFailed: (id) => failListeners.current.forEach((fn) => fn(id)),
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

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      /* the cookie may already be gone; leave anyway */
    }
    socket.close();
    clearPendingAddRef.current();
    signedOutRef.current();
  }, [socket]);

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
    }),
    [me, socket, status, subscribe, subscribeSendFailed, setCursorSource, connectionFailed, reconnect, pendingAdd, clearPendingAdd, refreshMe, logout],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
