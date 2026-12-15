import type { ReactNode } from 'react';
import { Switch } from '@/components/liquid-glass/controls/Switch';
import { controlLabelClass, useGlassControlLook } from './glassControl';
import { ROW_BOX, ROW_LEADING } from './ListRow';

/**
 * A list-group row with the kit's Switch (Jean's choice, 2026-12-15), like iOS Settings: the icon,
 * then the words, then the switch at the end. The words are the kit's own `<label>` tied to the
 * switch, stretched across the row, so a press on them flips it too and they are its name.
 * Same box as ListRow.
 *
 * The kit draws the switch (its off track, white knob and blue focus ring are its own); the app
 * gives it the appearance and `primary` as its "on" colour (useGlassControlLook). Disabled, the
 * kit dims the switch and the words go `sub`.
 */
export function SwitchRow({ icon, label, checked, onChange, disabled = false }: { icon: ReactNode; label: string; checked: boolean; onChange(v: boolean): void; disabled?: boolean }) {
  const look = useGlassControlLook();
  return (
    <div className={`${ROW_BOX} text-ink ${controlLabelClass(disabled)} [&>div]:min-w-0 [&>div]:flex-1 [&_label]:min-w-0 [&_label]:flex-1 [&_label]:self-stretch [&_label]:justify-center`}>
      <span className={ROW_LEADING}>{icon}</span>
      <Switch label={label} labelSide="left" checked={checked} onChange={onChange} disabled={disabled} theme={look.theme} color={look.accent} />
    </div>
  );
}
