import { describe, expect, it } from 'vitest';
import { INSTALL_SKIP_KEY, inAppBrowser, isIos, isStandalone, macKeyboard, shouldShowInstallGate } from '@/client/lib/platform';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';

describe('platform', () => {
  it('has the skip key', () => expect(INSTALL_SKIP_KEY).toBe('nc.installSkipped'));
  it('isIos', () => {
    expect(isIos(IPHONE, 5)).toBe(true);
    expect(isIos(MAC, 5)).toBe(true);
    expect(isIos(MAC, 0)).toBe(false);
  });
  it('inAppBrowser', () => {
    expect(inAppBrowser(`${IPHONE} Line/14.0.0`)).toBe('line');
    expect(inAppBrowser(`${IPHONE} [FBAN/FBIOS;FBAV/400]`)).toBe('facebook');
    expect(inAppBrowser(`${IPHONE} Instagram 300.0`)).toBe('instagram');
    expect(inAppBrowser(IPHONE)).toBeNull();
  });
  it('isStandalone', () => {
    expect(isStandalone({ standalone: true }, false)).toBe(true);
    expect(isStandalone({}, true)).toBe(true);
    expect(isStandalone({}, false)).toBe(false);
  });
  it('shouldShowInstallGate covers all 8 cases', () => {
    for (const ios of [true, false])
      for (const standalone of [true, false])
        for (const skipped of [true, false])
          expect(shouldShowInstallGate({ ios, standalone, skipped })).toBe(ios && !standalone && !skipped);
  });
});

it('macKeyboard: Cmd is the command key on a Mac, an iPhone and an iPad (R24)', () => {
  expect(macKeyboard('MacIntel')).toBe(true);
  expect(macKeyboard('macOS')).toBe(true);
  expect(macKeyboard('iPad')).toBe(true);
  expect(macKeyboard('iPhone')).toBe(true);
  expect(macKeyboard('Win32')).toBe(false);
  expect(macKeyboard('Windows')).toBe(false);
  expect(macKeyboard('Linux x86_64')).toBe(false);
  expect(macKeyboard('X11; Darwin arm64')).toBe(false);
  expect(macKeyboard('')).toBe(false);
});
