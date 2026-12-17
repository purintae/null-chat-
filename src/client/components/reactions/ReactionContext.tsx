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
  writable: boolean;
  toggle(message: LocalMessage, emoji: string): void;
  open(panel: Panel): void;
  panel: Panel | null;
}

const Context = createContext<Controls | null>(null);
export const useReactions = () => useContext(Context);
export function canReact(c: Controls | null, m: LocalMessage) {
  return !!c?.writable && m.status === 'sent' && m.deletedAt === null && m.type !== 'system';
}

export function ReactionProvider({ messages, me, peer, write, children }: {
  messages: ReadonlyMap<string, LocalMessage>;
  me: string;
  peer: string;
  write?: (id: string, emoji: string, active: boolean) => void;
  children: ReactNode;
}) {
  const [panel, open] = useState<Panel | null>(null);
  const message = panel && messages.get(panel.id);
  const gone = !message || message.deletedAt !== null || (panel?.picker && !write);
  useEffect(() => {
    if (gone && panel) open(null);
  }, [panel, gone]);
  function toggle(m: LocalMessage, emoji: string) {
    if (!write || m.deletedAt !== null || m.status !== 'sent') return;
    const items = messages.get(m.id)?.reactions?.items ?? EMPTY;
    write(m.id, emoji, !items.some(r => r.emoji === emoji && r.userId === me));
  }
  return (
    <Context.Provider value={{ me, peer, writable: !!write, toggle, open, panel }}>
      {children}
      {panel && message && !gone && (
        <Suspense fallback={null}>
          <ReactionPanel key={panel.id} panel={panel} message={message} onClose={() => open(null)} />
        </Suspense>
      )}
    </Context.Provider>
  );
}
