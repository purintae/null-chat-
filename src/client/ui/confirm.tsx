import { GlassScope } from './GlassScope';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { GlassDialog, GlassDialogClose, GlassDialogContent, GlassDialogDescription, GlassDialogFooter, GlassDialogTitle } from '@/components/liquid-glass/glass-dialog';
import { answerOf, createConfirmQueue, type ConfirmAnswer } from './confirmQueue';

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
  /**
   * Presses on the confirm button are ignored this long (ms) after the question comes on screen, so
   * a tap meant for what was under it, or a double tap's second, cannot confirm it (the login approval).
   */
  confirmDelay?: number;
}

export type { ConfirmAnswer } from './confirmQueue';

/** A question on screen: its options and where focus goes back to. */
type Ask = ConfirmOptions & { opener: HTMLElement | null };

const ConfirmContext = createContext<((options: ConfirmOptions) => Promise<ConfirmAnswer>) | null>(null);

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
  const [ask, setAsk] = useState<Ask | null>(null);
  const [open, setOpen] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  // The rules (one at a time, abort, answers) live in confirmQueue.ts; this only shows them.
  const [queue] = useState(() =>
    createConfirmQueue<Ask>({
      show(question) {
        setAsk(question);
        setOpen(question !== null);
      },
      close() {
        setOpen(false);
      },
      confirmDelay: (question) => question.confirmDelay ?? 0,
    }),
  );

  const confirm = useCallback(
    (options: ConfirmOptions) => {
      const active = document.activeElement;
      const insideDialog = active instanceof Element && active.closest('[data-slot="alert-dialog-content"]') !== null;
      // Asked from inside the open question: focus goes back where that one's goes.
      const opener = insideDialog ? (queue.current()?.opener ?? null) : active instanceof HTMLElement && active !== document.body ? active : null;
      return queue.ask({ ...options, opener }, options.signal);
    },
    [queue],
  );

  // Leaving the page answers whatever is still waiting. Checked a microtask later: StrictMode runs
  // this cleanup and then the effect again at once, and a question asked as the provider mounts
  // (the /add/ prompt) must survive that.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (!mounted.current) queue.dispose();
      });
    };
  }, [queue]);

  const destructive = ask?.destructive;
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <GlassDialog
        alert
        open={open}
        onOpenChange={(next, details) => {
          // A confirm within its `confirmDelay` is refused: the dialog stays open.
          if (!next && !queue.answer(answerOf(details.returnValue))) details.cancel();
        }}
        // The next question opens once this one has finished closing.
        onOpenChangeComplete={(isOpen) => {
          if (!isOpen) queue.closed();
        }}
      >
        {ask && (
          <GlassDialogContent
            initialFocus={() => (queue.current()?.focus === 'confirm' ? confirmRef.current : cancelRef.current)}
            finalFocus={() => {
              const opener = queue.current()?.opener;
              return opener?.isConnected ? opener : undefined;
            }}
          >
            <GlassScope />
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

/**
 * Resolves once no alert dialog is on the page (a closing one included) and the dialog has handed
 * focus back, so focus can then be moved: while the dialog is open the page behind it is inert and
 * can't take focus, and a dialog whose opener is gone drops focus to the page as it goes.
 * Gives up waiting after `timeout` ms.
 */
export function whenDialogGone(timeout = 1500): Promise<void> {
  return new Promise((resolve) => {
    const until = performance.now() + timeout;
    const check = () => {
      if (document.querySelector('[role="alertdialog"]') && performance.now() < until) requestAnimationFrame(check);
      else requestAnimationFrame(() => resolve());
    };
    check();
  });
}
