import { describe, expect, it } from 'vitest';
import { startFiles, type ManifestChunk } from '../../scripts/start-size.mjs';

// The start JS check-dist measures (scripts/start-size.mjs), over a made-up Vite manifest.

const MANIFEST: Record<string, ManifestChunk> = {
  'index.html': { file: 'assets/index-A.js', isEntry: true, imports: ['_vendor-V.js', '_shared-S.js'], dynamicImports: ['src/Lazy.tsx'] },
  '_vendor-V.js': { file: 'assets/vendor-V.js', imports: ['_shared-S.js'] },
  '_shared-S.js': { file: 'assets/shared-S.js', imports: ['index.html'] },
  'src/Lazy.tsx': { file: 'assets/Lazy-L.js', imports: ['index.html', '_lazyOnly-O.js'] },
  '_lazyOnly-O.js': { file: 'assets/lazyOnly-O.js' },
};

describe('startFiles', () => {
  it('the entry and its static imports, recursively and once each; nothing loaded on demand', () => {
    expect(startFiles(MANIFEST)).toEqual({ files: ['assets/index-A.js', 'assets/vendor-V.js', 'assets/shared-S.js'], missing: [] });
  });

  it('the entry alone when it imports nothing', () => {
    expect(startFiles({ 'index.html': { file: 'assets/index-A.js', isEntry: true } }).files).toEqual(['assets/index-A.js']);
  });

  it('reports an import the manifest does not list', () => {
    expect(startFiles({ 'index.html': { file: 'assets/index-A.js', imports: ['_gone.js'] } })).toEqual({ files: ['assets/index-A.js'], missing: ['_gone.js'] });
  });
});
