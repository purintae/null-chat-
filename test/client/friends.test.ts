import { describe, expect, it, vi } from 'vitest';
import { ApiError, type FriendLists } from '@/client/api';
import {
  filterPeople,
  findPerson,
  firstName,
  friendActions,
  friendRowLabel,
  presenceByUser,
  requestLooksSent,
  roomsByPeer,
  sameEntries,
  sendAddLinkRequest,
  sortPeople,
  standingOf,
} from '@/client/lib/friends';
import type { RoomSummary } from '@/shared/protocol';
import type { Peer } from '@/shared/types';

const peer = (userId: string, profileName: string, username: string, over: Partial<Peer> = {}): Peer => ({
  userId, username, profileName, avatarId: null, online: false, roomId: null, ...over,
});
const room = (id: string, p: Peer | null, over: Partial<RoomSummary> = {}): RoomSummary => ({
  id, kind: 'direct', peer: p, lastCursor: 0, lastMessage: null, unread: 0, canSend: true, notify: 'all', blockedByMe: false, members: [],
  ...over,
});
const lists = (over: Partial<FriendLists> = {}): FriendLists => ({ friends: [], incoming: [], outgoing: [], blocked: [], ...over });

const mint = peer('u1', 'Mint Chanida', 'mint-k3x9pq');
const ploy = peer('u2', 'Ploy Sirin', 'ploy-a8d3fz');
const pim = peer('u3', 'pim narin', 'pim-x7k2mn');

describe('sortPeople', () => {
  it('orders by name, any case, and leaves the input alone', () => {
    const input = [ploy, pim, mint];
    expect(sortPeople(input).map((p) => p.userId)).toEqual(['u1', 'u3', 'u2']);
    expect(input[0]).toBe(ploy);
  });
  it('equal names keep one order by username', () => {
    const a = peer('a', 'Ton', 'ton-bbbbbb');
    const b = peer('b', 'Ton', 'ton-aaaaaa');
    expect(sortPeople([a, b]).map((p) => p.userId)).toEqual(['b', 'a']);
  });
});

describe('filterPeople (friends tab search)', () => {
  const all = [mint, ploy, pim];
  it('an empty or blank query keeps everyone', () => {
    expect(filterPeople(all, '')).toBe(all);
    expect(filterPeople(all, '   ')).toBe(all);
  });
  it('matches the name in any case, anywhere in it', () => {
    expect(filterPeople(all, 'CHAN').map((p) => p.userId)).toEqual(['u1']);
    expect(filterPeople(all, 'Narin').map((p) => p.userId)).toEqual(['u3']);
  });
  it('matches the username, with or without a leading @', () => {
    expect(filterPeople(all, 'a8d3').map((p) => p.userId)).toEqual(['u2']);
    expect(filterPeople(all, '@ploy-a8').map((p) => p.userId)).toEqual(['u2']);
    expect(filterPeople(all, ' MINT-K3 ').map((p) => p.userId)).toEqual(['u1']);
  });
  it('finds existing friends from a pasted invite before offering a request', () => {
    expect(filterPeople(all, 'https://example.test/add/MINT-k3x9pq?from=test')).toEqual([mint]);
    expect(filterPeople(all, 'https://example.test/add/')).toEqual([]);
  });
  it('a lone "@" matches no username (and no name without one)', () => expect(filterPeople(all, '@')).toEqual([]));
  it('nothing found is an empty list', () => expect(filterPeople(all, 'zz')).toEqual([]));
});

describe('roomsByPeer / findPerson', () => {
  const rooms = [room('r1', mint), room('g', null, { kind: 'group' }), room('r2', { ...ploy, profileName: 'Ploy (room)' })];
  it('indexes direct rooms by the peer', () => {
    const map = roomsByPeer(rooms);
    expect(map.get('u1')?.id).toBe('r1');
    expect(map.size).toBe(2);
    expect(roomsByPeer(null).size).toBe(0);
  });
  it('prefers the room, then the friend lists, and never invents anyone', () => {
    expect(findPerson('u2', rooms, lists({ friends: [ploy] }))).toEqual({ peer: rooms[2]!.peer, room: rooms[2] });
    expect(findPerson('u3', rooms, lists({ blocked: [pim] }))).toEqual({ peer: pim, room: undefined });
    expect(findPerson('u3', null, lists({ outgoing: [pim] }))?.peer).toBe(pim);
    expect(findPerson('u3', rooms, null)).toBeNull();
    expect(findPerson('nobody', rooms, lists({ friends: [ploy] }))).toBeNull();
  });
});

describe('presenceByUser / sameEntries (the friends list\'s dots)', () => {
  it('the direct room\'s peer, under the live frames since the list; nobody else is invented', () => {
    const rooms = [room('r1', { ...mint, online: true }), room('g', null, { kind: 'group' }), room('r2', ploy)];
    expect(presenceByUser(rooms, {})).toEqual({ u1: true, u2: false });
    expect(presenceByUser(rooms, { u1: false, u3: true })).toEqual({ u1: false, u2: false, u3: true });
    expect(presenceByUser(null, {})).toEqual({});
  });
  it('compares entries, not objects', () => {
    expect(sameEntries({ u1: true, u2: false }, { u2: false, u1: true })).toBe(true);
    expect(sameEntries({ u1: true }, { u1: false })).toBe(false);
    expect(sameEntries({ u1: true }, { u1: true, u2: false })).toBe(false);
    expect(sameEntries({ u1: false }, { u2: false })).toBe(false);
    expect(sameEntries({}, {})).toBe(true);
  });
});

describe('standingOf / friendActions (closed rooms)', () => {
  it('an open room is a friend: remove and block', () => {
    expect(standingOf(mint, room('r', mint), null)).toBe('friend');
    expect(friendActions('friend')).toEqual(['remove', 'block']);
  });
  it('a room I blocked offers only unblock', () => {
    expect(standingOf(mint, room('r', mint, { canSend: false, blockedByMe: true }), null)).toBe('blocked');
    expect(friendActions('blocked')).toEqual(['unblock']);
  });
  it('any other closed room (unfriended, or blocked by them: the summary looks the same) only asks again', () => {
    expect(standingOf(mint, room('r', mint, { canSend: false, blockedByMe: false }), lists())).toBe('closed');
    // No "บล็อก": pressed on someone who blocked me it would change nothing, unlike on someone who unfriended me.
    expect(friendActions('closed')).toEqual(['request']);
  });
  it('a deleted account (no username) has no actions, room or not', () => {
    const gone = peer('u9', '', '');
    expect(standingOf(gone, room('r', gone, { canSend: false }), null)).toBe('deleted');
    expect(standingOf(gone, undefined, null)).toBe('deleted');
    expect(friendActions('deleted')).toEqual([]);
  });
  it('without a room the lists decide', () => {
    expect(standingOf(pim, undefined, lists({ blocked: [pim] }))).toBe('blocked');
    expect(standingOf(pim, undefined, lists({ friends: [pim] }))).toBe('friend');
    expect(standingOf(pim, undefined, lists({ outgoing: [pim] }))).toBe('closed');
    expect(standingOf(pim, undefined, null)).toBe('closed');
  });
  it('the room wins over a list that has not caught up yet', () =>
    expect(standingOf(mint, room('r', mint, { canSend: false }), lists({ friends: [mint] }))).toBe('closed'));
});

describe('requestLooksSent (no username probing)', () => {
  it('any answer from the server reads as sent: unknown user, bad body, not found, signed out', () => {
    for (const status of [400, 401, 403, 404, 409]) expect(requestLooksSent(new ApiError(status))).toBe(true);
  });
  it('no answer at all is an error: rate limited, server error, offline', () => {
    expect(requestLooksSent(new ApiError(429))).toBe(false);
    expect(requestLooksSent(new ApiError(500))).toBe(false);
    expect(requestLooksSent(new ApiError(503))).toBe(false);
    expect(requestLooksSent(new TypeError('Failed to fetch'))).toBe(false);
  });
});

describe('sendAddLinkRequest (the /add/ link, sent by the shell)', () => {
  const run = async (outcome: () => Promise<unknown>) => {
    const sent = vi.fn();
    const failed = vi.fn();
    await sendAddLinkRequest(outcome, { sent, failed });
    return { sent, failed };
  };

  it('says "sent" for any answer the server gave, the same whether or not the account exists or blocked me', async () => {
    for (const out of [() => Promise.resolve(null), () => Promise.reject(new ApiError(404)), () => Promise.reject(new ApiError(403)), () => Promise.reject(new ApiError(400))]) {
      const r = await run(out);
      expect(r.sent).toHaveBeenCalledTimes(1);
      expect(r.failed).not.toHaveBeenCalled();
    }
  });

  it('says it failed, with a retry that sends the same request again, when no answer came', async () => {
    for (const err of [new TypeError('Failed to fetch'), new ApiError(500), new ApiError(503), new ApiError(429)]) {
      let calls = 0;
      const request = () => (++calls === 1 ? Promise.reject(err) : Promise.resolve(null));
      const sent = vi.fn();
      const failed = vi.fn();
      await sendAddLinkRequest(request, { sent, failed });
      expect(sent).not.toHaveBeenCalled();
      expect(failed).toHaveBeenCalledTimes(1);
      const [given, retry] = failed.mock.calls[0]!;
      expect(given).toBe(err);
      await retry();
      expect(calls).toBe(2);
      expect(sent).toHaveBeenCalledTimes(1);
    }
  });
});

describe('friendRowLabel / firstName', () => {
  it('reads the name before the online dot', () => {
    expect(friendRowLabel(mint, true)).toBe('Mint Chanida, mint-k3x9pq, ออนไลน์');
    expect(friendRowLabel(mint, false)).toBe('Mint Chanida, mint-k3x9pq');
  });
  it('the first word of a name', () => {
    expect(firstName('Mint Chanida')).toBe('Mint');
    expect(firstName('  Jean  ')).toBe('Jean');
    expect(firstName('')).toBe('');
  });
});
