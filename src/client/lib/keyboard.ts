/** Height of the on-screen keyboard (what the visual viewport leaves uncovered at the bottom). */
export function keyboardInset(innerHeight: number, vv: { height: number; offsetTop: number } | null): number {
  if (!vv) return 0;
  return Math.max(0, innerHeight - vv.height - vv.offsetTop);
}
