// What the service worker receives. The titles and bodies are drafts until Jean checks the wording.
import type { ActivityRow } from '../../shared/activity';
import type { Message } from '../../shared/protocol';

export interface PushPayload {
  web_push: 8030;
  notification: { title: string; body: string; navigate: string; tag: string };
  app_badge: number;
  data: { kind: string; roomId?: string; messageId?: string };
}

const BODY_CHARS = 120;

const preview = (text: string): string => {
  const chars = Array.from(text);
  return chars.length > BODY_CHARS ? chars.slice(0, BODY_CHARS).join('') : text;
};

export function messagePush(sender: string, msg: Message, unreadBadge: number): PushPayload {
  const body = msg.text !== null && msg.text !== '' ? preview(msg.text) : 'ส่งไฟล์';
  return {
    web_push: 8030,
    notification: { title: sender, body, navigate: `/r/${msg.roomId}`, tag: msg.roomId },
    app_badge: unreadBadge,
    data: { kind: 'message.created', roomId: msg.roomId, messageId: msg.id },
  };
}

/** Null for a kind that never pushes (`login.new`) or when the person it names is gone. */
export function activityPush(row: ActivityRow, actorName: string | null, badge: number): PushPayload | null {
  const make = (title: string, body: string, navigate: string, tag: string): PushPayload => ({
    web_push: 8030,
    notification: { title, body, navigate, tag },
    app_badge: badge,
    data: { kind: row.kind },
  });
  switch (row.kind) {
    case 'friend.request':
      return actorName === null ? null : make(`${actorName} ขอเป็นเพื่อน`, '', '/activity', `friend-request:${row.refId ?? row.id}`);
    case 'friend.accepted':
      return actorName === null ? null : make(`${actorName} รับคำขอเป็นเพื่อนแล้ว`, '', '/activity', `friend-accepted:${row.refId ?? row.id}`);
    case 'login.request':
      return make(
        `${row.data.deviceLabel ?? 'อุปกรณ์ใหม่'} ขอเข้าบัญชีของคุณ`,
        'เปิดแอปเพื่ออนุญาตหรือปฏิเสธภายใน 5 นาที',
        '/activity',
        'login',
      );
    case 'admin.storage':
      return make('พื้นที่ไฟล์ใช้ไป 8 GB แล้ว', '', '/more/admin', 'storage');
    default:
      return null;
  }
}

export function testPush(badge: number): PushPayload {
  return {
    web_push: 8030,
    notification: {
      title: 'ทดสอบการแจ้งเตือน',
      body: 'ถ้าเห็นข้อความนี้ แจ้งเตือนใช้ได้แล้ว',
      navigate: '/',
      tag: 'test',
    },
    app_badge: badge,
    data: { kind: 'test' },
  };
}
