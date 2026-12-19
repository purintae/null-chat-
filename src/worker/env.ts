import type { Me } from '../shared/types';
import type { ChatRoom } from './do/chatroom';
import type { UserHub } from './do/userhub';

export interface Env {
  /** The static assets (the client build); index.html for any other path (SPA fallback). */
  ASSETS: Fetcher;
  DB: D1Database;
  /** Uploaded files (R2). Every read and write goes through the Worker. */
  FILES: R2Bucket;
  USER_HUB: DurableObjectNamespace<UserHub>;
  CHAT_ROOM: DurableObjectNamespace<ChatRoom>;
  ENVIRONMENT: 'dev' | 'production';
  /** VAPID application server public key (raw uncompressed P-256 point, base64url). A plain var. */
  VAPID_PUBLIC_KEY: string;
  /** VAPID private key as a JWK string. A secret: set it with `wrangler secret put`. */
  VAPID_PRIVATE_JWK: string;
  /** VAPID `sub` claim, a contact URL. */
  VAPID_SUBJECT: string;
  /** Optional overrides of the storage caps in bytes (src/shared/limits.ts has the defaults). Only dev sets them. */
  FORWARD_PER_MINUTE?: string;
  STORAGE_WARN_BYTES?: string;
  STORAGE_BLOCK_BYTES?: string;
  /**
   * Token for the restore routes (`/api/restore/*`). A secret set only for a drill or a real restore,
   * then deleted; while it is unset every restore route answers 404.
   */
  RESTORE_TOKEN?: string;
}

/** Hono generics shared by every route and middleware. */
export interface AppEnv {
  Bindings: Env;
  Variables: { user: Me; sessionId: string };
}
