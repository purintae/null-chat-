import { Hono } from 'hono';
import type { Env } from './env';

export { ChatRoom } from './do/chatroom';
export { UserHub } from './do/userhub';

const app = new Hono<{ Bindings: Env }>().basePath('/api');

app.get('/health', (c) => c.json({ ok: true }));

export default app;
