import { FOCUS_RING } from './Button';

/**
 * A plain switch (not the kit's, which needs three.js; spec 11.1): `<button role="switch">`,
 * 51 × 31 as on iOS. `label` is its accessible name; the row beside it shows the words.
 *
 * Contrast (spec 13, WCAG 1.4.11, guarded by GRAPHIC_PAIRS in test/client/contrast.test.ts):
 * - Off: an outlined track, a 2 px `sub` edge on a `field` fill, with a `sub` knob.
 *   The edge reads on `bg` and on `surface` (list groups), and the knob reads on the fill.
 * - On: a `primary` track (its edge in the same colour, so nothing shifts) with an `on-primary` knob.
 * - Disabled keeps its place but goes flat (`chip` track, `field-stroke` knob) rather than fading:
 *   the kit's rule against `opacity-*`.
 * Measures are in px, not rem: the knob travels exactly the track's inner width (43) less its own (23).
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
      className={`inline-flex h-[31px] w-[51px] shrink-0 cursor-pointer items-center rounded-full border-2 p-[2px] transition-colors duration-200 ease-out motion-reduce:transition-none disabled:cursor-not-allowed disabled:border-chip disabled:bg-chip ${
        checked ? 'border-primary bg-primary' : 'border-sub bg-field'
      } ${FOCUS_RING}`}
    >
      <span
        aria-hidden
        className={`size-[23px] rounded-full transition-transform duration-200 ease-out motion-reduce:transition-none ${checked ? 'translate-x-[20px] bg-on-primary' : 'translate-x-0 bg-sub'} ${
          disabled ? 'bg-field-stroke!' : ''
        }`}
      />
    </button>
  );
}
