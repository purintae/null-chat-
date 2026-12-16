/** Share my add-me link: the share sheet if there is one, else copy to the clipboard. Never throws. */
export async function shareMyLink(
  username: string,
  origin: string,
  nav: Pick<Navigator, 'share' | 'clipboard'>,
): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  const text = `แอดฉันใน Null[Chat]: ${username}`;
  const url = `${origin}/add/${username}`;
  try {
    if (typeof nav.share === 'function') {
      await nav.share({ text, url });
      return 'shared';
    }
    await nav.clipboard.writeText(`${text} ${url}`);
    return 'copied';
  } catch (err) {
    if (typeof nav.share === 'function' && err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
    return 'failed';
  }
}
