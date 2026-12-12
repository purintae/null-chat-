import { describe, expect, it } from 'vitest';
import { isPushEndpointAllowed, onScreen, pushTargets, type DeviceState } from '../../src/worker/push/rules';
import { activityPush, messagePush, testPush } from '../../src/worker/push/payload';
import type { ActivityRow } from '../../src/shared/activity';
import type { Message } from '../../src/shared/protocol';

const now = 1_800_000_000_000;
const dev = (sessionId: string, visible: boolean, roomId: string | null, beatAt: number): DeviceState => ({
  sessionId,
  visible,
  roomId,
  beatAt,
});
const subs = (...ids: string[]) => ids.map((id) => ({ sessionId: id, endpoint: `e-${id}` }));

describe('pushTargets', () => {
  it('no push to anyone when one device has the room on screen', () => {
    expect(pushTargets([dev('s1', true, 'r1', now)], subs('s1', 's2'), 'r1', now)).toEqual([]);
  });
  it('pushes to devices off screen when the room is open nowhere', () => {
    expect(pushTargets([dev('s1', true, 'r2', now)], subs('s1', 's2'), 'r1', now)).toEqual(['e-s2']);
  });
  it('a visible device whose heartbeat is 61 s old counts as off screen', () => {
    expect(pushTargets([dev('s1', true, 'r1', now - 61_000)], subs('s1'), 'r1', now)).toEqual(['e-s1']);
  });
  it('a heartbeat exactly 60 s old still counts as on screen', () => {
    expect(onScreen(dev('s1', true, 'r1', now - 60_000), now)).toBe(true);
    expect(onScreen(dev('s1', true, 'r1', now - 60_001), now)).toBe(false);
  });
  it('a hidden device never counts as on screen, even on that room', () => {
    expect(pushTargets([dev('s1', false, 'r1', now)], subs('s1'), 'r1', now)).toEqual(['e-s1']);
  });
  it('with no room (activity) a device on the chat list does not suppress everything', () => {
    // s1 is on screen at the chat list (roomId null); s2 is off screen.
    expect(pushTargets([dev('s1', true, null, now)], subs('s1', 's2'), null, now)).toEqual(['e-s2']);
  });
  it('with no room, a stale or hidden device still gets the push', () => {
    expect(pushTargets([dev('s1', true, null, now - 61_000), dev('s2', false, null, now)], subs('s1', 's2'), null, now)).toEqual([
      'e-s1',
      'e-s2',
    ]);
  });
  it('with no devices at all, every subscription is a target', () => {
    expect(pushTargets([], subs('s1', 's2'), 'r1', now)).toEqual(['e-s1', 'e-s2']);
  });
});

describe('isPushEndpointAllowed', () => {
  it.each([
    'https://web.push.apple.com/abc',
    'https://push.apple.com/abc',
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://wns2-par02p.notify.windows.com/w/?token=x',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
  ])('accepts %s', (u) => expect(isPushEndpointAllowed(u)).toBe(true));
  it.each([
    'https://127.0.0.1/x',
    'http://fcm.googleapis.com/x',
    'https://evilpush.apple.com.attacker.io/x',
    'https://xpush.apple.com/x',
    'https://push.apple.com@attacker.io/x',
    'https://user:pw@fcm.googleapis.com/x',
    'https://attacker.io/fcm.googleapis.com',
    'not a url',
    '',
  ])('rejects %s', (u) => expect(isPushEndpointAllowed(u)).toBe(false));
});

const message = (over: Partial<Message> = {}): Message => ({
  id: 'm1',
  roomId: 'r1',
  seq: 1,
  senderId: 'u1',
  type: 'text',
  text: 'hello',
  entities: [],
  attachmentIds: [], attachments: [],
  replyToId: null,
  forwardedFrom: null,
  threadId: null,
  flags: 0,
  linkPreview: null,
  createdAt: 1,
  editedAt: null,
  deletedAt: null,
  ...over,
});

describe('payloads', () => {
  it('a message push keeps the brief shape: relative navigate, tag = room, top-level app_badge', () => {
    expect(messagePush('Alice', message(), 3)).toEqual({
      web_push: 8030,
      notification: { title: 'Alice', body: 'hello', navigate: '/r/r1', tag: 'r1' },
      app_badge: 3,
      data: { kind: 'message.created', roomId: 'r1', messageId: 'm1' },
    });
  });
  it('cuts the body at 120 characters', () => {
    const p = messagePush('A', message({ text: 'ก'.repeat(500) }), 1);
    expect(Array.from(p.notification.body)).toHaveLength(120);
  });
  const row = (over: Partial<ActivityRow>): ActivityRow => ({
    id: 'a1',
    kind: 'friend.request',
    actorUserId: 'u2',
    refId: 'u2',
    data: {},
    createdAt: 1,
    resolution: null,
    resolvedAt: null,
    ...over,
  });
  it('activity pushes, and login.new never', () => {
    expect(activityPush(row({}), 'Bob', 2)).toMatchObject({
      notification: { title: 'Bob ขอเป็นเพื่อน', navigate: '/activity' },
      app_badge: 2,
      data: { kind: 'friend.request' },
    });
    expect(activityPush(row({ kind: 'friend.accepted' }), 'Bob', 0)!.notification.title).toBe('Bob รับคำขอเป็นเพื่อนแล้ว');
    expect(activityPush(row({ kind: 'login.request', data: { deviceLabel: 'iPhone · Safari' } }), null, 0)).toMatchObject({
      notification: { title: 'iPhone · Safari ขอเข้าบัญชีของคุณ', tag: 'login', navigate: '/activity' },
    });
    expect(activityPush(row({ kind: 'admin.storage' }), null, 0)!.notification.navigate).toBe('/more/admin');
    expect(activityPush(row({ kind: 'login.new' }), null, 0)).toBeNull();
    expect(activityPush(row({}), null, 0)).toBeNull();
  });
  it('the test push', () => {
    expect(testPush(4).notification.title).toBe('ทดสอบการแจ้งเตือน');
  });
});
