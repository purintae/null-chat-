export const INSTALL_SKIP_KEY = 'nc.installSkipped';

export function isIos(ua: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
}

export function inAppBrowser(ua: string): 'line' | 'facebook' | 'instagram' | null {
  if (/Line\//i.test(ua)) return 'line';
  if (/FBAN|FBAV/.test(ua)) return 'facebook';
  if (/Instagram/i.test(ua)) return 'instagram';
  return null;
}

export function isStandalone(nav: { standalone?: boolean }, displayModeStandalone: boolean): boolean {
  return nav.standalone === true || displayModeStandalone;
}

export function shouldShowInstallGate(e: { ios: boolean; standalone: boolean; skipped: boolean }): boolean {
  return e.ios && !e.standalone && !e.skipped;
}
