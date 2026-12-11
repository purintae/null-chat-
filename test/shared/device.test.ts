import { describe, expect, it } from 'vitest';
import { deviceLabelFromUa } from '@/shared/device';

describe('deviceLabelFromUa', () => {
  it('names the system and the browser, as the server does for a session', () => {
    expect(deviceLabelFromUa('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1')).toBe('iPhone · Safari');
    expect(deviceLabelFromUa('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36')).toBe('Mac · Chrome');
    expect(deviceLabelFromUa('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36')).toBe('Android · Chrome');
    expect(deviceLabelFromUa('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36 Edg/131.0')).toBe('Windows · Edge');
    expect(deviceLabelFromUa('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 FxiOS/131.0')).toBe('iPhone · Firefox');
  });
  it('without a known browser: the system alone', () => {
    expect(deviceLabelFromUa('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148')).toBe('iPhone');
    expect(deviceLabelFromUa('')).toBe('Unknown device');
  });
});
