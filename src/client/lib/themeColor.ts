/**
 * Safari's bars follow `<meta name="theme-color">`. index.html carries a light and a dark one (by
 * `media`), right for the first paint, but Safari reads them once: after a live appearance switch its
 * bars kept the old theme until a reload. On each switch the pair gives way to one meta without
 * `media`, set to the colour of the pair's meta that matches now; Safari repaints its bars when that
 * content changes. The colours stay in index.html (one place).
 * Returns the function that stops following.
 */
export function followThemeColor(doc: Document, matchMedia: (query: string) => MediaQueryList): () => void {
  const pair = [...doc.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"][media]')].map((m) => ({
    media: m.getAttribute('media') ?? '',
    content: m.getAttribute('content') ?? '',
  }));
  if (pair.length === 0) return () => {};
  const scheme = matchMedia('(prefers-color-scheme: dark)');
  const sync = () => {
    const now = pair.find((m) => matchMedia(m.media).matches) ?? pair[0]!;
    for (const m of doc.querySelectorAll('meta[name="theme-color"][media]')) m.remove();
    let meta = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) {
      meta = doc.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      doc.head.append(meta);
    }
    meta.setAttribute('content', now.content);
  };
  scheme.addEventListener('change', sync);
  return () => scheme.removeEventListener('change', sync);
}
