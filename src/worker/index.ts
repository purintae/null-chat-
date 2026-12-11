import { Hono } from 'hono';
import { checkOrigin } from './auth/origin';
import type { AppEnv } from './env';
import { authRoutes } from './http/auth';
import { loginRoutes } from './http/login';
import { sessionRoutes } from './http/sessions';
import { socketRoutes } from './http/socket';

export { ChatRoom } from './do/chatroom';
export { UserHub } from './do/userhub';

const app = new Hono<AppEnv>().basePath('/api');

app.use('*', checkOrigin);
app.get('/health', (c) => c.json({ ok: true }));
app.route('/', authRoutes);
app.route('/', loginRoutes);
app.route('/', socketRoutes);
app.route('/', sessionRoutes);

export default app;
