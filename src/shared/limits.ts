/** PBKDF2-SHA256 iterations. Chosen from the CPU spike: docs/superpowers/spikes/2026-12-cpu-pbkdf2.md */
export const PBKDF2_ITERATIONS = 100_000;

/** Profile display name: max length after trimming and collapsing whitespace. */
export const PROFILE_NAME_MAX = 40;
/** Username base (derived from the profile name) max length. */
export const USERNAME_BASE_MAX = 20;
/** Random suffix length appended to a username base. */
export const USERNAME_SUFFIX_LENGTH = 6;

/** Signup attempts allowed per client IP per window. */
export const SIGNUP_PER_IP = { limit: 5, windowSec: 3600 } as const;

/** Password login attempts allowed per normalized username per window. */
export const PASSWORD_PER_USERNAME = { limit: 10, windowSec: 900 } as const;
/** Password login attempts allowed per client IP per window. */
export const PASSWORD_PER_IP = { limit: 30, windowSec: 900 } as const;
/** Minimum password length. */
export const PASSWORD_MIN_LENGTH = 8;
/** Longest password accepted anywhere (checked before any rate-limit write). */
export const PASSWORD_MAX_LENGTH = 256;
/** Longest username accepted as input, after trimming (checked before any rate-limit write). */
export const USERNAME_INPUT_MAX = 64;

/** New-device login requests per normalized username per window (known or not). */
export const LOGIN_REQUEST_PER_USERNAME = { limit: 3, windowSec: 600 } as const;
/** New-device login requests per client IP per window. */
export const LOGIN_REQUEST_PER_IP = { limit: 10, windowSec: 600 } as const;
/** Admin login-code redemption attempts per client IP per window. */
export const LOGIN_CODE_PER_IP = { limit: 10, windowSec: 900 } as const;
/** How long a new-device login request waits for approval. */
export const LOGIN_REQUEST_TTL_MS = 5 * 60 * 1000;
/** How long an admin one-time login code stays valid. */
export const LOGIN_CODE_TTL_MS = 15 * 60 * 1000;

/** Friend requests a user may send per window. */
export const FRIEND_REQUEST_PER_USER = { limit: 20, windowSec: 3600 } as const;
/** Bound a recovery lookup independently of the length of the chat history. */
export const RECOVERY_BATCH = 32;
export const MESSAGE_MAX = 4000;
/** Messages one person may have waiting in one room. */
export const SCHEDULED_MAX = 20;
/** How far ahead a message may be scheduled. */
export const SCHEDULE_MIN_MS = 60_000;
export const SCHEDULE_MAX_MS = 365 * 86_400_000;
/** A scheduled message later than this is not sent any more: its sender decides. */
export const SCHEDULE_LATE_MS = 3_600_000;
/** Pinned messages in one room, shared by its members. */
export const PINS_MAX = 3;
/** A search query's length after trimming, and how many results one page holds. */
export const SEARCH_MIN = 2;
export const SEARCH_MAX = 100;
export const SEARCH_PAGE = 50;
/** Message ids one lookup may ask for. */
export const LOOKUP_MAX = 50;

/** A device further behind than this many room events reloads instead of replaying. */
export const SYNC_GAP_MAX = 500;
/** History page size: default and ceiling. */
export const HISTORY_DEFAULT = 50;
export const HISTORY_MAX = 100;

/** A session unused for this long is revoked by the daily cleanup. */
export const SESSION_IDLE_REVOKE_MS = 400 * 24 * 60 * 60 * 1000;
/** "Other devices" at logout only counts devices used within this long. */
export const OTHER_DEVICE_RECENT_MS = 14 * 24 * 60 * 60 * 1000;

/** A cached friend presence older than this is asked again at that friend's hub (a lost `online` delivery heals). */
export const PRESENCE_CACHE_TTL_MS = 5 * 60 * 1000;

/** A visible device resends its presence this often, so the server knows it is still on screen. */
export const PRESENCE_BEAT_MS = 25_000;
/** A device whose last frame is older than this is treated as off screen, even if it says it is visible. */
export const PRESENCE_STALE_MS = 60_000;

/** `POST /api/push/test` calls allowed per user per window. */
export const PUSH_TEST_PER_USER = { limit: 5, windowSec: 600 } as const;

/** The biggest file (and the size a create may declare). */
export const FILE_MAX_BYTES = 100_000_000;
/** The biggest thumbnail. */
export const THUMB_MAX_BYTES = 1_000_000;
/** Pictures are shrunk on the sender's device to this long edge (unless sent as a file). */
export const IMAGE_LONG_EDGE = 2048;
export const THUMB_LONG_EDGE = 640;
/** A profile photo is cropped square and shrunk to this many px on the sender's device. */
export const AVATAR_EDGE = 512;
/** The blurred placeholder's long edge, and the longest data URL kept for it. */
export const PLACEHOLDER_EDGE = 24;
export const PLACEHOLDER_MAX_CHARS = 2048;
/** Files in one message. */
export const ATTACHMENTS_PER_MESSAGE = 10;
/** Storage in use at which the admins are warned, and at which new uploads are refused. Env vars of the same name override them. */
export const STORAGE_WARN_BYTES = 8_000_000_000;
export const STORAGE_BLOCK_BYTES = 9_500_000_000;
/** An upload that never became part of a message is deleted after this long. */
export const ORPHAN_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;

/** Link preview (spec 7.6): the whole page fetch, redirects included, must finish within this. */
export const PREVIEW_TIMEOUT_MS = 5_000;
/** Redirects followed (each hop is checked again); one more is no preview. */
export const PREVIEW_MAX_REDIRECTS = 3;
/** The biggest preview picture copied into R2; a bigger one leaves the preview without a picture. */
export const PREVIEW_IMAGE_MAX_BYTES = 1_000_000;
/** Bytes of a page read for its tags. From the CPU spike: docs/superpowers/spikes/2026-12-link-preview-cpu.md */
export const PREVIEW_MAX_HTML_BYTES = 131_072;

/** The device's offline cache keeps this many of a room's newest messages (by seq). */
export const LOCAL_MESSAGES_PER_ROOM = 200;
