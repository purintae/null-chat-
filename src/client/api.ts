import type { StartForward, StartResult, ForwardResult } from '@/shared/forward';
import type { ReactionState } from '@/shared/reactions';
import type { ActivityPage } from '@/shared/activity';
import type { AttachmentKind } from '@/shared/files';
import type { Message, RoomPins, RoomSummary, ScheduledMessage, SearchResult } from '@/shared/protocol';
import type { Me, Peer } from '@/shared/types';
import { noteServerTime } from './clock';

export class ApiError extends Error {
  constructor(
    public status: number,
    public error?: string,
    /** The answer's whole body, for the few refusals that carry more than a word (409 on a pin). */
    public data?: unknown,
  ) {
    super(error ?? `http_${status}`);
    this.name = 'ApiError';
  }
}

/** A `Blob` body goes as it is, typed by its own type; anything else is sent as JSON. */
async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const sentAt = Date.now();
  const raw = body instanceof Blob;
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    ...(signal && { signal }),
    headers: body === undefined ? undefined : { 'content-type': raw ? body.type || 'application/octet-stream' : 'application/json' },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  if (method === 'GET' && path === '/me') noteDateHeader(res, sentAt);
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    const err = data && typeof data === 'object' ? (data as { error?: unknown }).error : undefined;
    throw new ApiError(res.status, typeof err === 'string' ? err : undefined, data);
  }
  return data as T;
}

/**
 * The `Date` header has whole seconds only, so the true time is somewhere in [date, date + 1 s):
 * the sample is taken at the middle and counted as 1 s coarse, so it never beats a socket sample
 * on a shorter round trip alone.
 */
function noteDateHeader(res: Response, sentAt: number): void {
  const date = Date.parse(res.headers.get('date') ?? '');
  if (Number.isFinite(date)) noteServerTime(date + 500, sentAt, Date.now(), 1000);
}

const get = <T>(p: string) => call<T>('GET', p);
const post = <T>(p: string, b?: unknown) => call<T>('POST', p, b ?? {});
const patch = <T>(p: string, b: unknown) => call<T>('PATCH', p, b);
const del = <T>(p: string) => call<T>('DELETE', p);
const enc = encodeURIComponent;

const scheduledCall = (method: string, roomId: string, path = '', body?: unknown) =>
  call<{ items: ScheduledMessage[] }>(method, `/rooms/${enc(roomId)}/scheduled${path}`, body, AbortSignal.timeout(10_000));

export interface SessionInfo {
  id: string;
  deviceLabel: string;
  lastSeenAt: number;
  current: boolean;
}
export interface FriendLists {
  friends: Peer[];
  incoming: Peer[];
  outgoing: Peer[];
  blocked: Peer[];
}
export type LoginPoll = { status: 'pending' | 'denied' | 'expired' | 'approved' };
export interface AdminUser {
  id: string;
  username: string;
  profileName: string;
  avatarId: string | null;
  disabledAt: number | null;
}
/** One of the first four, or none for the latest messages. With `from` and `aroundId` a 404 is final; 503: not now. */
export interface HistoryQuery {
  before?: number;
  around?: number;
  /** Onwards from this seq, the message itself included. */
  from?: number;
  /** Half before the message with this id, half from it onwards. */
  aroundId?: string;
  limit?: number;
}

export interface CreateAttachmentBody {
  kind: AttachmentKind;
  mime: string;
  size: number;
  name?: string;
  width?: number;
  height?: number;
  durationMs?: number;
  placeholder?: string;
  hasThumb: boolean;
}

export const api = {
  startForward: (room: string, body: StartForward, signal: AbortSignal) =>
    call<StartResult>('POST', `/rooms/${enc(room)}/forward`, body, signal),
  forwardReceipt: (token: string, room: string) => get<{ sent: boolean }>(`/forward/${enc(token)}/${enc(room)}`),
  forward: (token: string, room: string) => post<ForwardResult>(`/forward/${enc(token)}/${enc(room)}`),
  closeForward: (token: string) => del<null>(`/forward/${enc(token)}`),
  signup: (profileName: string) => post<{ user: Me }>('/signup', { profileName }),
  me: () => get<{ user: Me }>('/me'),
  updateProfile: (profileName: string) => patch<{ user: Me }>('/me', { profileName }),
  logout: () => post<{ ok: true }>('/logout'),
  /** 204 No Content: resolves with nothing. */
  setPassword: (password: string, logoutOthers: boolean) => post<null>('/me/password', { password, logoutOthers }),
  /** My profile photo: the image itself is the body (JPEG, PNG or WebP, at most 1 MB). Replaces the one I had. */
  setAvatar: (blob: Blob) => call<{ avatarId: string }>('PUT', '/me/avatar', blob),
  /** No profile photo. 204 No Content, also when there was none. */
  deleteAvatar: async (): Promise<void> => {
    await del<unknown>('/me/avatar');
  },

  loginPassword: (username: string, password: string) => post<{ user: Me }>('/login/password', { username, password }),
  requestLogin: (username: string) =>
    post<{ requestId: string; pollSecret: string; expiresAt: number }>('/login/request', { username }),
  pollLogin: (requestId: string, secret: string) =>
    get<LoginPoll>(`/login/request/${enc(requestId)}?secret=${enc(secret)}`),
  loginCode: (username: string, code: string) => post<{ user: Me }>('/login/code', { username, code }),

  sessions: () => get<SessionInfo[]>('/sessions'),
  revokeSession: (id: string) => del<unknown>(`/sessions/${enc(id)}`),

  friends: () => get<FriendLists>('/friends'),
  requestFriend: (username: string) => post<unknown>('/friends/requests', { username }),
  acceptFriend: (userId: string) => post<unknown>(`/friends/${enc(userId)}/accept`),
  declineFriend: (userId: string) => post<unknown>(`/friends/${enc(userId)}/decline`),
  blockUser: (userId: string) => post<unknown>(`/friends/${enc(userId)}/block`),
  unblockUser: (userId: string) => del<unknown>(`/friends/${enc(userId)}/block`),
  removeFriend: (userId: string) => del<unknown>(`/friends/${enc(userId)}`),

  async rooms(): Promise<(RoomSummary | { id: string; unavailable: true })[]> {
    const { rooms, memberRoomIds } = await get<{ rooms: RoomSummary[]; memberRoomIds: string[] }>('/rooms?membership=1');
    // A legacy response without membership must never authorize local deletion.
    if (!Array.isArray(rooms) || !Array.isArray(memberRoomIds)) throw new Error('missing_membership');
    const members = new Set(memberRoomIds);
    const live = rooms.filter(r => members.delete(r.id));
    return [...live, ...Array.from(members, id => ({ id, unavailable: true as const }))];
  },
  reactions: (roomId: string, id: string, change?: {emoji: string; active: boolean}) =>
    call<ReactionState>(change ? 'POST' : 'GET', `/rooms/${enc(roomId)}/messages/${enc(id)}/reactions`, change, AbortSignal.timeout(10000)),
  /** A room's pins; both writes answer with the pins as they are after them. */
  pins: (roomId: string) => call<RoomPins>('GET', `/rooms/${enc(roomId)}/pins`, undefined, AbortSignal.timeout(10_000)),
  /** 409 `full` (its body has the pins) when there are three and `replace` is not one of them. */
  pin: (roomId: string, id: string, replace?: string) =>
    call<RoomPins>('PUT', `/rooms/${enc(roomId)}/pins/${enc(id)}`, { replace }, AbortSignal.timeout(10_000)),
  unpin: (roomId: string, id: string) => call<RoomPins>('DELETE', `/rooms/${enc(roomId)}/pins/${enc(id)}`, undefined, AbortSignal.timeout(10_000)),
  /** My messages waiting in a room; every write answers with that list as it is after it. */
  scheduled: (roomId: string) => scheduledCall('GET', roomId),
  schedule: (roomId: string, id: string, body: { text: string; sendAt: number; replyToId?: string }) =>
    scheduledCall('PUT', roomId, `/${enc(id)}`, body),
  reschedule: (roomId: string, id: string, body: { text?: string; sendAt?: number }) => scheduledCall('PATCH', roomId, `/${enc(id)}`, body),
  cancelScheduled: (roomId: string, id: string) => scheduledCall('DELETE', roomId, `/${enc(id)}`),
  sendScheduled: (roomId: string, id: string) => scheduledCall('POST', roomId, `/${enc(id)}/send`, {}),
  sentTexts: (roomId: string, ids: string[]) => post<Message[]>(`/rooms/${enc(roomId)}/sent-texts`, { ids }),
  /** My notifications for one room (spec 6.4). 204 No Content: resolves with nothing. */
  setRoomNotify: (roomId: string, notify: RoomSummary['notify']) => patch<null>(`/rooms/${enc(roomId)}/notify`, { notify }),
  history: (roomId: string, q: HistoryQuery = {}, signal?: AbortSignal) => {
    const p = new URLSearchParams();
    for (const k of ['before', 'around', 'from', 'aroundId', 'limit'] as const) if (q[k] !== undefined) p.set(k, String(q[k]));
    const qs = p.toString();
    return call<Message[]>('GET', `/rooms/${enc(roomId)}/messages${qs ? `?${qs}` : ''}`, undefined, signal);
  },
  /** At most LOOKUP_MAX messages by id; those the room does not have are left out. */
  lookup: (roomId: string, ids: string[]) =>
    call<Message[]>('POST', `/rooms/${enc(roomId)}/messages/lookup`, { ids }, AbortSignal.timeout(10_000)),
  /** A page of the room's messages with every word of `q`, newest first; `before` is the seq of the last one already here. */
  search: (roomId: string, q: string, before: number | undefined, signal: AbortSignal) =>
    call<SearchResult>('POST', `/rooms/${enc(roomId)}/search`, { q, before }, signal),

  /** Reserves space for one file and returns its id; the bytes follow in `PUT /attachments/:id/blob` (files/upload.ts). */
  createAttachment: (roomId: string, body: CreateAttachmentBody) => post<{ id: string }>(`/rooms/${enc(roomId)}/attachments`, body),

  /** The activity list (spec 9), newest first; an older page from the last item's time and id. */
  activity: (before?: number, beforeId?: string) => {
    const p = new URLSearchParams();
    if (before !== undefined) p.set('before', String(before));
    if (before !== undefined && beforeId !== undefined) p.set('beforeId', beforeId);
    const qs = p.toString();
    return get<ActivityPage>(`/activity${qs ? `?${qs}` : ''}`);
  },
  /** Seen up to `at` (an item's server time); the marker only moves forward. 204: resolves with nothing. */
  activitySeen: (at: number) => post<null>('/activity/seen', { at }),

  /** Web Push (spec 7.5): the server's public key, then this browser's subscription. 204: resolves with nothing. */
  pushConfig: () => get<{ publicKey: string }>('/push/config'),
  putPushSubscription: (sub: { endpoint: string; keys: { p256dh: string; auth: string } }) => call<null>('PUT', '/push/subscription', sub),
  deletePushSubscription: (endpoint: string) => call<null>('DELETE', '/push/subscription', { endpoint }),
  /** A test push to this session's own subscription (5 per 10 minutes). 202: resolves with nothing. */
  pushTest: () => post<null>('/push/test'),

  adminLoginCode: (username: string) => post<{ code: string; expiresAt: number }>('/admin/login-codes', { username }),
  adminLookup: (username: string) =>
    get<AdminUser>(`/admin/users/by-username/${enc(username)}`),
  /** File storage used and its two limits, in bytes (admin only). */
  adminStorage: () => get<{ usedBytes: number; warnBytes: number; blockBytes: number }>('/admin/storage'),
  adminDisableUser: (id: string) => post<unknown>(`/admin/users/${enc(id)}/disable`),
  adminDeleteUser: (id: string) => del<unknown>(`/admin/users/${enc(id)}`),
};
