import { expect, it } from 'vitest';
import { applyReaction, type ReactionChange } from '@/shared/reactions';
import { fitPills, projectReactions, QUICK_REACTIONS, recentEmoji } from '@/client/lib/reactions';
import { applyEvents, emptyRoom, loadInitial, mergeMessages, reconcileReactions } from '@/client/store';
import type { Message, RoomEvent } from '@/shared/protocol';

const message: Message = {
  id: 'm', roomId: 'r', seq: 1, senderId: 'peer', type: 'text', text: 'Hello', entities: [],
  attachmentIds: [], attachments: [], replyToId: null, forwardedFrom: null, threadId: null,
  flags: 0, linkPreview: null, createdAt: 1, editedAt: null, deletedAt: null,
};
const add = (emoji: string, actor = 'me', active = true): ReactionChange => ({ emoji, actor, at: 2, active });
const event = (cursor: number, change: ReactionChange): RoomEvent => ({ kind: 'message.reaction', id: 'm', cursor, change });
const intent = (change: ReactionChange) => ({ ...change, room: 'r', id: 'm' });

it('keeps the first group position until its final member leaves, then appends on re-add', () => {
  const changes = [add('👍'), add('😂', 'third'), add('👍', 'peer'), add('👍', 'me', false), add('👍', 'peer', false), add('👍')];
  const room = mergeMessages(emptyRoom(), [message]);
  const first = applyEvents(room, changes.slice(0,4).map((c,i) => event(i+1,c)));
  expect(first.messages.get('m')!.reactions!.items.map(r => r.emoji)).toEqual(['👍','😂']);
  const last = applyEvents(first, changes.slice(4).map((c,i) => event(i+5,c)));
  expect(last.messages.get('m')!.reactions!.items.map(r => r.emoji)).toEqual(['😂','👍']);
});

it('applies deltas that beat history, ignoring stale history, HTTP acknowledgments and replays', () => {
  const changes = [event(3, add('😂')), event(4, add('🔥'))];
  const old = applyReaction(undefined, add('👍'), 2);
  const first = mergeMessages(applyEvents(loadInitial(emptyRoom(), { cursor: 2, messages: [] }), changes), [{ ...message, reactions: old }]);
  const next = mergeMessages(applyEvents(first, changes), [message]);
  expect(reconcileReactions(next, 'm', old)).toBe(next);
  expect(next.messages.get('m')!.reactions!.items.map(r => r.emoji)).toEqual(['🔥']);
});

it('can roll back one intent without touching other optimistic writes or confirmed cache', () => {
  const states = { r: loadInitial(emptyRoom(), { cursor: 1, messages: [message] }) };
  const pending = [intent(add('👍')), intent(add('🔥'))];
  const display = projectReactions(states, pending);
  expect(display.r!.messages.get('m')!.reactions!.items).toMatchObject([{emoji:'🔥'}]);
  expect(states.r.messages.get('m')!.reactions).toBeUndefined();
  const confirmed = applyEvents(states.r, [event(2,add('🔥')), event(3,add('🔥','peer'))]);
  const remaining = projectReactions({ r: confirmed }, pending.slice(1));
  expect(remaining.r!.messages.get('m')!.reactions!.items.map(r => r.emoji)).toEqual(['🔥','🔥']);
  const deleted = applyEvents(confirmed, [{kind:'message.deleted', id:'m', cursor:4, deletedAt:4}]);
  expect(projectReactions({ r: deleted }, pending).r!.messages.get('m')!.reactions).toBeUndefined();
});

it('reserves space for overflow only when needed, including a second digit', () => {
  const more = (n: number) => n > 9 ? 50 : 38;
  expect(fitPills(122,[38,38,38],4,more)).toBe(3);
  expect(fitPills(121,[38,38,38],4,more)).toBe(1);
  expect(fitPills(122,Array(12).fill(38),4,more)).toBe(1);
});

it('keeps quick choices fixed and recents per account', () => {
  recentEmoji('a','🔥');
  recentEmoji('a','👩🏽‍💻');
  expect(recentEmoji('a','🔥')).toEqual(['🔥','👩🏽‍💻']);
  expect(recentEmoji('b')).toEqual([]);
  expect(QUICK_REACTIONS).toEqual(['👍','❤️','😂','🔥','😢','🙏']);
});

it('ignores a stale removal and preserves the previous reaction when a replacement fails', () => {
  const old = applyReaction(undefined, add('👍'), 1);
  const next = applyReaction(old, add('❤️'), 2);
  expect(applyReaction(next, add('👍','me',false), 3).items).toEqual(next.items);
  const states = { r: loadInitial(emptyRoom(), {cursor:1, messages:[{...message,reactions:old}]}) };
  expect(projectReactions(states, [intent(add('🔥'))]).r!.messages.get('m')!.reactions!.items).toMatchObject([{emoji:'🔥'}]);
  expect(projectReactions(states, []).r.messages.get('m')!.reactions).toEqual(old);
});
