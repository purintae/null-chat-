import { Hono } from 'hono';
import { checkOrigin } from './auth/origin';
import type { AppEnv } from './env';
import { authRoutes } from './http/auth';

export { ChatRoom } from './do/chatroom';
export { UserHub } from './do/userhub';

const app = new Hono<AppEnv>().basePath('/api');

app.use('*', checkOrigin);
app.get('/health', (c) => c.json({ ok: true }));
app.route('/', authRoutes);

export default app;
