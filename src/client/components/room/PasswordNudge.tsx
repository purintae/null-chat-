import { X } from 'lucide-react';
import { useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { NUDGE_SHORT, NUDGE_TEXT } from '../../copy';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { Phrases } from '../../ui/Phrases';
import { toast } from '../../ui/toast';
import { useShortScreen } from '../../ui/useShortScreen';
import { SetPasswordSheet } from '../SetPasswordSheet';

const NUDGE_KEY = 'nc.passwordNudgeDismissed';

/**
 * Where focus goes once a password is set from the room's banner (its button is gone with it). A
 * keyboard press: the composer, the next thing to do (as the room's scroll-to-latest button does).
 * Otherwise, or with no composer (a closed room): the room's title, the app's ring-less landing spot
 * (h1[tabindex="-1"] in styles.css). Not the list: focus moved by script from the password field
 * would show its 2 px ring on iPhone, and not the composer, which would raise the keyboard.
 */
export function focusAfterPasswordSet(
  viaKeyboard: boolean,
  room: { topBar: HTMLElement | null; list: HTMLElement | null; bottomBar: HTMLElement | null },
): HTMLElement | null {
  const field = viaKeyboard ? room.bottomBar?.querySelector<HTMLTextAreaElement>('textarea:not(:disabled)') : null;
  if (field) return field;
  const title = room.topBar?.querySelector<HTMLElement>('h1');
  if (title && !title.hasAttribute('tabindex')) title.tabIndex = -1;
  return title ?? room.list;
}

function dismissed(): boolean {
  try {
    return localStorage.getItem(NUDGE_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * The set-a-password nudge at the top of a room (spec 7.2, kept from spec v1 7.1): once something
 * has been received and there is no password yet, an `attention` strip. "ตั้งเลย" opens the
 * set-a-password sheet over the room (F12), so the room, its scroll and the draft stay as they were;
 * ✕ hides the strip for good. On a short screen or at a large text size (F16, `useShortScreen`) it is
 * one line: the short words, cut with … if need be, so the room keeps room for its messages.
 *
 * Two parts: `banner` (null while it should not show) and `sheet` (null until first opened). The sheet
 * lives apart from the banner because a save removes the banner at once (Me now has a password) while
 * the sheet still closes and hands focus on. Saved: a toast says so and focus goes to
 * `focusAfterSet(viaKeyboard)`, the button that opened it being gone; closed unsaved, focus goes back
 * to "ตั้งเลย".
 */
export function usePasswordNudge(
  wanted: boolean,
  focusAfterSet: (viaKeyboard: boolean) => HTMLElement | null | undefined,
): {
  banner: ReactNode;
  sheet: ReactNode;
  /** The sheet is over the room. */
  covering: boolean;
} {
  const [hidden, setHidden] = useState(dismissed);
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false);
  const viaKeyboard = useRef(false);
  const saved = useRef(false);
  const short = useShortScreen();

  function dismiss() {
    try {
      localStorage.setItem(NUDGE_KEY, '1');
    } catch {
      /* private mode: dismiss for this visit only */
    }
    setHidden(true);
  }

  function start(event: MouseEvent<HTMLElement>) {
    // Same rule as the room's scroll-to-latest button: only a keyboard press moves focus into the composer.
    viaKeyboard.current = event.currentTarget.matches(':focus-visible');
    saved.current = false;
    setUsed(true);
    setOpen(true);
  }

  const banner =
    wanted && !hidden ? (
      <Banner
        compact={short}
        action={
          // Tighter than Banner's 8 px, and ✕'s 32 px target reaches into the strip's padding (its glyph
          // keeps ~16 px from the edge): the words keep two lines at 375 px, as tall as before "ตั้งเลย".
          <div className="flex items-center gap-[4px]">
            {/* Grow with the text size up to 40 px (F16). */}
            <Button size="sm" label="ตั้งเลย" onClick={start} capped />
            <Button kind="ghost" size="sm" iconOnly icon={X} label="ปิดคำแนะนำ" onClick={dismiss} className="-mr-[8px]" capped />
          </div>
        }
      >
        {/* A status region: what it says stays one node with one sentence, so the strip turning short
            and back (the keyboard opening and closing) is not read out again. */}
        <span className="sr-only">{NUDGE_TEXT}</span>
        <span aria-hidden="true" className={short ? 'block truncate' : 'block'}>
          {short ? NUDGE_SHORT : <Phrases text={NUDGE_TEXT} />}
        </span>
      </Banner>
    ) : null;

  const sheet = used ? (
    <SetPasswordSheet
      open={open}
      onClose={() => setOpen(false)}
      onDone={() => {
        saved.current = true;
        toast('ตั้งรหัสผ่านแล้ว');
        setOpen(false);
      }}
      finalFocus={() => (saved.current ? focusAfterSet(viaKeyboard.current) : undefined)}
    />
  ) : null;

  return { banner, sheet, covering: open };
}
