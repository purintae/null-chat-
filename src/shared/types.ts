/** The signed-in user as the API returns it. */
export interface Me {
  id: string;
  username: string;
  profileName: string;
  isAdmin: boolean;
  hasPassword: boolean;
  /** My profile photo (`/api/files/:id`), null when I have none. */
  avatarId: string | null;
}

/** Another user as shown in friend lists and direct rooms. */
export interface Peer {
  userId: string;
  username: string;
  profileName: string;
  /** Their profile photo (`/api/files/:id`), null when they have none. */
  avatarId: string | null;
  online: boolean;
  roomId: string | null;
}
