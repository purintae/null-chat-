import type { ChatRoom } from './do/chatroom';
import type { UserHub } from './do/userhub';

export interface Env {
  DB: D1Database;
  USER_HUB: DurableObjectNamespace<UserHub>;
  CHAT_ROOM: DurableObjectNamespace<ChatRoom>;
  ENVIRONMENT: 'dev' | 'production';
}
