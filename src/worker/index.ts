import { forwardRoutes } from './forward';
import { Hono } from 'hono';
import { serveBuildAsset } from './assets';
import { runDailyCleanup } from './cron';
import { checkOrigin } from './auth/origin';
import type { AppEnv, Env } from './env';
import { activityRoutes } from './http/activity';
import { adminRoutes } from './http/admin';
import { authRoutes } from './http/auth';
import { fileRoutes } from './http/files';
import { friendRoutes } from './http/friends';
import { loginRoutes } from './http/login';
import { pushRoutes } from './http/push';
import { restoreRoutes } from './http/restore';
import { roomRoutes } from './http/rooms';
import { scheduledRoutes } from './http/scheduled';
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
app.route('/', adminRoutes);
app.route('/', friendRoutes);
app.route('/', roomRoutes);
app.route('/', scheduledRoutes);
app.route('/', forwardRoutes);
app.route('/', fileRoutes);
app.route('/', activityRoutes);
app.route('/', pushRoutes);
// No session here: RESTORE_TOKEN is the key, and without it every /api/restore/* route is a 404.
app.route('/restore', restoreRoutes);

/** `/api/*` is the API; `/assets/*` (also worker-first) is the build's files, 404 when missing. */
export default {
  fetch(req, env, ctx) {
    if (new URL(req.url).pathname.startsWith('/assets/')) return serveBuildAsset(req, env.ASSETS);
    return app.fetch(req, env, ctx);
  },
  scheduled(_event, env, ctx) {
    ctx.waitUntil(
      runDailyCleanup(env, Date.now()).then(
        (report) => console.log(JSON.stringify({ event: 'daily-cleanup', ...report })),
        (err) => console.error(JSON.stringify({ event: 'daily-cleanup-failed', error: String(err) })),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
