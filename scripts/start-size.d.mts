// Types for start-size.mjs (imported by scripts/check-dist.mjs and its test). A Vite build manifest entry, as far as it is read.
export interface ManifestChunk {
  file: string;
  isEntry?: boolean;
  imports?: string[];
  dynamicImports?: string[];
}

export function startFiles(manifest: Record<string, ManifestChunk>, entryKey?: string): { files: string[]; missing: string[] };
