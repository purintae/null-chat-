/** The signed-in user as the API returns it. */
export interface Me {
  id: string;
  username: string;
  profileName: string;
  isAdmin: boolean;
  hasPassword: boolean;
}

/** Another user as shown in friend lists and direct rooms. */
export interface Peer {
  userId: string;
  username: string;
  profileName: string;
  online: boolean;
  roomId: string | null;
}
