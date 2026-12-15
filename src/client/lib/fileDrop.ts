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
 * While this is mounted every file drag over the window is also cancelled at `dragover` and `drop`, so the
 * browser never opens a file that missed the target (or landed on a closed room). The listeners sit on the
 * window and look at where the event came from, so a target that mounts later still works.
 */
export function useFileDrop(target: RefObject<HTMLElement | null>, enabled: boolean, onFiles: (files: File[]) => void): { over: boolean } {
  const [over, setOver] = useState(false);
  const latest = useRef({ enabled, onFiles });
  useEffect(() => {
    latest.current = { enabled, onFiles };
  });

  useEffect(() => {
    if (!enabled) setOver(false);
  }, [enabled]);

  useEffect(() => {
    let depth = 0;
    const inside = (e: Event) => e.target instanceof Node && !!target.current?.contains(e.target);
    const reset = () => {
      depth = 0;
      setOver(false);
    };
    const onEnter = (e: Event) => {
      if (!hasFiles(e) || !inside(e) || !latest.current.enabled) return;
      depth++;
      setOver(true);
    };
    const onLeave = (e: Event) => {
      if (!hasFiles(e) || !inside(e) || depth === 0) return;
      if (--depth === 0) setOver(false);
    };
    const onOver = (e: Event) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const dt = (e as DragEvent).dataTransfer;
      if (dt) dt.dropEffect = inside(e) && latest.current.enabled ? 'copy' : 'none';
    };
    const onDrop = (e: Event) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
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
