import { useEffect, useRef, useState, type RefObject } from 'react';

const hasFiles = (e: Event): boolean => {
  const types = (e as DragEvent).dataTransfer?.types;
  return !!types && Array.from(types).includes('Files');
};

/**
 * How long the frame waits for the next `dragover` before it takes the drag for over. Browsers send one
 * every 50–100 ms while a drag is above the page, even with the pointer still; none comes once an OS drag
 * is cancelled with Esc, which sends the page no `dragend` (M10-1).
 */
export const DRAG_IDLE_MS = 250;

/**
 * Files dragged from Finder or Explorer onto `target` (desktop spec 7.4). `over` is true while one is above it
 * (`dragenter` and `dragleave` are counted, as every child of the target fires its own pair); a drop on it hands
 * the files to `onFiles` when `enabled`. Only a drag that carries files counts: dragged text does nothing.
 *
 * The count can drift (a child under the pointer removed mid-drag never sends its `dragleave`), and a drag can end
 * without a drop or a `dragend` in the page, so the frame never relies on it alone: it goes at once when the drag
 * leaves the window (`dragleave` with no `relatedTarget`) or moves on outside the target (`dragover` there), and
 * after DRAG_IDLE_MS without any `dragover`. A `dragover` over the target shows it again.
 *
 * The listeners sit on the window and look at where the event came from, so a target that mounts later still
 * works. Cancelling the browser's own handling of a file drop is `useBlockFileDrop`'s job, not this one's.
 */
export function useFileDrop(target: RefObject<HTMLElement | null>, enabled: boolean, onFiles: (files: File[]) => void): { over: boolean } {
  const [over, setOver] = useState(false);
  const latest = useRef({ enabled, onFiles });
  useEffect(() => {
    latest.current = { enabled, onFiles };
  });

  // The drag's enter and leave counts live here so a change of `enabled` can start them over.
  const depthRef = useRef(0);
  useEffect(() => {
    depthRef.current = 0;
    setOver(false);
  }, [enabled]);

  useEffect(() => {
    const depth = { get n() { return depthRef.current; }, set n(v: number) { depthRef.current = v; } };
    const inside = (e: Event) => e.target instanceof Node && !!target.current?.contains(e.target);
    let idle: ReturnType<typeof setTimeout> | undefined;
    const reset = () => {
      clearTimeout(idle);
      idle = undefined;
      depth.n = 0;
      setOver(false);
    };
    // Shown: the frame goes if no dragover comes for a while.
    const watch = () => {
      clearTimeout(idle);
      idle = setTimeout(reset, DRAG_IDLE_MS);
    };
    const onEnter = (e: Event) => {
      if (!hasFiles(e) || !inside(e) || !latest.current.enabled) return;
      depth.n++;
      setOver(true);
      watch();
    };
    const onLeave = (e: Event) => {
      if (!hasFiles(e) || depth.n === 0) return;
      // Out of the window: whatever the count says, the drag is no longer over the target.
      if ((e as DragEvent).relatedTarget === null) return reset();
      if (!inside(e)) return;
      if (--depth.n === 0) reset();
    };
    const onOver = (e: Event) => {
      if (!hasFiles(e)) return;
      const here = inside(e) && latest.current.enabled;
      const dt = (e as DragEvent).dataTransfer;
      if (dt) dt.dropEffect = here ? 'copy' : 'none';
      if (!here) {
        // Moved on outside the target with the count still up (a leave that never came).
        if (depth.n > 0) reset();
        return;
      }
      if (depth.n === 0) {
        depth.n = 1;
        setOver(true);
      }
      watch();
    };
    const onDrop = (e: Event) => {
      if (!hasFiles(e)) return;
      reset();
      if (!latest.current.enabled || !inside(e)) return;
      const files = Array.from((e as DragEvent).dataTransfer?.files ?? []);
      if (files.length > 0) latest.current.onFiles(files);
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragend', reset);
    return () => {
      clearTimeout(idle);
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('dragend', reset);
    };
  }, [target]);

  return { over };
}

/**
 * Keeps the browser from opening a file dropped anywhere in the signed-in app (desktop spec 7.4): the one place
 * that cancels `dragover` and `drop` for a drag that carries files. Mount it once; rooms add their own handling
 * on top (`useFileDrop`). Dragged text is left alone.
 */
export function useBlockFileDrop(): void {
  useEffect(() => {
    const block = (e: Event) => {
      if (hasFiles(e)) e.preventDefault();
    };
    window.addEventListener('dragover', block);
    window.addEventListener('drop', block);
    return () => {
      window.removeEventListener('dragover', block);
      window.removeEventListener('drop', block);
    };
  }, []);
}
