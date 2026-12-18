import { createContext, lazy, Suspense, useContext, useEffect, useState, type ReactNode } from 'react';
import type { LocalMessage } from '../../store';
import { EMPTY } from '../../lib/reactions';

const ReactionPanel = lazy(() => import('./ReactionPanel'));

export interface Panel {
  id: string;
  anchor: HTMLElement;
  filter: string | null;
  picker: boolean;
  hover: boolean;
}

interface Controls {
  me: string;
  peer: string;
  avatarId?: string | null;
  writable: boolean;
  select(message: LocalMessage, emoji: string): void;
  remove(message: LocalMessage, emoji: string): void;
  open(panel: Panel): void;
  panel: Panel | null;
}

const Context = createContext<Controls | null>(null);
export const useReactions = () => useContext(Context);
export function canReact(c: Controls | null, m: LocalMessage) {
  return !!c?.writable && m.status === 'sent' && m.deletedAt === null && m.type !== 'system';
}

export function ReactionProvider({ messages, me, peer, avatarId, write, children }: {
  messages: ReadonlyMap<string, LocalMessage>;
  me: string;
  peer: string;
  avatarId?: string | null;
  write?: (id: string, emoji: string, active: boolean) => void;
  children: ReactNode;
}) {
  const [panel, open] = useState<Panel | null>(null);
  const message = panel && messages.get(panel.id);
  const gone = !message || message.deletedAt !== null || (panel?.picker && !write);
  useEffect(() => {
    if (gone && panel) open(null);
  }, [panel, gone]);
  function change(m: LocalMessage, emoji: string, active: boolean) {
    if (!write || m.deletedAt !== null || m.status !== 'sent') return;
    const items = messages.get(m.id)?.reactions?.items ?? EMPTY;
    if (items.some(r => r.emoji === emoji && r.userId === me) !== active) write(m.id, emoji, active);
  }
  return (
    <Context.Provider value={{ me, peer, avatarId, writable: !!write, open, panel,
      select: (m, emoji) => change(m, emoji, true), remove: (m, emoji) => change(m, emoji, false) }}>
      {children}
      {panel && message && !gone && (
        <Suspense fallback={null}>
          <ReactionPanel key={panel.id + ':' + panel.hover} panel={panel} message={message} onClose={() => open(null)} />
        </Suspense>
      )}
    </Context.Provider>
  );
}
