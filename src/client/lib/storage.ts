export type SafeStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Keeps nothing: reads find nothing, writes go nowhere. */
const NONE: SafeStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

/**
 * `sessionStorage` or `localStorage`, or a stand-in that keeps nothing when reading the property
 * itself throws (a SecurityError where the browser blocks site data). The way-in screens then run
 * as on a first visit instead of failing to render. Each read and write is still guarded where it
 * is made (a full quota, private mode).
 */
export function safeStorage(kind: 'session' | 'local', win: object = globalThis): SafeStorage {
  try {
    return ((win as Record<string, unknown>)[`${kind}Storage`] as Storage | null | undefined) ?? NONE;
  } catch {
    return NONE;
  }
}
