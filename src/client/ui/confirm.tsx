import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { GlassDialog, GlassDialogClose, GlassDialogContent, GlassDialogDescription, GlassDialogFooter, GlassDialogTitle } from '@/components/liquid-glass/glass-dialog';

export interface ConfirmOptions {
  /** Two lines at most (spec 11.1). */
  title: string;
  /** A node, so it can tick (the login request's countdown). It renders inside a `<p>`: phrasing content only. */
  body?: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  /** Which answer is the kit's destructive variant (red words on the soft button). */
  destructive?: 'confirm' | 'cancel';
  /** Where focus starts (default: cancel, the way out). */
  focus?: 'cancel' | 'confirm';
  /** Aborting closes the dialog (or drops the queued question) and answers `null`. */
  signal?: AbortSignal;
}

/** true = confirm pressed · false = cancel pressed · null = dismissed (Escape, ⌘., abort). */
export type ConfirmAnswer = boolean | null;

type Ask = ConfirmOptions & { opener: HTMLElement | null; settle(answer: ConfirmAnswer): void };

const ConfirmContext = createContext<((options: ConfirmOptions) => Promise<ConfirmAnswer>) | null>(null);

/** The Close part's `value` → the answer. Escape and other dismissals report none. */
const answerOf = (returnValue: unknown): ConfirmAnswer => (returnValue === 'confirm' ? true : returnValue === 'cancel' ? false : null);

// Our colours over the kit's alert (its own buttons are Apple's blue and red): the main answer in
// `primary`, a destructive one in `danger` words, and the token focus ring. (The kit's ring never
// shows: its `outline-none` sets the outline style to none under Tailwind v4, so it is put back.)
const CLOSE = 'focus-visible:outline-solid focus-visible:outline-ink!';
const LOOK = {
  quiet: CLOSE,
  solid: `bg-primary! text-on-primary! ${CLOSE}`,
  destructive: `text-danger! ${CLOSE}`,
};

/**
 * One alert dialog (GlassDialog alert) for the whole app; `useConfirm()` asks it from code.
 * One question at a time: questions asked while one is open wait their turn. When a question
 * closes, focus goes back to what had it when it was asked.
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const queue = useRef<Ask[]>([]);
  // The question on screen, also while it animates out; read by the callbacks below.
  const current = useRef<Ask | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [open, setOpen] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  const advance = useCallback(() => {
    const next = queue.current.shift() ?? null;
    current.current = next;
    setAsk(next);
    setOpen(next !== null);
  }, []);

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<ConfirmAnswer>((resolve) => {
        if (options.signal?.aborted) return resolve(null);
        const active = document.activeElement;
        const insideDialog = active instanceof Element && active.closest('[data-slot="alert-dialog-content"]') !== null;
        let settled = false;
        const item: Ask = {
          ...options,
          // Asked from inside the open question: focus goes back where that one's goes.
          opener: insideDialog ? (current.current?.opener ?? null) : active instanceof HTMLElement && active !== document.body ? active : null,
          settle(answer) {
            if (settled) return;
            settled = true;
            options.signal?.removeEventListener('abort', onAbort);
            resolve(answer);
          },
        };
        function onAbort() {
          item.settle(null);
          if (current.current === item) setOpen(false);
          else queue.current = queue.current.filter((q) => q !== item);
        }
        options.signal?.addEventListener('abort', onAbort, { once: true });
        queue.current.push(item);
        if (current.current === null) advance();
      }),
    [advance],
  );

  // Leaving the page answers whatever is still waiting.
  useEffect(
    () => () => {
      current.current?.settle(null);
      for (const q of queue.current) q.settle(null);
      queue.current = [];
    },
    [],
  );

  const destructive = ask?.destructive;
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <GlassDialog
        alert
        open={open}
        onOpenChange={(next, details) => {
          if (next) return;
          current.current?.settle(answerOf(details.returnValue));
          setOpen(false);
        }}
        // The next question opens once this one has finished closing.
        onOpenChangeComplete={(isOpen) => {
          if (!isOpen) advance();
        }}
      >
        {ask && (
          <GlassDialogContent
            initialFocus={() => (current.current?.focus === 'confirm' ? confirmRef.current : cancelRef.current)}
            finalFocus={() => {
              const opener = current.current?.opener;
              return opener?.isConnected ? opener : undefined;
            }}
          >
            <GlassDialogTitle className="text-(length:--text-title)! leading-(--text-title--line-height)! font-bold!">{ask.title}</GlassDialogTitle>
            {ask.body !== undefined && ask.body !== null && (
              <GlassDialogDescription className="text-(length:--text-secondary)! leading-(--text-secondary--line-height)! text-sub! opacity-100!">{ask.body}</GlassDialogDescription>
            )}
            {/* The kit's order: the way out first, the main answer last (trailing). Its two-up row
                assumes a 10 px gap (`basis-[calc(50%-5px)]`); our rem is 17 px, so `gap-2.5` is
                10.6 px and the pair would always wrap into a stack. */}
            <GlassDialogFooter className="gap-[10px]!">
              <GlassDialogClose ref={cancelRef} value="cancel" variant={destructive === 'cancel' ? 'destructive' : 'quiet'} className={destructive === 'cancel' ? LOOK.destructive : LOOK.quiet}>
                {ask.cancelLabel}
              </GlassDialogClose>
              <GlassDialogClose ref={confirmRef} value="confirm" variant={destructive === 'confirm' ? 'destructive' : 'solid'} className={destructive === 'confirm' ? LOOK.destructive : LOOK.solid}>
                {ask.confirmLabel}
              </GlassDialogClose>
            </GlassDialogFooter>
          </GlassDialogContent>
        )}
      </GlassDialog>
    </ConfirmContext.Provider>
  );
}

/** Ask a question: true (confirm), false (cancel) or null (dismissed). Needs `<ConfirmProvider>`. */
export function useConfirm(): (options: ConfirmOptions) => Promise<ConfirmAnswer> {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error('useConfirm needs <ConfirmProvider> above it.');
  return confirm;
}
