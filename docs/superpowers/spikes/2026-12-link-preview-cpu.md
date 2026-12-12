# Spike: link preview CPU (Workers Free)

Date: 2026-12-12

## Setup

- Dev worker `null-chat-dev` (version 86cb2c81), temporary signed-in route
  `GET /api/_spike/preview?variant=a|b&size=128k|512k|1m&url=` (removed afterwards).
  - Variant A: `fetch` + `HTMLRewriter` (og:title / og:image / og:description / `<title>`) in the Worker.
  - Variant B: the same work in ChatRoom DO `spike-preview` via RPC `spikePreview(url, maxBytes)`.
  - Both stream the body, stop at the cap (128 KB / 512 KB / 1 MB), then parse. 5 s timeout, redirects followed.
- Method: 20 real URLs (two each of YouTube, X, GitHub, Thai Wikipedia, Pantip, a big Thai news site,
  Medium, Facebook, PDF, 404), 3 rounds per URL, sequential, each variant x size in its own time window
  (60 requests per window), signed in as a dev test account.
- CPU: GraphQL analytics on the windows below (the plan's method) with `wrangler tail` as a supplement.

Valid windows (UTC, 2026-12-12). A first run at 02:18:29Z-02:21:48Z used a bad cookie (all 401) and is ignored.

| Variant | Size | Window |
|---|---|---|
| A | 128 KB | 02:22:29-02:23:07 |
| B | 128 KB | 02:23:22-02:24:01 |
| A | 512 KB | 02:24:16-02:24:53 |
| B | 512 KB | 02:25:08-02:25:49 |
| A | 1 MB | 02:26:04-02:26:59 |
| B | 1 MB | 02:27:14-02:27:55 |

## Results

Worker CPU per request, GraphQL `workersInvocationsAdaptive` (ms; 60 requests per window, 0 errors, no 1102):

| Variant | Size | P50 | P90 | P99 |
|---|---|---:|---:|---:|
| A (Worker) | 128 KB | 2.6 | 3.6 | 4.5 |
| A (Worker) | 512 KB | 3.4 | 6.2 | 8.0 |
| A (Worker) | 1 MB | 4.2 | 11.9 | 18.6 |
| B (Worker side only) | 128 KB | 1.0 | 1.2 | 5.2 |
| B (Worker side only) | 512 KB | 1.1 | 1.4 | 2.2 |
| B (Worker side only) | 1 MB | 1.0 | 1.6 | 4.3 |

DO CPU for variant B (per-minute sums / invocations; no quantiles exist for DO CPU): 128 KB about 2.2 ms
average, 512 KB about 3.8 ms, 1 MB about 4.9 ms. The DO limit is 30 s CPU per request.

Supplement, `wrangler tail` (integer ms, 250 of 360 events sampled, 0 exceptions), Worker event P50/P90/P99:
A 128 KB 2/3/4, A 512 KB 3/6/7, A 1 MB 4/12/18, B 128 KB 1/1/5, B 512 KB 1/1/2, B 1 MB 1/1/4.
It agrees with GraphQL.

Errors: no 1102 and no non-200 from the route in 360 requests; 2 upstream fetch timeouts (5 s).

SSRF probes from the Worker (`GET /api/_spike/ssrf`): `http://127.0.0.1/`, `http://169.254.169.254/` and
`http://[::1]/` each returned HTTP 403 with body "error code: 1003" (Cloudflare refuses direct-IP fetches).
No exception, nothing from a local service.

og:title / `<title>` found per URL, as "runs with og:title / runs with title" out of 6 runs (2 variants x 3 rounds),
per read cap. Status is the upstream HTTP status at 1 MB.

| URL | Status | 128 KB | 512 KB | 1 MB |
|---|---:|---|---|---|
| arxiv.org/pdf/1706.03762 | 200 | 0/0 | 0/0 | 0/0 |
| github.com/cloudflare/workerd | 200 | 6/6 | 6/6 | 6/6 |
| github.com/honojs/hono | 200 | 6/6 | 6/6 | 6/6 |
| github.com/this-does-not-exist-nullchat-404 | 404 | 6/6 | 6/6 | 6/6 |
| medium.com/ | 403 | 0/6 | 0/6 | 0/6 |
| medium.com/topics/programming | 403 | 0/6 | 0/6 | 0/6 |
| pantip.com/ | 200 | 6/6 | 6/6 | 6/6 |
| pantip.com/forum/siliconvalley | 200 | 6/6 | 6/6 | 6/6 |
| th.wikipedia.org/wiki/กรุงเทพมหานคร | 200 | 6/6 | 6/6 | 6/6 |
| th.wikipedia.org/wiki/ประเทศไทย | 200 | 6/6 | 6/6 | 6/6 |
| th.wikipedia.org/wiki/หน้านี้ไม่มีอยู่จริง_nullchat | 404 | 6/6 | 6/6 | 6/6 |
| www.facebook.com/ | 200 | 0/6 | 0/6 | 0/6 |
| www.facebook.com/facebook | 200 | 3/6 | 3/6 | 3/6 |
| www.matichon.co.th/ | 200 | 6/6 | 6/6 | 4/4 |
| www.thairath.co.th/ | 200 | 6/6 | 6/6 | 6/6 |
| www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf | 403 | 0/6 | 0/6 | 0/6 |
| www.youtube.com/watch?v=dQw4w9WgXcQ | 429 | 0/3 | 0/6 | 0/6 |
| www.youtube.com/watch?v=jNQXAC9IVRw | 429 | 0/3 | 0/6 | 0/6 |
| x.com/Cloudflare | 200 | 6/6 | 6/6 | 6/6 |
| x.com/jack/status/20 | 200 | 6/6 | 6/6 | 6/6 |

13 of the 20 URLs have og:title at 1 MB (majority of runs). All 13 also have it at 128 KB and at 512 KB.
The other 7 have none at any size: Medium x2 and the w3 PDF (403, bot block), the arxiv PDF, Facebook home
(login page, title only), YouTube x2 (200 with no og:title in the first 128 KB read, then 429 at 512 KB / 1 MB
after repeated hits from one IP). Flaky at every size: facebook.com/facebook (3/6) and matichon at 1 MB (4/6, timeouts).

## Decision

- Where: link preview parsing runs in the ChatRoom DO: both the fetch and the parse run inside the DO. The spike
  used one dedicated `spike-preview` object; Task 20 runs it in the room that owns the message. Variant A (Worker) is within 10 ms at 128 KB and
  512 KB but exceeds it at 1 MB (P90 11.9 ms, P99 18.6 ms), and Workers Free can end requests that overrun
  consistently. (No 1102 appeared in the run despite the 18.6 ms P99, so this is a margin argument, not an observed failure.) Variant B costs about 1 ms in the Worker and about 2-5 ms in the DO, with a 30 s DO limit.
- `PREVIEW_MAX_HTML_BYTES = 131_072` (128 KB): the smallest of the three sizes, and all 13 URLs that have
  og:title at 1 MB still get it at 128 KB (13 of 13, above the 90 % rule). This replaces the 524_288 default.

## Notes and caveats

- The preview fetch must still apply the plan's rules (timeout 5 s, 3 redirects, image cap 1 MB); the spike only
  followed redirects freely. Direct-IP SSRF is blocked by Cloudflare (1003), but hostnames that resolve to private
  IPs were not tested, so keep the scheme and host checks in the real code.
- Sites that bot-block (Medium, w3), return 429 (YouTube after repeats) or show a login page (Facebook) give no
  og:title; the card must fall back to the hostname.
- DO CPU is only visible as per-minute sums, so the 2-5 ms figures are averages.
- The spike route and RPC were removed afterwards and dev redeployed (by the controller).
