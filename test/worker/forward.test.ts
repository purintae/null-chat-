import { cleanForwards } from '../../src/worker/forward';
import { env, runInDurableObject } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { post, signup, del, openSocket, get } from './helpers';
import { befriend, upload, PNG, sendMsg, nextEvents } from './files-helpers';
import { FORWARDED, FORWARD_NOTE, WITH_NOTE } from '../../src/shared/forward';
import { storageUsed, deleteUserFiles } from '../../src/worker/files/service';

const room = (id: string) => env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(id));
async function setup() {
  const a = await signup('Alice'),
    b = await signup('Bob'),
    c = await signup('Carol');
  const source = await befriend(a, b),
    dest = await befriend(a, c);
  const id = crypto.randomUUID();
  const begin = (body = {}, cookie = a.cookie) =>
    post('/api/rooms/' + source + '/forward', { messageId: id, editedAt: null, text: 'original', note: 'note', ...body }, cookie);
  const send = (token: string, target = dest, cookie = a.cookie) =>
    post('/api/forward/' + token + '/' + target, {}, cookie).then((r) => r.json());
  return { a, b, c, source, dest, id, begin, send };
}

it('pins one version, validates both rooms, delivers one frame and commits once across concurrent retries', async () => {
  const { a, b, c, source, dest, id, begin, send } = await setup();
  await room(source).send(b.user.id, { id, text: 'original' });
  expect((await begin({}, c.cookie)).status).toBe(400);
  expect(await (await begin({ text: 'wrong' })).json()).toMatchObject({ status: 'changed' });
  await room(source).setCanSend(a.user.id, false);
  const { token } = await (await begin()).json<{ token: string }>();
  expect(token).toBeTruthy();
  expect(await send(token, source)).toMatchObject({ status: 'failed' });
  expect(await send(token, dest, c.cookie)).toMatchObject({ status: 'expired' });
  await room(source).unsend(b.user.id, id);
  const socket = await openSocket(c.cookie);
  expect(await Promise.all([send(token), send(token)])).toEqual([{ status: 'sent' }, { status: 'sent' }]);
  const frame = await nextEvents(socket);
  expect(frame.livePair).toBe(true);
  expect(frame.events).toHaveLength(2);
  const history = (await room(dest).history(c.user.id, { limit: 1 }))!;
  expect(history).toMatchObject([
    { text: 'original', flags: FORWARDED | WITH_NOTE, forwardedFrom: null },
    { text: 'note', flags: FORWARD_NOTE },
  ]);
  expect(await room(dest).edit(a.user.id, history[0]!.id, 'change')).toMatchObject({ ok: false });
  expect(await room(dest).edit(a.user.id, history[1]!.id, 'change')).toMatchObject({ ok: true });
  expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM forward_deliveries').first('n')).toBe(1);
  await del('/api/forward/' + token, a.cookie);
  expect(await send(token)).toMatchObject({ status: 'expired' });
  socket.ws.close();
});

it('forwards only the chosen picture without the album caption and keeps its bytes across unsend', async () => {
  const { a, b, c, source, dest, id, begin, send } = await setup();
  const first = await upload(b, source, PNG()),
    second = await upload(b, source, PNG(42));
  const socket = await openSocket(b.cookie);
  await sendMsg(socket, source, { id, text: 'original', attachmentIds: [first, second] });
  const { token } = await (await begin({ attachmentId: second, note: '' })).json<{ token: string }>();
  expect(await send(token)).toEqual({ status: 'sent' });
  expect(await storageUsed(env)).toBe(PNG().length + PNG(42).length);
  const [copy] = (await room(dest).history(c.user.id, {}))!;
  expect(copy!.text).toBeNull();
  expect(copy!.attachments).toHaveLength(1);
  const alias = copy!.attachments[0]!.id;
  expect(alias).not.toBe(second);
  await del('/api/forward/' + token, a.cookie);
  await room(source).unsend(b.user.id, id);
  expect((await get('/api/files/' + alias, b.cookie)).status).toBe(404);
  const result = await get('/api/files/' + alias, c.cookie);
  expect(result.status).toBe(200);
  expect(result.headers.get('cache-control')).toContain('no-store');
  await deleteUserFiles(env, b.user.id);
  expect((await get('/api/files/' + alias, c.cookie)).status).toBe(404);
  socket.ws.close();
});

it('charges once per destination, pauses over quota, and resets on the next window', async () => {
  const { a, b, source, dest, id, begin, send } = await setup();
  await room(source).send(b.user.id, { id, text: 'original' });
  const start = async () => (await (await begin()).json<{ token: string }>()).token;
  const first = await start(),
    second = await start();
  expect(await send(first)).toEqual({ status: 'sent' });
  const started = await env.DB.prepare('SELECT started FROM forward_windows WHERE owner=?').bind(a.user.id).first('started');
  await env.DB.batch(
    Array.from({ length: 59 }, () =>
      env.DB.prepare('INSERT INTO forward_deliveries(token,room,owner,charged,message,note,files) VALUES(?,?,?,?,?,?,?)').bind(
        crypto.randomUUID(),
        dest,
        a.user.id,
        started,
        'dummy',
        'dummy',
        '[]',
      ),
    ),
  );
  expect(await send(first)).toEqual({ status: 'sent' });
  expect(await send(second)).toMatchObject({ status: 'wait' });
  await env.DB.prepare('UPDATE forward_windows SET started=started-60001').run();
  expect(await send(second)).toEqual({ status: 'sent' });
});

it('rejects cross-message file selection and never sends a note alone on account deletion', async () => {
  const { a, b, c, source, dest, id, begin, send } = await setup();
  const file = await upload(b, source, PNG());
  const s = await openSocket(b.cookie);
  await sendMsg(s, source, { id, text: 'original', attachmentIds: [file] });
  expect(await (await begin({ attachmentId: 'other' })).json()).toEqual({ status: 'missing' });
  const { token } = await (await begin()).json<{ token: string }>();
  await deleteUserFiles(env, b.user.id);
  expect(await send(token)).toEqual({ status: 'missing' });
  expect(await room(dest).history(c.user.id, {})).toHaveLength(0);
  await del('/api/forward/' + token, a.cookie);
  s.ws.close();
});

it('sweeps abandoned pins, retains committed aliases after a lost ACK and releases storage on final unsend', async () => {
  const { a, b, c, source, dest, id, begin, send } = await setup();
  const file = await upload(b, source, PNG());
  const s = await openSocket(b.cookie);
  await sendMsg(s, source, { id, text: 'original', attachmentIds: [file] });
  const { token } = await (await begin()).json<{ token: string }>();
  await room(source).unsend(b.user.id, id);
  expect(await send(token)).toEqual({ status: 'sent' });
  await env.DB.prepare('UPDATE forward_deliveries SET settled=0 WHERE token=?').bind(token).run();
  const receipt = '/api/forward/' + token + '/' + dest;
  expect(await (await get(receipt, a.cookie)).json()).toEqual({ sent: true });
  expect(await (await get(receipt, b.cookie)).json()).toEqual({ sent: false });
  await cleanForwards(env, Date.now() + 86_401_000);
  expect(await send(token)).toEqual({ status: 'expired' });
  expect(
    await env.DB.prepare("SELECT count(*) FROM attachments WHERE purpose='pin' AND deleted_at IS NULL").first('count(*)'),
  ).toBe(0);
  const [copy] = (await room(dest).history(c.user.id, {}))!;
  const alias = copy!.attachments[0]!.id;
  expect((await get('/api/files/' + alias, c.cookie)).status).toBe(200);
  await room(dest).unsend(a.user.id, copy!.id);
  await expect.poll(async () => await storageUsed(env)).toBe(0);
  s.ws.close();
});

it('drops a previous URL preview and rejects a source unsent before snapshot creation', async () => {
  const { b, c, source, dest, id, begin, send } = await setup();
  await room(source).send(b.user.id, { id, text: 'original' });
  const text = 'https://example.com/new';
  await runInDurableObject(room(source), async (_, state) => {
    state.storage.sql.exec(
      'UPDATE messages SET text=?, link_preview=? WHERE id=?',
      text,
      JSON.stringify({ url: 'https://example.com/old', title: 'obsolete', image: null }),
      id,
    );
  });
  const { token } = await (await begin({ text, note: '' })).json<{ token: string }>();
  expect(await send(token)).toEqual({ status: 'sent' });
  expect(await room(dest).history(c.user.id, {})).toMatchObject([{ text, linkPreview: null }]);
  await room(source).unsend(b.user.id, id);
  expect(await (await begin({ text })).json()).toEqual({ status: 'deleted' });
});

it('rolls back both the message and event when writing the second bubble fails', async () => {
  const { a, c, dest } = await setup();
  const id = crypto.randomUUID();
  const payload = { text: 'copy', attachments: [], linkPreview: null, note: 'note' };
  // Collide the note's primary key after the first INSERT and event have executed.
  await runInDurableObject(room(dest), async (target, state) => {
    const count = () => state.storage.sql.exec('SELECT COUNT(*) AS n FROM events').one().n;
    const before = count();
    await expect(target.forward(a.user.id, id, id, payload)).rejects.toThrow(/UNIQUE/);
    expect(count()).toBe(before);
  });
  expect(await room(dest).history(c.user.id, {})).toHaveLength(0);
  expect(await room(dest).forward(a.user.id, id, crypto.randomUUID(), payload)).toBe(true);
  expect(await room(dest).history(c.user.id, {})).toHaveLength(2);
});

it('keeps the matching title and link when only the preview picture is unavailable', async () => {
  const { b, c, source, dest, id, begin, send } = await setup();
  const text = 'https://example.com/keep';
  await room(source).send(b.user.id, { id, text: 'original' });
  await runInDurableObject(room(source), async (_, state) => {
    state.storage.sql.exec(
      'UPDATE messages SET text=?,link_preview=? WHERE id=?',
      text,
      JSON.stringify({
        url: text,
        title: 'Keep me',
        description: 'Details',
        siteName: null,
        image: { id: crypto.randomUUID(), width: 10, height: 10 },
      }),
      id,
    );
  });
  const { token } = await (await begin({ text, note: '' })).json<{ token: string }>();
  expect(await send(token)).toEqual({ status: 'sent' });
  expect(await room(dest).history(c.user.id, {})).toMatchObject([
    { text, linkPreview: { url: text, title: 'Keep me', description: 'Details', image: null } },
  ]);
});
