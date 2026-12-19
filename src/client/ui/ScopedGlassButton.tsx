import { Button } from '@ui-sdk/react/button';
import type { GlassButtonProps } from '@/components/liquid-glass/glass-button';
import { GlassLayer, GlassSwap } from '@/components/liquid-glass/glass-layer';
import { useGlassSwell } from './GlassScope';

// GlassButton does not expose GlassLayer.swell. Use the kit's primitives on the same
// UI SDK host so changing layers never replaces the focused button or its pending action.
const sizes = {
  sm: 'h-8 gap-1.5 px-4 text-[13px] [&_svg]:size-3.5',
  md: 'h-10 gap-2 px-5 text-sm [&_svg]:size-4',
  lg: 'h-12 gap-2 px-6 text-[15px] [&_svg]:size-[18px]',
};
const clear = 'border border-black/10 bg-white/60 text-neutral-900 shadow-sm backdrop-blur-md dark:border-white/15 dark:bg-white/10 dark:text-white data-[glass-tone=dark]:text-white data-[glass-tone=light]:text-neutral-900';

type Props = Omit<GlassButtonProps, 'size' | 'asChild' | 'tempo'> & { size: keyof typeof sizes };

export function ScopedGlassButton({
  children, material = 'clear', size, icon, iconPosition = 'end', tint, pull, className = '', type = 'button', ...rest
}: Props) {
  const swell = useGlassSwell();
  return (
    <Button
      data-glass-host=""
      data-glass-resting={swell ? undefined : ''}
      type={type}
      className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full font-semibold whitespace-nowrap select-none outline-none disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:opacity-40 [&_svg]:shrink-0 ${sizes[size]} ${material === 'clear' ? clear : ''} ${className}`}
      {...rest}
    >
      <GlassLayer material={material} tint={tint} pull={pull} swell={swell} />
      {icon && iconPosition === 'start' && <GlassSwap>{icon}</GlassSwap>}
      <GlassSwap>{children}</GlassSwap>
      {icon && iconPosition === 'end' && <GlassSwap>{icon}</GlassSwap>}
    </Button>
  );
}
