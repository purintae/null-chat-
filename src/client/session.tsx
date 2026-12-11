import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ServerMsg } from '@/shared/protocol';
import type { Me } from '@/shared/types';
import { api } from './api';
import { ChatSocket, socketUrl, type SocketStatus } from './socket';

export interface Session {
  me: Me;
  socket: ChatSocket;
  status: SocketStatus;
  /** Listen to every server message. Returns the unsubscribe function. */
  subscribe(fn: (m: ServerMsg) => void): () => void;
  /** Username from a directly opened `/add/:username` path, until Task 14 handles it. */
  pendingAdd: string | null;
  clearPendingAdd(): void;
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
export function SessionProvider({ me, pendingAdd, clearPendingAdd, onSignedOut, children }: Props) {
  const listeners = useRef(new Set<(m: ServerMsg) => void>());
  const signedOutRef = useRef(onSignedOut);
  signedOutRef.current = onSignedOut;
  const [status, setStatus] = useState<SocketStatus>('connecting');

  const [socket] = useState(
    () =>
      new ChatSocket(socketUrl(), {
        onMessage: (m) => listeners.current.forEach((fn) => fn(m)),
        onStatus: (s, info) => {
          setStatus(s);
          if (s === 'closed' && info?.permanent && info.code === 4001) signedOutRef.current();
        },
      }),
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

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      /* the cookie may already be gone; leave anyway */
    }
    socket.close();
    signedOutRef.current();
  }, [socket]);

  const value = useMemo<Session>(
    () => ({ me, socket, status, subscribe, pendingAdd, clearPendingAdd, logout }),
    [me, socket, status, subscribe, pendingAdd, clearPendingAdd, logout],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
