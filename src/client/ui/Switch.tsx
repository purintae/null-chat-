import type { ReactNode } from 'react';
import { FOCUS_RING } from './Button';
import { ROW_BOX, ROW_LEADING, ROW_PRESSABLE } from './ListRow';

/** The track (51 × 31 as on iOS), on or off; `disabled` styles come from the element that is the switch. */
const track = (checked: boolean) =>
  `inline-flex h-[31px] w-[51px] shrink-0 items-center rounded-full border-2 p-[2px] transition-colors duration-200 ease-out motion-reduce:transition-none ${
    checked ? 'border-primary bg-primary' : 'border-sub bg-field'
  }`;

/** The knob, which travels exactly the track's inner width (43) less its own (23). */
const knob = (checked: boolean, disabled = false) =>
  `size-[23px] rounded-full transition-transform duration-200 ease-out motion-reduce:transition-none ${checked ? 'translate-x-[20px] bg-on-primary' : 'translate-x-0 bg-sub'} ${
    disabled ? 'bg-field-stroke!' : ''
  }`;

/**
 * A plain switch (not the kit's, which needs three.js; spec 11.1): `<button role="switch">`,
 * 51 × 31 as on iOS. `label` is its accessible name; the row beside it shows the words.
 * In a list group, use SwitchRow instead: the whole row is the switch.
 *
 * Contrast (spec 13, WCAG 1.4.11, guarded by GRAPHIC_PAIRS in test/client/contrast.test.ts):
 * - Off: an outlined track, a 2 px `sub` edge on a `field` fill, with a `sub` knob.
 *   The edge reads on `bg` and on `surface` (list groups), and the knob reads on the fill.
 * - On: a `primary` track (its edge in the same colour, so nothing shifts) with an `on-primary` knob.
 * - Disabled keeps its place but goes flat (`chip` track, `field-stroke` knob) rather than fading:
 *   the kit's rule against `opacity-*`.
 * Measures are in px, not rem.
 */
export function Switch({ checked, onChange, label, disabled = false }: { checked: boolean; onChange(v: boolean): void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`${track(checked)} cursor-pointer disabled:cursor-not-allowed disabled:border-chip disabled:bg-chip ${FOCUS_RING}`}
    >
      <span aria-hidden className={knob(checked, disabled)} />
    </button>
  );
}

/**
 * A list-group row that is one switch (spec 13: the whole row is the target), like iOS Settings:
 * the icon, the words and the track inside a single `role="switch"` button. Its name is the words,
 * read once; the track is drawn for the eye only. Same box as ListRow.
 */
export function SwitchRow({ icon, label, checked, onChange, disabled = false }: { icon: ReactNode; label: string; checked: boolean; onChange(v: boolean): void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`${ROW_BOX} ${ROW_PRESSABLE} text-ink disabled:cursor-not-allowed disabled:text-sub disabled:hover:bg-transparent`}
    >
      <span className={ROW_LEADING}>{icon}</span>
      <span className="min-w-0 flex-1 text-body">{label}</span>
      <span aria-hidden className={`${track(checked)} ${disabled ? 'border-chip! bg-chip!' : ''}`}>
        <span className={knob(checked, disabled)} />
      </span>
    </button>
  );
}
