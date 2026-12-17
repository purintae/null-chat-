import type { Route } from './nav/routes';
import { lazyPage } from './lazyPage';
import { preloadWayIn } from './wayIn';

/**
 * The signed-in pages that are not on the first screen, each its own chunk: the start bundle holds the
 * shell, the chats list and the friends and more tab roots. Once the shell is up they are all fetched
 * at idle (`preloadPages`), so a page opened after that renders at once; a page opened before its code
 * is in shows the shell's page fallback meanwhile.
 */
export const Room = lazyPage(() => import('./screens/Room').then((m) => m.Room));
export const FriendPage = lazyPage(() => import('./screens/FriendPage').then((m) => m.FriendPage));
export const AddFriend = lazyPage(() => import('./screens/AddFriend').then((m) => m.AddFriend));
export const LogoutSheet = lazyPage(() => import('./components/LogoutSheet').then((m) => m.LogoutSheet));
export const FriendSheets = lazyPage(() => import('./components/FriendSheets').then((m) => m.FriendSheets));
export const FriendPicker = lazyPage(() => import('./components/FriendPicker').then((m) => m.FriendPicker));
/** The activity tab's root. */
export const Activity = lazyPage(() => import('./screens/Activity').then((m) => m.Activity));
export const Profile = lazyPage(() => import('./screens/more/Profile').then((m) => m.Profile));
export const Password = lazyPage(() => import('./screens/more/Password').then((m) => m.Password));
export const Devices = lazyPage(() => import('./screens/more/Devices').then((m) => m.Devices));
export const Blocked = lazyPage(() => import('./screens/more/Blocked').then((m) => m.Blocked));
export const Notifications = lazyPage(() => import('./screens/more/Notifications').then((m) => m.Notifications));
export const Admin = lazyPage(() => import('./screens/more/Admin').then((m) => m.Admin));

const ALL = [Room, FriendPage, AddFriend, FriendSheets, LogoutSheet, FriendPicker, Activity, Profile, Password, Devices, Blocked, Notifications, Admin];

/** Fetches every page (and the install guide, in the way-in chunk). */
export function preloadPages(): void {
  for (const page of ALL) void page.preload();
  preloadWayIn();
}

/**
 * Fetches the page a URL opens on at once, alongside the start's `/api/me` (a notification opens its
 * room), instead of after it. Nothing for the tab roots in the start bundle.
 */
export function preloadRoute(route: Route): void {
  const page = pageOf(route);
  if (page) void page.preload();
  else if (route.name === 'install') preloadWayIn();
}

function pageOf(route: Route) {
  switch (route.name) {
    case 'room':
    case 'viewer':
      return Room;
    case 'friend':
      return FriendPage;
    case 'addFriend':
      return AddFriend;
    case 'newChat':
      return FriendPicker;
    case 'tab':
      return route.tab === 'activity' ? Activity : null;
    case 'more':
      return { profile: Profile, password: Password, devices: Devices, blocked: Blocked, notifications: Notifications, admin: Admin }[route.page];
    default:
      return null;
  }
}
