/** Leave the visible zero-result message to the screen, but keep the count for screen readers. */
export function FriendCount({ id, query, shown, total }: { id?: string; query: string; shown: number; total: number }) {
  return (
    <h2 id={id} aria-live="polite" aria-atomic="true"
      className={shown ? 'px-[16px] pt-[12px] pb-[4px] text-caption font-bold text-sub' : 'sr-only'}>
      {query.trim() ? `พบ ${shown} จาก ${total} คน` : `เพื่อน ${total} คน`}
    </h2>
  );
}
