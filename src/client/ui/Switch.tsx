import { FOCUS_RING } from './Button';

/**
 * A plain switch (not the kit's, which needs three.js; spec 11.1): `<button role="switch">`,
 * 51 × 31 as on iOS. `label` is its accessible name; the row beside it shows the words.
 * On: a `primary` track. Off: a `field-stroke` track. Disabled keeps its place but goes flat
 * (`chip` track, no shadow) rather than fading: the kit's rule against `opacity-*`.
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
      className={`relative inline-flex h-[31px] w-[51px] shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 ease-out motion-reduce:transition-none disabled:cursor-not-allowed disabled:bg-chip ${checked ? 'bg-primary' : 'bg-field-stroke'} ${FOCUS_RING}`}
    >
      <span
        aria-hidden
        className={`size-[27px] rounded-full shadow-sm shadow-ink/20 transition-transform duration-200 ease-out motion-reduce:transition-none dark:shadow-none ${
          checked ? 'translate-x-5 bg-on-primary' : 'translate-x-0 bg-field dark:bg-ink'
        } ${disabled ? 'bg-field-stroke! shadow-none!' : ''}`}
      />
    </button>
  );
}
