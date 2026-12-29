/** Every screen the navigator can show, and its URL (spec 5.2). Pure: no DOM access. */
export type Tab = 'friends' | 'chats' | 'activity' | 'more';
export type MorePage = 'profile' | 'password' | 'devices' | 'blocked' | 'admin' | 'notifications';
export type Route =
  | { name: 'tab'; tab: Tab }
  /** `scheduled`: arrived at to see what waits to be sent. Not in the URL, so a reload does not ask again. */
  | { name: 'room'; roomId: string; messageId?: string; scheduled?: true }
  /** A picture or video of the room full screen: stacked over the room, which stays under it (Task 16). */
  | { name: 'viewer'; roomId: string; attachmentId: string }
  /** The friend picker behind the chats tab's + ("แชทใหม่"). */
  | { name: 'newChat' }
  | { name: 'friend'; userId: string }
  | { name: 'addFriend'; prefill?: string; focus?: boolean; pending?: boolean }
  | { name: 'more'; page: MorePage }
  | { name: 'install' }
  | { name: 'addLink'; username: string }
  | { name: 'signin' }
  | { name: 'signinWait' };

export const TAB_PATH: Record<Tab, string> = { friends: '/friends', chats: '/', activity: '/activity', more: '/more' };

const MORE_PAGES: Record<MorePage, true> = { profile: true, password: true, devices: true, blocked: true, admin: true, notifications: true };
const isMorePage = (p: string): p is MorePage => Object.hasOwn(MORE_PAGES, p);

/** URL path → route. Unknown or malformed paths (bad percent-encoding included) open the chats tab. */
export function parsePath(pathname: string): Route {
  let parts: string[];
  try {
    // Split before decoding so an encoded "/" (%2F) stays inside its segment.
    parts = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return { name: 'tab', tab: 'chats' };
  }
  const [a, b, c, d] = parts;
  if (parts.length === 1) {
    if (a === 'friends' || a === 'activity' || a === 'more') return { name: 'tab', tab: a };
    if (a === 'install') return { name: 'install' };
    if (a === 'new') return { name: 'newChat' };
    if (a === 'signin') return { name: 'signin' };
  } else if (parts.length === 2) {
    if (a === 'r') return { name: 'room', roomId: b };
    if (a === 'u') return { name: 'friend', userId: b };
    if (a === 'add') return { name: 'addLink', username: b };
    if (a === 'friends' && b === 'add') return { name: 'addFriend' };
    if (a === 'more' && isMorePage(b)) return { name: 'more', page: b };
    if (a === 'signin' && b === 'wait') return { name: 'signinWait' };
  } else if (parts.length === 3 && a === 'r' && c === 'scheduled') {
    return { name: 'room', roomId: b!, scheduled: true };
  } else if (parts.length === 4 && a === 'r' && c === 'v') {
    return { name: 'viewer', roomId: b!, attachmentId: d! };
  }
  return { name: 'tab', tab: 'chats' };
}

/** Route → URL path, with dynamic segments percent-encoded. */
export function toPath(r: Route): string {
  const seg = encodeURIComponent;
  switch (r.name) {
    case 'tab':
      return TAB_PATH[r.tab];
    case 'room':
      return `/r/${seg(r.roomId)}`;
    case 'viewer':
      return `/r/${seg(r.roomId)}/v/${seg(r.attachmentId)}`;
    case 'newChat':
      return '/new';
    case 'friend':
      return `/u/${seg(r.userId)}`;
    case 'addFriend':
      return '/friends/add';
    case 'more':
      return `/more/${r.page}`;
    case 'install':
      return '/install';
    case 'addLink':
      return `/add/${seg(r.username)}`;
    case 'signin':
      return '/signin';
    case 'signinWait':
      return '/signin/wait';
  }
}
