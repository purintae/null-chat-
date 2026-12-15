import { useEffect, useRef, useState, type RefObject } from 'react';

const hasFiles = (e: Event): boolean => {
  const types = (e as DragEvent).dataTransfer?.types;
  return !!types && Array.from(types).includes('Files');
};

/**
 * Files dragged from Finder or Explorer onto `target` (desktop spec 7.4). `over` is true while one is above it
 * (`dragenter` and `dragleave` are counted, as every child of the target fires its own pair); a drop on it hands
 * the files to `onFiles` when `enabled`. Only a drag that carries files counts: dragged text does nothing.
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
    const reset = () => {
      depth.n = 0;
      setOver(false);
    };
    const onEnter = (e: Event) => {
      if (!hasFiles(e) || !inside(e) || !latest.current.enabled) return;
      depth.n++;
      setOver(true);
    };
    const onLeave = (e: Event) => {
      if (!hasFiles(e) || !inside(e) || depth.n === 0) return;
      if (--depth.n === 0) setOver(false);
    };
    const onOver = (e: Event) => {
      if (!hasFiles(e)) return;
      const dt = (e as DragEvent).dataTransfer;
      if (dt) dt.dropEffect = inside(e) && latest.current.enabled ? 'copy' : 'none';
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
