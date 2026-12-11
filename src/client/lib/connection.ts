import type { SocketStatus } from '../socket';

export type ConnBanner = 'offline' | 'failed' | 'connecting' | null;

/** One banner at a time: offline, then failed, then "connecting" once the socket has been down for 1 s. */
export function connBanner(i: { online: boolean; status: SocketStatus; failed: boolean; notOpenForMs: number }): ConnBanner {
  if (!i.online) return 'offline';
  if (i.failed) return 'failed';
  if (i.status !== 'open' && i.notOpenForMs >= 1000) return 'connecting';
  return null;
}
