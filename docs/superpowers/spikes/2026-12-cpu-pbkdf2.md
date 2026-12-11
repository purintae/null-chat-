# Spike: PBKDF2 CPU on Workers Free

Date: 2026-12-11

## Setup

- Plan: Workers Free plan (verified by owner in dashboard, 2026-12-11).
- Deployed dev worker `null-chat-dev` at https://null-chat-dev.purin-tae1997.workers.dev with a temporary
  route `POST /api/_spike/pbkdf2?iter=N` (dev only) that runs `hashPassword('spike-password', N)`
  (PBKDF2-SHA256, 16-byte salt, 32-byte key).
- Method: 20 sequential `curl` requests per iteration level; count non-2xx responses
  (Cloudflare error 1102 / "Worker exceeded CPU time limit").
- Selection rule: the highest level with zero failures out of 20.

## Results

| Iterations | Requests | Failures (non-2xx / 1102) |
|-----------:|---------:|--------------------------:|
| 100000     | 20       | 0                         |
| 50000      | 20       | 0                         |
| 25000      | 20       | 0                         |
| 10000      | 20       | 0                         |

All 80 responses were HTTP 200.

## Decision

`PBKDF2_ITERATIONS = 100000` (highest level tested, zero failures). 100000 is also the maximum
iteration count Workers' WebCrypto accepts for PBKDF2, so no higher level could be tried.

## Notes and caveats

- Dashboard CPU time percentiles (median / p99) were not collected; the decision rests on failure counts only.
- In-Worker `Date.now()` returns 0 elapsed (Workers freezes the clock during CPU work), so no timing from the route.
- The first requests after the deploy failed with TLS handshake errors for a few minutes (new workers.dev
  subdomain propagation); those were not CPU failures and were excluded: measurement started after `/api/health` returned 200.
- The spike route was removed and dev was redeployed afterwards.
