import { usernameFromInput } from '@/shared/names';
import type { RoomSummary } from '@/shared/protocol';
import type { Peer } from '@/shared/types';
import { ApiError, type FriendLists } from '../api';

/** By name as people read it (Thai rules order Latin too), then username so equal names keep one order. */
export function sortPeople(people: readonly Peer[]): Peer[] {
  return [...people].sort((a, b) => a.profileName.localeCompare(b.profileName, 'th') || a.username.localeCompare(b.username));
}

/**
 * The friends tab's search (spec 6.4): on this device, by name or username, any case. A leading
 * "@" is how people write a username, so it is dropped for the username match.
 */
export function filterPeople(people: readonly Peer[], query: string): readonly Peer[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return people;
  const handle = usernameFromInput(query);
  return people.filter((p) => p.profileName.toLocaleLowerCase().includes(needle) || (handle !== '' && p.username.includes(handle)));
}

/** Direct rooms by the peer's user id. */
export function roomsByPeer(rooms: readonly RoomSummary[] | null): Map<string, RoomSummary> {
  const out = new Map<string, RoomSummary>();
  for (const r of rooms ?? []) if (r.kind === 'direct' && r.peer) out.set(r.peer.userId, r);
  return out;
}

/**
 * Who is online, by user id, as a friends list shows it (one source for every dot): the peer of
 * their direct room (the rooms list is refreshed with presence), under the live `online` frames that
 * came since that list. Someone in neither falls back to what the friend list says.
 */
export function presenceByUser(rooms: readonly RoomSummary[] | null, live: Readonly<Record<string, boolean>>): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [userId, room] of roomsByPeer(rooms)) out[userId] = room.peer!.online;
  return { ...out, ...live };
}

/** The same entries (keys and values) in both. */
export function sameEntries<T>(a: Readonly<Record<string, T>>, b: Readonly<Record<string, T>>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && Object.is(a[k], b[k]));
}

/**
 * The person a friend page (`/u/:userId`) shows, from what this device already has: the direct
 * room first (the rooms list is refreshed with presence, and is how a closed room's peer is known),
 * then the friend lists. Never asks the server about a user id, so the page can't probe accounts.
 */
export function findPerson(userId: string, rooms: readonly RoomSummary[] | null, lists: FriendLists | null): { peer: Peer; room: RoomSummary | undefined } | null {
  const room = roomsByPeer(rooms).get(userId);
  if (room?.peer) return { peer: room.peer, room };
  for (const list of [lists?.friends, lists?.blocked, lists?.outgoing, lists?.incoming]) {
    const peer = list?.find((p) => p.userId === userId);
    if (peer) return { peer, room: undefined };
  }
  return null;
}

/**
 * Where I stand with someone, for their page's actions (spec 6.4):
 * - `friend`: the room is open.
 * - `blocked`: I blocked them.
 * - `closed`: not friends, for whatever reason. It reads the same when they removed me and when
 *   they blocked me, so the page never tells me I was blocked (the server never says so either).
 * - `deleted`: the account is gone (a deleted user has no username).
 */
export type Standing = 'friend' | 'blocked' | 'closed' | 'deleted';

export function standingOf(peer: Peer, room: Pick<RoomSummary, 'canSend' | 'blockedByMe'> | undefined, lists: FriendLists | null): Standing {
  if (peer.username === '') return 'deleted';
  if (room) return room.canSend ? 'friend' : room.blockedByMe ? 'blocked' : 'closed';
  if (lists?.blocked.some((p) => p.userId === peer.userId)) return 'blocked';
  if (lists?.friends.some((p) => p.userId === peer.userId)) return 'friend';
  return 'closed';
}

export type FriendAction = 'remove' | 'block' | 'unblock' | 'request';

/**
 * The rows under the mute switch, in order. A closed room offers only "ส่งคำขออีกครั้ง": no
 * "บล็อก", because a block on someone who already blocked me changes nothing on the server (it
 * keeps their block and says so to no one), so the page would stay as it was where an unfriended
 * peer's page turns to "ยกเลิกการบล็อก", and that difference would tell me I was blocked.
 * A block I made offers only its undo; a deleted account offers nothing.
 */
export function friendActions(standing: Standing): FriendAction[] {
  switch (standing) {
    case 'friend':
      return ['remove', 'block'];
    case 'closed':
      return ['request'];
    case 'blocked':
      return ['unblock'];
    case 'deleted':
      return [];
  }
}

/**
 * A friend request's answer is the same "sent" whether or not the account exists (spec 6.3), so
 * nobody can probe usernames. Only a request that never got an answer (offline, rate limited,
 * a server error) is an error.
 */
export function requestLooksSent(err: unknown): boolean {
  return err instanceof ApiError && err.status !== 429 && err.status < 500;
}

/**
 * The `/add/:username` request the shell sends (spec 6.3): `sent` for any answer the server gave
 * (`requestLooksSent`, so it reads the same whether or not the account exists or blocked me);
 * `failed` with the error and a retry that sends the same request again when no answer came.
 */
export async function sendAddLinkRequest(
  request: () => Promise<unknown>,
  on: { sent(): void; failed(err: unknown, retry: () => Promise<void>): void },
): Promise<void> {
  const attempt = async (): Promise<void> => {
    try {
      await request();
    } catch (err) {
      if (!requestLooksSent(err)) {
        on.failed(err, attempt);
        return;
      }
    }
    on.sent();
  };
  await attempt();
}

/** The first word of a profile name: how a sentence names someone (Figma 05: "บล็อกแล้ว Mint จะ…"). */
export function firstName(profileName: string): string {
  return profileName.trim().split(/\s+/)[0] ?? '';
}

/** What a screen reader says for a friend row: name, username, then "ออนไลน์" (the avatar's dot). */
export function friendRowLabel(peer: Pick<Peer, 'profileName' | 'username'>, online: boolean): string {
  return [peer.profileName, peer.username, online ? 'ออนไลน์' : ''].filter((part) => part !== '').join(', ');
}
