/**
 * The Cmd/Ctrl+K quick switcher's rows and search (desktop spec 7.2). One group, the chats: every
 * friend has a room from the moment a request is accepted, so a friend is found through their room.
 */
export type SwitchEntry = {
  roomId: string;
  /** The other side's name, as the chats list shows it. */
  name: string;
  username: string;
  hasMessages: boolean;
  /** The row's second line: the chats list's last-message line. */
  preview?: string;
  avatarId?: string | null;
};

/** A string as the search compares it: NFC (a typed Thai or accented word in either form), lower case in Thai rules. */
function fold(s: string): string {
  return s.normalize('NFC').toLocaleLowerCase('th');
}

/**
 * The rooms whose name or username holds the query, in the order given (the chats list's, sortRooms).
 * Closed rooms (blocked, no longer friends) are kept: they can still be opened and read. Names and
 * usernames only, never message text (searching messages is plan 3). An empty query gives every room.
 */
export function matchRooms<T extends SwitchEntry>(entries: T[], query: string): T[] {
  const needle = fold(query.trim());
  if (needle === '') return entries;
  return entries.filter((e) => fold(e.name).includes(needle) || fold(e.username).includes(needle));
}
