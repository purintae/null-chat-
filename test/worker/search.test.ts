import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { expect, it, vi } from 'vitest';
import { FORWARD_NOTE, FORWARDED, WITH_NOTE } from '../../src/shared/forward';
import type { SearchResult } from '../../src/shared/protocol';
import { matches, searchWords } from '../../src/shared/search';
import { searchQuery } from '../../src/worker/do/search';
import { SEARCH_CASES } from '../shared/searchCases';
import { befriend } from './files-helpers';
import { del, get, ORIGIN, post, signup } from './helpers';

const uuid = () => crypto.randomUUID();

/** A room of two people, `a` and `b`; `say` sends a message and gives its id. */
async function fixture() {
  const roomId = uuid();
  const [a, b] = [uuid(), uuid()];
  const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
  await room.init(roomId, [a, b].map((userId) => ({ userId, role: 'member' as const })));
  const say = async (who: string, text: string) => {
    const id = uuid();
    const res = await room.send(who, { id, text });
    if (!res.ok) throw new Error(res.reason);
    return id;
  };
  return { roomId, room, a, b, say };
}
type Room = Awaited<ReturnType<typeof fixture>>['room'];

interface Row {
  id?: string;
  sender: string;
  type?: string;
  text?: string | null;
  attachments?: unknown[];
  flags?: number;
  linkPreview?: unknown;
}

/** Writes rows as they are stored, for the shapes that sending alone can not make. */
const insert = (room: Room, rows: Row[]) =>
  runInDurableObject(room, (_, state) => {
    let seq = Number(state.storage.sql.exec('SELECT COALESCE(MAX(seq), 0) AS top FROM messages').one().top);
    for (const r of rows) {
      state.storage.sql.exec(
        `INSERT INTO messages (id, seq, sender_id, type, text, attachments, flags, link_preview, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        r.id ?? uuid(),
        ++seq,
        r.sender,
        r.type ?? 'text',
        r.text ?? null,
        JSON.stringify(r.attachments ?? []),
        r.flags ?? 0,
        r.linkPreview ? JSON.stringify(r.linkPreview) : null,
      );
    }
  });

const find = async (room: Room, who: string, q: string, present: string[], before?: number): Promise<SearchResult> =>
  room.search(who, searchWords(q)!, { present, ...(before === undefined ? {} : { before }) });
const idsOf = (r: SearchResult) => r.messages.map((m) => m.id);

it('searchWords: trims, splits, folds, drops repeats, refuses short and long', () => {
  expect(searchWords(' Prod  prod ไป ')).toEqual(['prod', 'ไป']);
  expect(searchWords('ก')).toBeNull();
  expect(searchWords('   ')).toBeNull();
  expect(searchWords('a'.repeat(101))).toBeNull();
  expect(searchWords(`  ${'a'.repeat(100)}  `)).toEqual(['a'.repeat(100)]);
  expect(searchWords('รถ')).toEqual(['รถ']);
});

it('every shared case matches the same way in SQL', async () => {
  const { room, a, b } = await fixture();
  for (const { name, message, q, hit } of SEARCH_CASES) {
    await runInDurableObject(room, (_, state) => void state.storage.sql.exec('DELETE FROM messages'));
    await insert(room, [{ sender: a, text: message.text, attachments: message.attachments, linkPreview: message.linkPreview }]);
    const label = `${name}: ${q}`;
    expect((await find(room, a, q, [a, b])).messages.length, label).toBe(hit ? 1 : 0);
    expect(matches(message, searchWords(q)!), label).toBe(hit);
  }
});

it('the most words a query can hold still runs', async () => {
  const { room, a, b } = await fixture();
  // 50 different one-letter words in 99 characters.
  const letters = Array.from({ length: 50 }, (_, i) => String.fromCharCode(0x4e00 + i));
  await insert(room, [{ sender: a, text: letters.join('') }]);
  expect((await find(room, a, letters.join(' '), [a, b], 1000)).messages).toHaveLength(1);
});

it('newest first, 50 at a time, no repeats and no gaps', async () => {
  const { room, a, b, say } = await fixture();
  const sent: string[] = [];
  for (let i = 0; i < 120; i++) {
    sent.push(await say(a, `ประชุม ${i}`));
    if (i % 10 === 0) {
      await say(a, 'อื่น');
      await room.mark(b, 'read', Number.MAX_SAFE_INTEGER);
    }
  }
  const pages: SearchResult[] = [];
  let before: number | undefined;
  do {
    const page = await find(room, a, 'ประชุม', [a, b], before);
    pages.push(page);
    before = page.messages.at(-1)!.seq;
  } while (pages.at(-1)!.more && pages.length < 5);
  expect(pages.map((p) => [p.messages.length, p.more])).toEqual([[50, true], [50, true], [20, false]]);
  expect(pages.flatMap(idsOf)).toEqual([...sent].reverse());
  const seqs = pages.flatMap((p) => p.messages.map((m) => m.seq));
  expect(seqs.some((s, i) => i > 0 && seqs[i - 1]! - s > 1)).toBe(true);
});

it('unsent and system messages never come back; an edit is searched as it reads now', async () => {
  const { room, a, b, say } = await fixture();
  const gone = await say(a, 'ความลับ');
  const edited = await say(a, 'นัดวันจันทร์');
  await room.unsend(a, gone);
  await room.edit(a, edited, 'นัดวันศุกร์');
  await insert(room, [{ sender: a, type: 'system', text: 'ความลับ วันจันทร์' }]);
  expect(idsOf(await find(room, a, 'ความลับ', [a, b]))).toEqual([]);
  expect(idsOf(await find(room, a, 'จันทร์', [a, b]))).toEqual([]);
  expect((await find(room, a, 'ศุกร์', [a, b])).messages).toMatchObject([{ id: edited, text: 'นัดวันศุกร์' }]);
});

it("a deleted account's direct file names are skipped, its words and forwarded files are not", async () => {
  const { room, a, b } = await fixture();
  const file = { kind: 'file', name: 'สัญญา.pdf' };
  const [direct, forwarded, noted, words] = [uuid(), uuid(), uuid(), uuid()];
  await insert(room, [
    { id: direct, sender: b, type: 'attachment', attachments: [file] },
    { id: forwarded, sender: b, type: 'attachment', attachments: [file], flags: FORWARDED },
    { id: noted, sender: b, type: 'attachment', attachments: [file], flags: FORWARDED | WITH_NOTE },
    { id: words, sender: b, text: 'ส่งสัญญาแล้ว', flags: FORWARD_NOTE },
  ]);
  expect(idsOf(await find(room, a, 'สัญญา', [a]))).toEqual([words, noted, forwarded]);
  expect(idsOf(await find(room, a, 'สัญญา', [a, b]))).toEqual([words, noted, forwarded, direct]);
});

it('a miss reads each message once and writes nothing', async () => {
  const { room, a, b } = await fixture();
  await insert(
    room,
    Array.from({ length: 300 }, (_, i) => ({
      sender: i % 2 ? a : b,
      text: `ข้อความ ${i}`,
      attachments: i % 10 === 0 ? [{ kind: 'file', name: `doc-${i}.pdf` }] : [],
    })),
  );
  const cost = await runInDurableObject(room, (_, state) => {
    const { sql, params } = searchQuery(['ไม่มีคำนี้'], { gone: [b] });
    const cursor = state.storage.sql.exec(sql, ...params);
    expect(cursor.toArray()).toEqual([]);
    return { read: cursor.rowsRead, written: cursor.rowsWritten };
  });
  // Every message is looked at, and each file once more at most.
  expect(cost.read).toBeGreaterThanOrEqual(300);
  expect(cost.read).toBeLessThanOrEqual(330);
  expect(cost.written).toBe(0);
});

/** Two friends and one message from `bo` in their room. */
async function friends() {
  const ann = await signup('Ann');
  const bo = await signup('Bo');
  const roomId = await befriend(ann, bo);
  const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
  const id = uuid();
  const res = await room.send(bo.user.id, { id, text: 'ประชุมพรุ่งนี้' });
  if (!res.ok) throw new Error(res.reason);
  return { ann, bo, roomId, room, id, path: `/api/rooms/${roomId}/search` };
}
const raw = (path: string, body: string, cookie: string) =>
  SELF.fetch(`${ORIGIN}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: cookie }, body });
/** A room D1 lists `userId` in but whose object was never set up, so it can not answer. */
async function brokenRoom(userId: string): Promise<string> {
  const roomId = uuid();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO rooms (id, kind, created_at) VALUES (?, 'direct', 0)").bind(roomId),
    env.DB.prepare("INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'member', 0)").bind(roomId, userId),
  ]);
  return `/api/rooms/${roomId}/search`;
}

it('HTTP: result shape, no-store, POST only', async () => {
  const { ann, id, path } = await friends();
  const res = await post(path, { q: 'ประชุม' }, ann.cookie);
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  const body = await res.json<SearchResult>();
  expect(body).toMatchObject({ messages: [{ id, text: 'ประชุมพรุ่งนี้' }], more: false });
  expect(Object.keys(body).sort()).toEqual(['messages', 'more']);
  expect(await (await post(path, { q: 'ประชุม', before: body.messages[0]!.seq }, ann.cookie)).json()).toEqual({ messages: [], more: false });
  expect((await get(path, ann.cookie)).status).toBe(404);
});

it('HTTP: strangers 404, bad input 400, a room that fails 503', async () => {
  const { ann, path } = await friends();
  const eve = await signup('Eve');
  const stranger = await post(path, { q: 'ประชุม' }, eve.cookie);
  const nowhere = await post(`/api/rooms/${uuid()}/search`, { q: 'ประชุม' }, eve.cookie);
  expect([stranger.status, nowhere.status]).toEqual([404, 404]);
  expect(await stranger.text()).toBe(await nowhere.text());

  const bad = [{ q: 5 }, { q: 'ก' }, { q: 'a'.repeat(101) }, { q: 'ประชุม', before: -1 }, { q: 'ประชุม', before: '3' }, { q: 'ประชุม', before: 1.5 }, {}]
    .map((b) => JSON.stringify(b))
    .concat('{', 'null');
  for (const body of bad) {
    const res = await raw(path, body, ann.cookie);
    expect([res.status, await res.json()], body).toEqual([400, { error: 'invalid' }]);
  }

  const res = await post(await brokenRoom(ann.user.id), { q: 'ประชุม' }, ann.cookie);
  expect([res.status, await res.json()]).toEqual([503, { error: 'unavailable' }]);
});

it('a closed room is searched as before', async () => {
  const { ann, bo, room, path } = await friends();
  const file = uuid();
  const sent = await room.send(bo.user.id, {
    id: file,
    text: '',
    attachments: [{ id: uuid(), kind: 'file', mime: 'application/pdf', size: 1, name: 'ประชุม.pdf', width: null, height: null, durationMs: null, placeholder: null, hasThumb: false }],
  });
  expect(sent.ok).toBe(true);
  const found = async () => {
    const res = await post(path, { q: 'ประชุม' }, ann.cookie);
    expect(res.status).toBe(200);
    return (await res.json<SearchResult>()).messages.length;
  };
  expect((await del(`/api/friends/${bo.user.id}`, ann.cookie)).ok).toBe(true);
  expect(await found()).toBe(2);
  expect((await post(`/api/friends/${bo.user.id}/block`, {}, ann.cookie)).ok).toBe(true);
  expect(await found()).toBe(2);
  const admin = await signup('Admin');
  await env.DB.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(admin.user.id).run();
  expect((await del(`/api/admin/users/${bo.user.id}`, admin.cookie)).status).toBe(204);
  // The deleted account's own file name goes; its words stay.
  expect(await found()).toBe(1);
});

/** What was logged, with all that is in it: as text an object is only "[object Object]", and an error its message. */
const written = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : (JSON.stringify(value, (_, v: unknown) => (v instanceof Error ? { ...v, name: v.name, message: v.message, stack: v.stack, cause: v.cause } : v)) ?? String(value));

it('the query is never logged', async () => {
  const { ann, path } = await friends();
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k));
  try {
    expect((await post(path, { q: 'ประชุม' }, ann.cookie)).status).toBe(200);
    expect((await post(await brokenRoom(ann.user.id), { q: 'ประชุม' }, ann.cookie)).status).toBe(503);
    const logged = spies.flatMap((s) => s.mock.calls).map((args) => args.map(written).join(' '));
    expect(logged.filter((line) => line.includes('ประชุม'))).toEqual([]);
  } finally {
    spies.forEach((s) => s.mockRestore());
  }
});
