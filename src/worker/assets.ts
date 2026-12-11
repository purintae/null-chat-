/**
 * The build's hashed files (`/assets/*`, run_worker_first in wrangler.jsonc). The assets layer's
 * single-page-application fallback answers a missing file with index.html and 200, so a page still
 * holding an old chunk's name (an open tab, a cached HTML after a deploy) parsed HTML as a script and
 * stayed white. A missing file is a real 404 here, so the script fails to load and the page can
 * recover (client: lib/staleChunk.ts). Navigations keep the fallback: they never reach this.
 * Nothing Vite puts under /assets/ is HTML, so HTML here (200, or 304 on a revalidation) is the fallback.
 */
export async function serveBuildAsset(req: Request, assets: Fetcher): Promise<Response> {
  const res = await assets.fetch(req);
  if ((res.headers.get('Content-Type') ?? '').startsWith('text/html')) {
    return new Response('Not found', {
      status: 404,
      // Not cached anywhere: the file may still appear (a deploy in flight).
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  return res;
}
