export type ActivityKind = 'message.reaction' | 'friend.request' | 'friend.accepted' | 'login.request' | 'login.new' | 'admin.storage' | 'schedule.failed';
export type ActivityResolution = 'accepted' | 'declined' | 'blocked' | 'approved' | 'denied' | 'expired';

/** `username` is '' and `avatarId` null for a deleted account. */
export interface ActivityActor {
  userId: string;
  username: string;
  profileName: string;
  avatarId: string | null;
  isFriend: boolean;
}

export interface ReactionNotice {
  roomId: string;
  messageId: string;
  cursor: number;
  /** null removes every group on unsend. */
  change: import('./reactions').ReactionChange | null;
}

export interface ActivityData {
  roomId?: string;
  reactions?: { userId: string; emoji: string }[];
  deviceLabel?: string;
  method?: 'password' | 'admin_code';
  expiresAt?: number;
}

export interface ActivityItem {
  id: string;
  kind: ActivityKind;
  createdAt: number;
  actor: ActivityActor | null;
  refId: string | null;
  data: ActivityData;
  resolution: ActivityResolution | null;
  resolvedAt: number | null;
}

export interface ActivityPage {
  items: ActivityItem[];
  seenAt: number;
  unseen: number;
  hasMore: boolean;
}

/** A stored activity row, before actors are resolved from D1. */
export interface ActivityRow {
  id: string;
  kind: ActivityKind;
  actorUserId: string | null;
  refId: string | null;
  data: ActivityData;
  createdAt: number;
  resolution: ActivityResolution | null;
  resolvedAt: number | null;
}

export interface ActivityAddInput {
  kind: ActivityKind;
  actorUserId: string | null;
  refId: string | null;
  data?: ActivityData;
  createdAt?: number;
}
