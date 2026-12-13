import { RefreshCw } from 'lucide-react';
import { Button } from './Button';

/**
 * A list (or a page's part) that could not load (spec 12): what failed, the hint, and "ลองใหม่".
 * `onRetry` may return a Promise: the button stays pending until it settles.
 */
export function LoadError({ title, onRetry }: { title: string; onRetry: () => unknown }) {
  return (
    <div className="flex flex-col items-center px-[32px] py-[48px] text-center">
      <h2 className="text-title font-bold text-ink">{title}</h2>
      <p className="mt-[4px] text-secondary text-sub">ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง</p>
      <div className="mt-[24px]">
        <Button kind="secondary" size="md" icon={RefreshCw} label="ลองใหม่" onClick={() => onRetry()} />
      </div>
    </div>
  );
}

/** "กำลังโหลด…" where a list (or a page's part) will be. */
export function Loading() {
  return (
    <p role="status" className="px-[16px] py-[48px] text-center text-secondary text-sub">
      กำลังโหลด…
    </p>
  );
}
