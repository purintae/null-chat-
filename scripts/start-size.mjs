// What a signed-in start loads, from Vite's build manifest (dist/client/.vite/manifest.json): read by
// scripts/check-dist.mjs, which gzips each file and prints the sum.

/**
 * The entry chunk's file and every file it imports statically, recursively, each once, entry first.
 * Dynamic imports (`dynamicImports`) load on demand and are left out. A key that is imported but not in
 * the manifest is reported in `missing`.
 */
export function startFiles(manifest, entryKey = 'index.html') {
  const files = [];
  const missing = [];
  const seen = new Set();
  const visit = (key) => {
    if (seen.has(key)) return;
    seen.add(key);
    const chunk = manifest[key];
    if (!chunk) {
      missing.push(key);
      return;
    }
    files.push(chunk.file);
    for (const next of chunk.imports ?? []) visit(next);
  };
  visit(entryKey);
  return { files, missing };
}
