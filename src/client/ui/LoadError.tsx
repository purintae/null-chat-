import { RefreshCw } from 'lucide-react';
import { Component, type ReactNode } from 'react';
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

/**
 * Shows `failed` in place of a part that threw while rendering: a lazy part whose chunk did not load
 * (offline, or an old page after a deploy once lib/staleChunk.ts has reloaded it). React needs a class
 * for this. A retry there reloads the page: a failed import() is not fetched again, and after a deploy
 * only a new page names the new chunk.
 */
export class LoadFailed extends Component<{ failed: ReactNode; children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    return this.state.error ? this.props.failed : this.props.children;
  }
}
