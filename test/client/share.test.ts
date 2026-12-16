import { describe, expect, it, vi } from 'vitest';
import { shareMyLink } from '@/client/lib/share';

describe('shareMyLink', () => {
  it('shares text and url', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    expect(await shareMyLink('jean-k3x9pq', 'https://x', { share, clipboard: undefined as never })).toBe('shared');
    expect(share).toHaveBeenCalledWith({ text: 'แอดฉันใน Null[Chat]: jean-k3x9pq', url: 'https://x/add/jean-k3x9pq' });
  });
  it('copies text + space + url without share', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await shareMyLink('jean-k3x9pq', 'https://x', { clipboard: { writeText } as never } as never)).toBe('copied');
    expect(writeText).toHaveBeenCalledWith('แอดฉันใน Null[Chat]: jean-k3x9pq https://x/add/jean-k3x9pq');
  });
  it('is cancelled on AbortError, without falling back to the clipboard', async () => {
    const writeText = vi.fn();
    const share = vi.fn().mockRejectedValue(new DOMException('cancel', 'AbortError'));
    expect(await shareMyLink('a', 'https://x', { share, clipboard: { writeText } as never })).toBe('cancelled');
    expect(writeText).not.toHaveBeenCalled();
  });
  it('is failed on other share errors and on clipboard errors', async () => {
    const share = vi.fn().mockRejectedValue(new Error('boom'));
    expect(await shareMyLink('a', 'https://x', { share, clipboard: undefined as never })).toBe('failed');
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    expect(await shareMyLink('a', 'https://x', { clipboard: { writeText } as never } as never)).toBe('failed');
    expect(await shareMyLink('a', 'https://x', {} as never)).toBe('failed');
  });
});
