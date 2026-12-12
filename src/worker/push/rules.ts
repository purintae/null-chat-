// Pure delivery rules for Web Push (spec 7.5). No I/O, so they are cheap to test.
import { PRESENCE_STALE_MS } from '../../shared/limits';

export interface DeviceState {
  sessionId: string;
  visible: boolean;
  roomId: string | null;
  beatAt: number;
}

/** On screen means visible and heard from recently: a suspended iOS PWA may look connected but is silent. */
export function onScreen(d: DeviceState, now: number): boolean {
  return d.visible && now - d.beatAt <= PRESENCE_STALE_MS;
}

/**
 * Endpoints that should get a push. With a room: nobody when any device has that room on screen
 * (the person sees it); otherwise every subscription whose session is not on screen (an on-screen
 * device on another room already gets the event over its socket). Without a room (activity), a
 * device on the chat list has `roomId` null too, so nothing is suppressed as a whole: only
 * subscriptions of on-screen sessions are skipped.
 */
export function pushTargets(
  devices: readonly DeviceState[],
  subs: readonly { sessionId: string; endpoint: string }[],
  roomId: string | null,
  now: number,
): string[] {
  const live = devices.filter((d) => onScreen(d, now));
  if (roomId !== null && live.some((d) => d.roomId === roomId)) return [];
  const screenSessions = new Set(live.map((d) => d.sessionId));
  return subs.filter((s) => !screenSessions.has(s.sessionId)).map((s) => s.endpoint);
}

/** Hosts of the push services browsers use; an endpoint is accepted only on one of them. */
const PUSH_HOST_SUFFIXES = ['push.apple.com', 'fcm.googleapis.com', 'notify.windows.com', 'push.services.mozilla.com'];
const ENDPOINT_MAX = 2048;

/** `https:` only, and the host is one of the push services or a subdomain of it (a dot boundary, never a bare suffix). */
export function isPushEndpointAllowed(endpoint: string): boolean {
  if (endpoint.length > ENDPOINT_MAX) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return false;
  return PUSH_HOST_SUFFIXES.some((s) => url.hostname === s || url.hostname.endsWith(`.${s}`));
}
