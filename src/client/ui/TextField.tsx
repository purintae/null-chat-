import { CircleX } from 'lucide-react';
import type { InputHTMLAttributes, ReactNode, Ref } from 'react';
import { FOCUS_RING } from './Button';

export type TextFieldProps = {
  id: string;
  label: string;
  value: string;
  onChange(v: string): void;
  hint?: ReactNode;
  /** Shown beside the field, not as a toast (spec 12): a 2 px danger border, a CircleX and the words. */
  error?: ReactNode;
  /** A button beside the field, in its 48 px row (so `size="lg"`), like "ส่งคำขอ" (Figma 06). */
  action?: ReactNode;
  /**
   * For a field under a heading that already says what it is for (Figma 06: "เพิ่มด้วย username"):
   * the label is read out but not drawn, and the placeholder shows what to type.
   */
  hideLabel?: boolean;
  /** The input itself (React 19: a plain prop), e.g. for a sheet's first focus. */
  ref?: Ref<HTMLInputElement>;
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'value' | 'onChange'>;

/**
 * A plain input (not glass, spec 11.1): 48 px, rounded-3xl, `field-fill` on `field-stroke`.
 * Its row is a 48 px row, so a button beside it is `lg`.
 */
export function TextField({ id, label, value, onChange, hint, error, action, hideLabel = false, className = '', ...rest }: TextFieldProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`flex flex-col ${className}`}>
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'mb-1.5 text-caption font-bold text-sub'}>
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          // The error border is 1 px wider: the side padding gives that pixel back so the text stays put.
          className={`h-12 w-full min-w-0 flex-1 rounded-3xl bg-field-fill text-body text-ink placeholder:text-placeholder disabled:cursor-not-allowed disabled:bg-surface disabled:text-sub ${error ? 'border-2 border-danger px-[15px]' : 'border border-field-stroke px-4'} ${FOCUS_RING}`}
          {...rest}
        />
        {action}
      </div>
      {/* Always in the page (empty, it takes no room), so an error that appears is announced. */}
      <p id={errorId} aria-live="polite" className="text-caption text-danger">
        {error && (
          <span className="mt-1.5 flex items-start gap-1.5">
            <CircleX aria-hidden className="mt-px size-4 shrink-0" />
            <span>{error}</span>
          </span>
        )}
      </p>
      {hint && (
        <p id={hintId} className="mt-1.5 text-caption text-sub">
          {hint}
        </p>
      )}
    </div>
  );
}
