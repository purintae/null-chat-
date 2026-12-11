/** The signed-in user as the API returns it. */
export interface Me {
  id: string;
  username: string;
  profileName: string;
  isAdmin: boolean;
  hasPassword: boolean;
}
