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
