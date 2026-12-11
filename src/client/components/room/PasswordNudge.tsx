import { X } from 'lucide-react';
import { useState } from 'react';
import { NUDGE_TEXT } from '../../copy';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { Phrases } from '../../ui/Phrases';

const NUDGE_KEY = 'nc.passwordNudgeDismissed';

function dismissed(): boolean {
  try {
    return localStorage.getItem(NUDGE_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * The set-a-password nudge at the top of a room (spec 7.2, kept from spec v1 7.1): once something
 * has been received and there is no password yet, an `attention` strip that ✕ hides for good.
 * Null while it should not show.
 */
export function usePasswordNudge(wanted: boolean) {
  const [hidden, setHidden] = useState(dismissed);
  if (!wanted || hidden) return null;

  function dismiss() {
    try {
      localStorage.setItem(NUDGE_KEY, '1');
    } catch {
      /* private mode: dismiss for this visit only */
    }
    setHidden(true);
  }

  return (
    <Banner action={<Button kind="ghost" size="sm" iconOnly icon={X} label="ปิดคำแนะนำ" onClick={dismiss} />}>
      <Phrases text={NUDGE_TEXT} />
    </Banner>
  );
}
