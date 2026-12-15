import { useEffect, useState } from 'react';

/**
 * What the kit's canvas controls (Switch, Checkbox in `@/components/liquid-glass/controls/`) need
 * from the app, which they cannot read themselves:
 * - `theme`: they follow `data-theme` or `class="dark"`, and the app follows `prefers-color-scheme`.
 * - `accent`: their "on" colour must be a colour value, not a CSS variable, so `primary` is read
 *   from the page for the current appearance.
 * Both change when the appearance does.
 */
export function useGlassControlLook(): { theme: 'light' | 'dark'; accent: string | undefined } {
  const [look, setLook] = useState(read);
  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setLook(read());
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return look;
}

function read(): { theme: 'light' | 'dark'; accent: string | undefined } {
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim();
  return { theme: dark ? 'dark' : 'light', accent: accent || undefined };
}

/**
 * Our type and colours on a kit control's own `<label>` (the controls take no `className`, so the
 * wrapper reaches in): the label in `body` / `ink`, its second line in `caption` / `sub`.
 * `muted` draws the label in `sub` (a disabled control).
 */
export function controlLabelClass(muted = false) {
  return [
    '[&_label>span:first-child]:text-body! [&_label>span:first-child]:font-normal!',
    muted ? '[&_label>span:first-child]:text-sub!' : '[&_label>span:first-child]:text-ink!',
    '[&_label>span:nth-child(2)]:text-caption! [&_label>span:nth-child(2)]:text-sub!',
  ].join(' ');
}
