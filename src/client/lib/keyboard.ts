/** Height of the on-screen keyboard (what the visual viewport leaves uncovered at the bottom). */
export function keyboardInset(innerHeight: number, vv: { height: number; offsetTop: number } | null): number {
  if (!vv) return 0;
  return Math.max(0, innerHeight - vv.height - vv.offsetTop);
}

/** A visual viewport this much shorter than the layout one means the keyboard is up (not a toolbar). */
export const KEYBOARD_MIN_PX = 120;

export interface ViewportInsets {
  /** How far the visible area starts below the layout viewport's top (iOS pans it to show the field). */
  top: number;
  /** The keyboard's height over the layout viewport's bottom (keyboardInset). */
  bottom: number;
  /** The keyboard covers the screen's bottom edge, so the home-indicator safe area is not needed. */
  keyboard: boolean;
}

/**
 * Where the room's floating header and composer sit while a keyboard is up (spec 7.2): the
 * header moves down to the visible top, the composer up to the keyboard. Pinch-zoomed, the
 * viewport offsets are the zoom's, not a keyboard's, so the bars stay put.
 */
export function viewportInsets(innerHeight: number, vv: { height: number; offsetTop: number; scale?: number } | null): ViewportInsets {
  if (!vv || (vv.scale ?? 1) > 1.01) return { top: 0, bottom: 0, keyboard: false };
  return {
    top: Math.max(0, vv.offsetTop),
    bottom: keyboardInset(innerHeight, vv),
    keyboard: innerHeight - vv.height > KEYBOARD_MIN_PX,
  };
}

/**
 * Whether there is a mouse or trackpad, and so a real keyboard: only there does Enter send (spec 7.2) and the
 * search field keep the focus. Asked at each key, as a laptop can gain a touch screen.
 */
export function finePointer(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
}
