/**
 * The server's clock, as this device sees it. A device clock can be minutes off, which would
 * shorten a login countdown, expire a request early, or skew "ใช้ล่าสุด". Countdowns, expiry
 * checks and recency read `serverNow()`. Calendar grouping ("วันนี้", date separators) stays on
 * the device clock because "today" is the user's own day.
 */

let offset = 0;
/** Round trip plus the sample's own resolution: how far off the best sample can be. Lower wins. */
let bestError = Infinity;

/**
 * Records one sample. `sentAt` is when the request left this device and `receivedAt` is when the
 * server's time came back (both device time). The server's time is taken to be the midpoint of
 * that round trip. `resolutionMs` is how coarse `serverNow` is: a `Date` header only has whole
 * seconds, so its caller passes 1000 and the sample must also beat a socket sample on that
 * extra error, not on round trip alone. Only the sample with the smallest error is kept.
 */
export function noteServerTime(serverNow: number, sentAt: number, receivedAt: number, resolutionMs = 0): void {
  const roundTrip = receivedAt - sentAt;
  if (roundTrip < 0) return;
  const error = roundTrip + resolutionMs;
  if (error >= bestError) return;
  bestError = error;
  offset = serverNow - (sentAt + receivedAt) / 2;
}

/** The server's time now. The device clock until a sample has arrived. */
export function serverNow(): number {
  return Date.now() + offset;
}

export function clockOffset(): number {
  return offset;
}

/** For tests: forget every sample. */
export function resetClock(): void {
  offset = 0;
  bestError = Infinity;
}
