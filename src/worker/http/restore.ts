import { Hono } from 'hono';
import type { ServerMsg } from '../../shared/protocol';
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
const BOOKMARK_MAX = 1024;
const MARKER_MAX = 200;
const OPS: ReadonlySet<string> = new Set(['bookmark', 'apply', 'drill']);

/** How long `apply` waits for the restarted object to answer `afterRestore`. Tests shorten it. */
export const restoreRetry = { tries: 10, waitMs: 200 };

type Cls = 'room' | 'hub';
/** The one log line of a call. Never the token, never a bookmark. */
interface RestoreLog {
  op: string;
  cls: Cls | null;
  name: string | null;
}
interface RestoreEnv {
  Bindings: Env;
  Variables: { log: RestoreLog };
}

export const restoreRoutes = new Hono<RestoreEnv>();

const roomOf = (env: Env, name: string) => env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(name));
const hubOf = (env: Env, name: string) => env.USER_HUB.get(env.USER_HUB.idFromName(name));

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

function targetOf(b: Record<string, unknown> | null): { cls: Cls; name: string } | null {
  if (!b || (b.cls !== 'room' && b.cls !== 'hub') || typeof b.name !== 'string' || !NAME_RE.test(b.name)) return null;
  return { cls: b.cls, name: b.name };
}

/** Calls `attempt` on fresh stubs until it answers non-null (the restarted object), within `restoreRetry`. */
async function untilRestarted<T>(attempt: () => Promise<T | null>): Promise<T | null> {
  for (let i = 0; i < restoreRetry.tries; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, restoreRetry.waitMs));
    try {
      const r = await attempt();
      if (r !== null) return r;
    } catch {
      // The old session is going away or the new one is starting: try again.
    }
  }
  return null;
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
  const t = targetOf(b);
  if (!t) return c.json({ error: 'invalid_body' }, 400);
  Object.assign(c.get('log'), t);
  const at = b?.at;
  const now = Date.now();
  if (typeof at !== 'number' || !Number.isFinite(at) || at > now || at < now - PITR_WINDOW_MS) {
    return c.json({ error: 'invalid_at' }, 400);
  }
  try {
    const bookmark = t.cls === 'room' ? await roomOf(c.env, t.name).pitrBookmark(at) : await hubOf(c.env, t.name).pitrBookmark(at);
    return c.json({ bookmark });
  } catch {
    return c.json({ error: 'bookmark_failed' }, 500);
  }
});

/**
 * `{ cls, name, bookmark }` → restores the object to `bookmark`. The object arms the restore and
 * restarts after replying; this waits for the restarted object to answer `afterRestore`. A room then
 * sets its reset floor and every member device is told to reload it; a hub has closed its sockets
 * (1012), so its devices reconnect. Success: `{ undo }` (+ `lastCursor`, `announced` for a room).
 * The restore is armed even when the wait fails, so that answer (502) carries `undo` too.
 */
restoreRoutes.post('/apply', async (c) => {
  const b = await readBody(c.req);
  const t = targetOf(b);
  const bookmark = b?.bookmark;
  if (!t || typeof bookmark !== 'string' || bookmark.length === 0 || bookmark.length > BOOKMARK_MAX) {
    return c.json({ error: 'invalid_body' }, 400);
  }
  Object.assign(c.get('log'), t);

  if (t.cls === 'room') {
    let armed: { undo: string; instance: string; lastCursor: number };
    try {
      armed = await roomOf(c.env, t.name).pitrRestore(bookmark);
    } catch {
      return c.json({ error: 'restore_failed' }, 500);
    }
    const after = await untilRestarted(async () => {
      const r = await roomOf(c.env, t.name).afterRestore(armed.lastCursor, armed.instance);
      return r.ok ? r : null;
    });
    if (!after) return c.json({ error: 'after_restore_failed', undo: armed.undo }, 502);
    // A device that misses this still reloads: its cursor is at or below the floor on its next hello.
    let announced: number | null;
    try {
      announced = await announceRoomReset(c.env, t.name);
    } catch {
      announced = null;
    }
    return c.json({ undo: armed.undo, lastCursor: after.lastCursor, announced });
  }

  let armed: { undo: string; instance: string };
  try {
    armed = await hubOf(c.env, t.name).pitrRestore(bookmark);
  } catch {
    return c.json({ error: 'restore_failed' }, 500);
  }
  const ok = await untilRestarted(async () => ((await hubOf(c.env, t.name).afterRestore(armed.instance)) ? true : null));
  if (!ok) return c.json({ error: 'after_restore_failed', undo: armed.undo }, 502);
  return c.json({ undo: armed.undo });
});

/**
 * `{ name, op: 'write' | 'read' | 'wipe', marker? }` on a drill object: a ChatRoom named `drill-…`
 * that is not a room. write → `{ ok }`, read → `{ markers }`, wipe (delete all its storage) → `{ ok }`.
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
  if (op === 'write') {
    const marker = b?.marker;
    if (typeof marker !== 'string' || marker.length === 0 || marker.length > MARKER_MAX) {
      return c.json({ error: 'invalid_body' }, 400);
    }
    return (await room.drillWrite(marker)) ? c.json({ ok: true }) : c.json({ error: 'real_room' }, 409);
  }
  if (op === 'read') {
    const markers = await room.drillRead();
    return markers ? c.json({ markers }) : c.json({ error: 'real_room' }, 409);
  }
  return (await room.drillWipe()) ? c.json({ ok: true }) : c.json({ error: 'real_room' }, 409);
});
