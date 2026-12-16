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

export interface Platform {
  ios: boolean;
  /** Opened as a home-screen app. */
  standalone: boolean;
  inApp: ReturnType<typeof inAppBrowser>;
}

/**
 * Whether the keyboard's command key is Cmd (a Mac, an iPad or an iPhone with a keyboard), from
 * `navigator.userAgentData.platform` ('macOS') or `navigator.platform` ('MacIntel', 'iPad'). Elsewhere
 * it is Ctrl (desktop spec 7.2 "Cmd/Ctrl+K", R24).
 */
export function macKeyboard(platform: string): boolean {
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/** This browser's keyboard: Cmd (true) or Ctrl (false) as the command key. */
export function currentMacKeyboard(): boolean {
  const data = (navigator as { userAgentData?: { platform?: string } | null }).userAgentData;
  return macKeyboard(data?.platform || navigator.platform || '');
}

/** This browser, read once by the screens that need it (the answers don't change while a page is open). */
export function currentPlatform(): Platform {
  const ua = navigator.userAgent;
  return {
    ios: isIos(ua, navigator.maxTouchPoints),
    standalone: isStandalone(navigator as { standalone?: boolean }, matchMedia('(display-mode: standalone)').matches),
    inApp: inAppBrowser(ua),
  };
}

/** "ใช้ใน Safari ต่อ" was pressed on this device before (spec 6.1). Storage that throws reads as not pressed. */
export function installSkipped(storage: Pick<Storage, 'getItem'>): boolean {
  try {
    return storage.getItem(INSTALL_SKIP_KEY) === '1';
  } catch {
    return false;
  }
}

/** Remembers "ใช้ใน Safari ต่อ"; where storage is refused it holds for this page only (the caller's state). */
export function skipInstall(storage: Pick<Storage, 'setItem'>): void {
  try {
    storage.setItem(INSTALL_SKIP_KEY, '1');
  } catch {
    /* private mode or full: the screen still moves on */
  }
}
