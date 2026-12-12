// Types for shell-manifest.mjs (imported by vite.sw.config.ts). Same shape as ShellManifest in src/sw/handlers.ts.
export interface ShellManifest {
  version: string;
  required: string[];
  optional: string[];
  entryAssets: string[];
}

export function buildShellManifest(clientDir: string): ShellManifest;
