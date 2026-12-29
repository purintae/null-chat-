import { Hono, type Context } from 'hono';
import type { ServerMsg } from '../../shared/protocol';
import { errorDetail, type ArmResult } from '../do/pitr';
import { restoringKey } from '../do/schedule';
import type { Env } from '../env';

/**
 * Restore tooling for the Durable Objects (PITR), called by the operator with `curl` during a drill
 * or a real restore (docs/runbooks/restore.md). No session: the only key is `RESTORE_TOKEN`, a
 * secret set for the occasion and deleted afterwards; while it is unset every route here is a 404.
 * The global Origin check runs before these routes, so a POST needs `Origin` = the app's origin.
 */

/** DO PITR reaches back 30 days. */
const PITR_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
/** Object names: room ids, user ids (both UUIDs) and `drill-…` names. */
const NAME_RE = /^[A-Za-z0-9_-]{1,128}$/;
/** Session ids of an object (`crypto.randomUUID()`), as `finish` takes them back. */
const INSTANCE_RE = /^[A-Za-z0-9-]{1,64}$/;
const BOOKMARK_MAX = 1024;
const MARKER_MAX = 200;
/**
 * When the arming answer is lost, the room's exact last cursor is unknown; the one read just before
 * arming plus this margin is a safe floor (a floor too high only makes devices reload once more).
 */
const UNKNOWN_CURSOR_SLACK = 1000;
const OPS: ReadonlySet<string> = new Set(['bookmark', 'apply', 'finish', 'drill']);

/**
 * `apply` and `finish` wait for the restarted object to answer `afterRestore` (`tries` × `waitMs`);
 * `apply` asks to arm up to `armTries` times when the answer is lost. Tests shorten them.
 */
export const restoreRetry = { tries: 10, waitMs: 200, armTries: 3 };

type Cls = 'room' | 'hub';
interface Target {
  cls: Cls;
  name: string;
}
/** The one log line of a call. Never the token, never a bookmark, never an error detail. */
interface RestoreLog {
  op: string;
  cls: Cls | null;
  name: string | null;
}
interface RestoreEnv {
  Bindings: Env;
  Variables: { log: RestoreLog };
}
type Ctx = Context<RestoreEnv>;

export const restoreRoutes = new Hono<RestoreEnv>();

const roomOf = (env: Env, name: string) => env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(name));
const hubOf = (env: Env, name: string) => env.USER_HUB.get(env.USER_HUB.idFromName(name));

/** Armed-restore data; `lastCursor` only for a room. */
interface Armed {
  undo: string;
  instance: string;
  lastCursor?: number;
}

/** The restore RPCs of one object, on a fresh stub per call (a stub that saw the abort is broken). */
interface RestoreTarget {
  isTarget(): Promise<boolean>;
  bookmark(at: number): Promise<string>;
  before(): Promise<{ instance: string; before: string; lastCursor?: number }>;
  arm(bookmark: string, instance: string): Promise<ArmResult<Armed>>;
  /** `afterRestore` on the restarted object; null while the armed session still answers. */
  after(instance: string, lastCursor: number): Promise<{ lastCursor?: number } | null>;
}

function targetOf(env: Env, t: Target): RestoreTarget {
  if (t.cls === 'room') {
    const room = () => roomOf(env, t.name);
    return {
      isTarget: () => room().isTarget(t.name),
      bookmark: (at) => room().pitrBookmark(at),
      before: () => room().pitrBefore(),
      arm: (bookmark, instance) => room().pitrRestore(bookmark, instance),
      after: async (instance, lastCursor) => {
        const r = await room().afterRestore(lastCursor, instance);
        return r.ok ? { lastCursor: r.lastCursor } : null;
      },
    };
  }
  const hub = () => hubOf(env, t.name);
  return {
    isTarget: () => hub().isTarget(t.name),
    bookmark: (at) => hub().pitrBookmark(at),
    before: () => hub().pitrBefore(),
    arm: (bookmark, instance) => hub().pitrRestore(bookmark, instance),
    after: async (instance) => {
      const r = await hub().afterRestore(instance);
      if (r.ok) return {};
      if (r.reason === 'failed') throw new Error(r.detail); // here, not across the RPC: untilRestarted keeps it as the detail
      return null;
    },
  };
}

/** Workers' `timingSafeEqual`, which the DOM lib this project also loads does not declare. */
type WorkersSubtle = SubtleCrypto & { timingSafeEqual(a: ArrayBuffer, b: ArrayBuffer): boolean };

/** Constant time whatever the lengths: both sides are hashed first. */
async function sameToken(given: string | undefined, expected: string): Promise<boolean> {
  const subtle = crypto.subtle as WorkersSubtle;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    subtle.digest('SHA-256', enc.encode(given ?? '')),
    subtle.digest('SHA-256', enc.encode(expected)),
  ]);
  return subtle.timingSafeEqual(a, b) && given !== undefined;
}

restoreRoutes.use('*', async (c, next) => {
  const last = c.req.path.split('/').pop() ?? '';
  const log: RestoreLog = { op: OPS.has(last) ? last : 'unknown', cls: null, name: null };
  c.set('log', log);
  const token = c.env.RESTORE_TOKEN;
  let refused: Response | undefined;
  if (!token) refused = await c.notFound();
  else if (!(await sameToken(c.req.header('X-Restore-Token'), token))) refused = c.json({ error: 'forbidden' }, 403);
  else await next();
  const status = refused?.status ?? c.res.status;
  console.log(JSON.stringify({ event: 'restore', op: log.op, cls: log.cls, name: log.name, status }));
  return refused;
});

async function readBody(req: { json(): Promise<unknown> }): Promise<Record<string, unknown> | null> {
  try {
    const b = await req.json();
    return typeof b === 'object' && b !== null && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function parseTarget(b: Record<string, unknown> | null): Target | null {
  if (!b || (b.cls !== 'room' && b.cls !== 'hub') || typeof b.name !== 'string' || !NAME_RE.test(b.name)) return null;
  return { cls: b.cls, name: b.name };
}

const isCursor = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/**
 * 404 unless the object is what `name` says: a room holding that room id (or a `drill-…` object
 * that is no room), or the hub of that user. Asking makes the object exist (an empty ChatRoom gets
 * its empty tables), but nothing is armed or written on a missing target.
 */
async function requireTarget(c: Ctx, obj: RestoreTarget): Promise<Response | null> {
  try {
    return (await obj.isTarget()) ? null : c.json({ error: 'not_found' }, 404);
  } catch (err) {
    return c.json({ error: 'target_check_failed', detail: errorDetail(err) }, 500);
  }
}

/**
 * Marks a hub as being restored: while the mark is there its scheduled messages wait (`Schedule.run`). The restored
 * hub is awake before `afterRestore`, with messages that may have been sent or cancelled since. False when it was
 * marked already, by a restore that is not finished.
 */
async function markRestoring(env: Env, userId: string): Promise<boolean> {
  const r = await env.DB.prepare('INSERT OR IGNORE INTO app_state (key, value) VALUES (?, ?)')
    .bind(restoringKey(userId), String(Date.now()))
    .run();
  return r.meta.changes > 0;
}

async function unmarkRestoring(env: Env, userId: string): Promise<void> {
  await env.DB.prepare('DELETE FROM app_state WHERE key = ?').bind(restoringKey(userId)).run();
}

/** Calls `attempt` until it answers non-null (the restarted object), within `restoreRetry`. */
async function untilRestarted<T>(attempt: () => Promise<T | null>): Promise<{ ok: true; value: T } | { ok: false; detail: string }> {
  let detail = 'the armed session still answers';
  for (let i = 0; i < restoreRetry.tries; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, restoreRetry.waitMs));
    try {
      const r = await attempt();
      if (r !== null) return { ok: true, value: r };
      detail = 'the armed session still answers';
    } catch (err) {
      // The old session is going away or the new one is starting: try again.
      detail = errorDetail(err);
    }
  }
  return { ok: false, detail };
}

/**
 * Asks to arm. A lost answer is asked again (at once, then after `waitMs`): the armed session
 * answers the same result. If the object answers `restarted` after a lost answer, or never
 * answers, whether the restore was armed (and has happened) is unknown.
 */
async function armOnce(obj: RestoreTarget, bookmark: string, instance: string): Promise<{ result: ArmResult<Armed> } | { unknown: string }> {
  let lost: string | null = null;
  for (let i = 0; i < restoreRetry.armTries; i++) {
    if (i > 1) await new Promise((r) => setTimeout(r, restoreRetry.waitMs));
    try {
      const r = await obj.arm(bookmark, instance);
      if (lost !== null && !r.ok && r.reason === 'restarted') return { unknown: lost };
      return { result: r };
    } catch (err) {
      lost = errorDetail(err);
    }
  }
  return { unknown: lost ?? 'no answer' };
}

/**
 * The end of a restore: waits for the restarted object's `afterRestore`, then takes the mark away (hub) or
 * tells every member device to reload (room). Shared by `apply` and `finish`.
 */
async function finishRestore(
  env: Env,
  t: Target,
  obj: RestoreTarget,
  instance: string,
  lastCursor: number,
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; detail: string }> {
  const after = await untilRestarted(() => obj.after(instance, lastCursor));
  if (!after.ok) return after;
  if (t.cls === 'hub') {
    try {
      await unmarkRestoring(env, t.name);
    } catch (err) {
      return { ok: false, detail: errorDetail(err) }; // not finished: a mark left behind holds the messages for good
    }
    return { ok: true, body: {} };
  }
  // A device that misses this still reloads: its cursor is at or below the floor on its next hello.
  let announced: number | null;
  try {
    announced = await announceRoomReset(env, t.name);
  } catch {
    announced = null;
  }
  return { ok: true, body: { lastCursor: after.value.lastCursor, announced } };
}

/**
 * Tells every member device of a room to reload it: the hub of each member D1 lists sends
 * `{ t: 'reset', roomId }` to its open sockets. Returns how many hubs took it.
 */
export async function announceRoomReset(env: Env, roomId: string): Promise<number> {
  const { results } = await env.DB.prepare('SELECT user_id FROM room_members WHERE room_id = ?')
    .bind(roomId)
    .all<{ user_id: string }>();
  const msg: ServerMsg = { t: 'reset', roomId };
  const sent = await Promise.allSettled(results.map((r) => hubOf(env, r.user_id).deliver(msg)));
  return sent.filter((s) => s.status === 'fulfilled').length;
}

/** `{ cls, name, at }` → `{ bookmark }`: the object's state at `at`. */
restoreRoutes.post('/bookmark', async (c) => {
  const b = await readBody(c.req);
  const t = parseTarget(b);
  if (!t) return c.json({ error: 'invalid_body' }, 400);
  Object.assign(c.get('log'), t);
  const at = b?.at;
  const now = Date.now();
  if (typeof at !== 'number' || !Number.isFinite(at) || at > now || at < now - PITR_WINDOW_MS) {
    return c.json({ error: 'invalid_at' }, 400);
  }
  const obj = targetOf(c.env, t);
  const missing = await requireTarget(c, obj);
  if (missing) return missing;
  try {
    return c.json({ bookmark: await obj.bookmark(at) });
  } catch (err) {
    return c.json({ error: 'bookmark_failed', detail: errorDetail(err) }, 500);
  }
});

/**
 * `{ cls, name, bookmark }` → restores the object to `bookmark`: records `before` (a bookmark of now,
 * the fallback undo), marks a hub in D1 (`markRestoring`), arms (the object freezes and restarts right
 * after replying), waits for the restarted object (`afterRestore`: a room sets its reset floor) and
 * tells a room's member devices to reload. Every answer after `before` was taken carries `before`; every answer after arming also
 * carries what `finish` needs (`instance`, and `lastCursor` for a room). When the arming answer is
 * lost the route finishes with safe values itself and answers `restored: 'unknown'` (or a 502 when
 * even that fails). `marked: true` in an answer that armed nothing: the hub still has a mark, and needs `finish`.
 * See the runbook for each answer.
 */
restoreRoutes.post('/apply', async (c) => {
  const b = await readBody(c.req);
  const t = parseTarget(b);
  const bookmark = b?.bookmark;
  if (!t || typeof bookmark !== 'string' || bookmark.length === 0 || bookmark.length > BOOKMARK_MAX) {
    return c.json({ error: 'invalid_body' }, 400);
  }
  Object.assign(c.get('log'), t);
  const obj = targetOf(c.env, t);
  const missing = await requireTarget(c, obj);
  if (missing) return missing;

  let pre: { instance: string; before: string; lastCursor?: number };
  try {
    pre = await obj.before();
  } catch (err) {
    return c.json({ error: 'before_failed', detail: errorDetail(err) }, 500);
  }
  const before = pre.before;
  const room = t.cls === 'room';

  // What finishing needs when the exact values are lost: the session read before arming, and (room)
  // its cursor then plus a margin. Finishing with them is safe whether or not the restore happened.
  const safeCursor = room ? (pre.lastCursor ?? 0) + UNKNOWN_CURSOR_SLACK : 0;
  const safe = room ? { lastCursor: safeCursor } : {};

  let ownMark = false;
  if (!room) {
    try {
      ownMark = await markRestoring(c.env, t.name);
    } catch (err) {
      return c.json({ error: 'before_failed', before, detail: errorDetail(err) }, 500);
    }
  }
  // Nothing was armed: this call takes its own mark back, never that of an earlier restore still to be finished.
  const release = async (): Promise<{ marked?: true }> => {
    if (room) return {};
    if (!ownMark) return { marked: true };
    try {
      await unmarkRestoring(c.env, t.name);
      return {};
    } catch {
      return { marked: true };
    }
  };

  const arming = await armOnce(obj, bookmark, pre.instance);
  if ('unknown' in arming) {
    const done = await finishRestore(c.env, t, obj, pre.instance, safeCursor);
    if (!done.ok) {
      return c.json(
        { error: 'restore_state_unknown', before, instance: pre.instance, ...safe, finished: false, detail: arming.unknown, finishDetail: done.detail },
        502,
      );
    }
    return c.json({ before, restored: 'unknown', ...done.body, detail: arming.unknown });
  }
  const r = arming.result;
  let armed: Armed;
  if (r.ok) {
    armed = r;
  } else if (r.reason === 'armed_incomplete') {
    // Armed for sure, but the session's own answer is missing: finish with the safe values.
    armed = { undo: r.undo, instance: pre.instance, ...safe };
  } else if (r.reason === 'arm_failed') {
    return c.json({ error: 'restore_failed', before, detail: r.detail, ...(await release()) }, 500);
  } else if (r.reason === 'restarted') {
    return c.json({ error: 'restarted_before_arming', before, ...(await release()) }, 409);
  } else {
    const a = r.armed;
    return c.json({ error: 'already_armed', before, undo: a.undo, instance: a.instance, ...finishCursor(a) }, 409);
  }

  const done = await finishRestore(c.env, t, obj, armed.instance, armed.lastCursor ?? 0);
  if (!done.ok) {
    return c.json(
      { error: 'after_restore_failed', before, undo: armed.undo, instance: armed.instance, ...finishCursor(armed), detail: done.detail },
      502,
    );
  }
  return c.json({ before, undo: armed.undo, ...done.body });
});

const finishCursor = (a: Armed): { lastCursor?: number } => (a.lastCursor === undefined ? {} : { lastCursor: a.lastCursor });

/**
 * `{ cls, name, instance, lastCursor }` (`lastCursor` for a room) → only the end of a restore, with
 * what an `apply` error answered: waits for the restarted object's `afterRestore` and (room) tells
 * the member devices to reload. Room → `{ lastCursor, announced }`, hub → `{}` (its mark is gone).
 */
restoreRoutes.post('/finish', async (c) => {
  const b = await readBody(c.req);
  const t = parseTarget(b);
  const instance = b?.instance;
  const lastCursor = b?.lastCursor;
  if (!t || typeof instance !== 'string' || !INSTANCE_RE.test(instance) || (t.cls === 'room' && !isCursor(lastCursor))) {
    return c.json({ error: 'invalid_body' }, 400);
  }
  Object.assign(c.get('log'), t);
  const obj = targetOf(c.env, t);
  const cursor = t.cls === 'room' ? (lastCursor as number) : 0;
  const failed = (detail: string) =>
    c.json({ error: 'after_restore_failed', instance, ...(t.cls === 'room' ? { lastCursor: cursor } : {}), detail }, 502);
  // The object may be restarting: a check that throws is asked again, like afterRestore.
  const check = await untilRestarted(async () => ((await obj.isTarget()) ? 'yes' : 'no'));
  if (!check.ok) return failed(check.detail);
  if (check.value === 'no') {
    if (t.cls === 'hub') {
      // Restored to before it knew its user, so it holds no message and there is nothing to settle.
      try {
        await unmarkRestoring(c.env, t.name);
      } catch (err) {
        return failed(errorDetail(err));
      }
    }
    return c.json({ error: 'not_found' }, 404);
  }
  const done = await finishRestore(c.env, t, obj, instance, cursor);
  if (!done.ok) return failed(done.detail);
  return c.json(done.body);
});

/**
 * `{ name, op: 'write' | 'read' | 'wipe', marker? }` on a drill object: a ChatRoom named `drill-…`
 * that is not a room. write → `{ ok }`, read → `{ markers }`, wipe (delete all its storage) → `{ ok }`.
 * Writes are refused (409 `restoring`) while a restore is armed on it.
 */
restoreRoutes.post('/drill', async (c) => {
  const b = await readBody(c.req);
  const name = b?.name;
  const op = b?.op;
  if (typeof name !== 'string' || !NAME_RE.test(name) || (op !== 'write' && op !== 'read' && op !== 'wipe')) {
    return c.json({ error: 'invalid_body' }, 400);
  }
  Object.assign(c.get('log'), { op: `drill.${op}`, cls: 'room', name });
  if (!name.startsWith('drill-')) return c.json({ error: 'not_a_drill_name' }, 400);
  const room = roomOf(c.env, name);
  if (op === 'read') {
    const markers = await room.drillRead();
    return Array.isArray(markers) ? c.json({ markers }) : c.json({ error: markers }, 409);
  }
  let r: 'ok' | 'real_room' | 'restoring';
  if (op === 'write') {
    const marker = b?.marker;
    if (typeof marker !== 'string' || marker.length === 0 || marker.length > MARKER_MAX) {
      return c.json({ error: 'invalid_body' }, 400);
    }
    r = await room.drillWrite(marker);
  } else {
    r = await room.drillWipe();
  }
  return r === 'ok' ? c.json({ ok: true }) : c.json({ error: r }, 409);
});
