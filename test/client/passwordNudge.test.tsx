import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The set-a-password banner at the top of a room (F12): "ตั้งเลย" opens the set-a-password sheet over
 * the room, ✕ still hides the banner for good. Saved: the banner goes, a toast says so, and focus goes
 * where the room says (the list after a press, the composer after a keyboard press) — the banner and
 * its button are gone by then, so the sheet lives apart from the banner.
 */
let meState: { username: string; hasPassword: boolean };
const refreshMe = vi.fn(async () => undefined);
const passwordSet = vi.fn(() => {
  meState = { ...meState, hasPassword: true };
  rerender?.();
});
const setPassword = vi.fn(async (_p: string, _others: boolean): Promise<null> => null);
vi.mock('@/client/session', () => ({ useSession: () => ({ me: meState, refreshMe, passwordSet }) }));
vi.mock('@/client/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/client/api')>()),
  api: { setPassword: (p: string, o: boolean) => setPassword(p, o) },
}));
vi.mock('@/client/ui/toast', () => ({ toast: vi.fn() }));

const { usePasswordNudge, focusAfterPasswordSet } = await import('@/client/components/room/PasswordNudge');
const { useSession } = await import('@/client/session');
const { toast } = await import('@/client/ui/toast');

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

const byId = (id: string) => document.getElementById(id);
// Room's own rule, over a room-shaped page: the bar with its title, the list, the composer's bar.
const room = () => ({ topBar: byId('top'), list: byId('list'), bottomBar: byId('bottom') });
const focusAfterSet = vi.fn((viaKeyboard: boolean) => focusAfterPasswordSet(viaKeyboard, room()));

function Harness() {
  const { me } = useSession();
  const { banner, sheet } = usePasswordNudge(!me.hasPassword, focusAfterSet);
  return (
    <>
      <div id="top">
        <h1>Mint Local</h1>
        <div id="banner-slot">{banner}</div>
      </div>
      <div id="list" tabIndex={-1} />
      <div id="bottom">
        <textarea id="composer" />
      </div>
      {sheet}
    </>
  );
}

let host: HTMLDivElement;
let root: Root;
let rerender: (() => void) | undefined;
beforeEach(() => {
  meState = { username: 'jean-k3x9pq', hasPassword: false };
  localStorage.clear();
  refreshMe.mockClear();
  passwordSet.mockClear();
  focusAfterSet.mockClear();
  vi.mocked(toast).mockClear();
  setPassword.mockReset();
  setPassword.mockImplementation(async () => null);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  // A save flips Me in the session; the real provider re-renders the room (same instance), so the harness does too.
  rerender = () => root.render(<Harness />);
});
afterEach(async () => {
  rerender = undefined;
  await act(async () => root.unmount());
  host.remove();
});

const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const button = (label: string) =>
  Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label) ?? null;
const field = () => document.getElementById('set-password') as HTMLInputElement | null;
const sheet = () => document.querySelector('[data-slot="drawer-content"]');

async function type(value: string) {
  const input = field()!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function press(label: string) {
  await act(async () => button(label)!.click());
  await settle();
}
async function show() {
  await act(async () => root.render(<Harness />));
}
async function setOne() {
  await type('long-enough-1');
  await press('ตั้งรหัสผ่าน');
  await settle();
}

describe('the room password banner (F12)', () => {
  it('shows the words, then ตั้งเลย, then ✕', async () => {
    await show();
    const slot = byId('banner-slot')!;
    expect(slot.textContent).toContain('ตั้งรหัสผ่านไว้');
    const labels = Array.from(slot.querySelectorAll('button')).map((b) => b.textContent?.trim() || b.getAttribute('aria-label'));
    expect(labels).toEqual(['ตั้งเลย', 'ปิดคำแนะนำ']);
    expect(sheet()).toBeNull();
  });

  it('ตั้งเลย opens the set-a-password sheet over the page', async () => {
    await show();
    await press('ตั้งเลย');
    expect(sheet()).not.toBeNull();
    expect(field()).not.toBeNull();
    expect(byId('banner-slot')!.textContent).toContain('ตั้งรหัสผ่านไว้');
  });

  it('closed without saving: the banner stays', async () => {
    await show();
    await press('ตั้งเลย');
    await type('half-typed');
    await press('ปิด');
    await settle();
    expect(field()).toBeNull();
    expect(button('ตั้งเลย')).not.toBeNull();
    expect(setPassword).not.toHaveBeenCalled();
    expect(focusAfterSet).not.toHaveBeenCalled();
  });

  it('set by touch: the sheet closes, the banner goes, a toast says so, focus goes to the room title', async () => {
    await show();
    await press('ตั้งเลย');
    await setOne();
    expect(setPassword).toHaveBeenCalledWith('long-enough-1', false);
    expect(toast).toHaveBeenCalledWith('ตั้งรหัสผ่านแล้ว');
    expect(button('ตั้งเลย')).toBeNull();
    expect(button('ปิดคำแนะนำ')).toBeNull();
    expect(field()).toBeNull();
    expect(focusAfterSet).toHaveBeenCalledWith(false);
    // Not the list: focus moved by script from the password field shows the list's 2 px ring on iPhone.
    // The title is how the app lands focus without a ring (h1[tabindex="-1"] in styles.css).
    await vi.waitFor(() => expect(document.activeElement?.tagName).toBe('H1'));
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');
  });

  it('set by keyboard: focus goes to the composer', async () => {
    await show();
    button('ตั้งเลย')!.focus();
    await press('ตั้งเลย');
    await setOne();
    expect(focusAfterSet).toHaveBeenCalledWith(true);
    await vi.waitFor(() => expect(document.activeElement?.id).toBe('composer'));
  });

  it('✕ still hides it for good', async () => {
    await show();
    await press('ปิดคำแนะนำ');
    expect(button('ตั้งเลย')).toBeNull();
    expect(localStorage.getItem('nc.passwordNudgeDismissed')).toBe('1');
    await act(async () => root.render(<Harness key="again" />));
    expect(button('ตั้งเลย')).toBeNull();
  });

  it('after a keyboard save in a closed room (no composer): the room title', async () => {
    await show();
    (byId('composer') as HTMLTextAreaElement).disabled = true;
    expect(focusAfterPasswordSet(true, room())?.tagName).toBe('H1');
  });

  it('before the room has a title: the list', async () => {
    await show();
    document.querySelector('#top h1')!.remove();
    expect(focusAfterPasswordSet(false, room())?.id).toBe('list');
  });

  it('not wanted: neither banner nor sheet', async () => {
    meState = { ...meState, hasPassword: true };
    await show();
    expect(button('ตั้งเลย')).toBeNull();
    expect(button('ปิดคำแนะนำ')).toBeNull();
    expect(sheet()).toBeNull();
  });
});

/** happy-dom: no visualViewport, root 16 px, so a screen is short below 576 px. */
async function screenHeight(px: number) {
  Object.defineProperty(window, 'innerHeight', { value: px, configurable: true });
  await act(async () => window.dispatchEvent(new Event('resize')));
}
const strip = () => byId('banner-slot')!.querySelector('[role="status"]');

describe('the room password banner on a short screen (F16)', () => {
  const tall = window.innerHeight;
  afterEach(() => {
    Object.defineProperty(window, 'innerHeight', { value: tall, configurable: true });
  });

  // What is seen is aria-hidden; the status region keeps one sr-only sentence, so the keyboard
  // opening and closing (the screen turning short and back) is not read out again.
  const seen = () => strip()!.querySelector('[aria-hidden="true"]')!;
  const spoken = () => strip()!.querySelector('.sr-only')!;

  it('is one line with the short words, and grows back on a tall screen', async () => {
    await show();
    const said = spoken();
    expect(said.textContent).toBe('ตั้งรหัสผ่านไว้ แชทนี้จะได้ไม่หายถ้าเปลี่ยนเครื่อง');
    expect(seen().textContent).toContain('ตั้งรหัสผ่านไว้');
    expect(strip()!.className).toContain('py-[12px]');

    await screenHeight(500);
    expect(seen().textContent).toBe('ตั้งรหัสผ่านกันแชทหาย');
    expect(seen().className).toContain('truncate');
    expect(strip()!.className).toContain('py-[8px]');
    // The same node with the same words: nothing new for the live region to read.
    expect(spoken()).toBe(said);
    expect(said.textContent).toBe('ตั้งรหัสผ่านไว้ แชทนี้จะได้ไม่หายถ้าเปลี่ยนเครื่อง');

    await screenHeight(900);
    expect(seen().textContent).toContain('ตั้งรหัสผ่านไว้');
    expect(seen().textContent).not.toContain('กันแชทหาย');
    expect(strip()!.className).toContain('py-[12px]');
    expect(spoken()).toBe(said);
  });

  it('reads the visual viewport first: the keyboard up makes it short', async () => {
    const vv = Object.assign(new EventTarget(), { height: 900 });
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
    try {
      await show();
      expect(strip()!.className).toContain('py-[12px]');
      vv.height = 480;
      await act(async () => vv.dispatchEvent(new Event('resize')));
      expect(strip()!.className).toContain('py-[8px]');
    } finally {
      Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true });
    }
  });

  it('is short from the start on a short screen, and ตั้งเลย and ✕ still work', async () => {
    Object.defineProperty(window, 'innerHeight', { value: 500, configurable: true });
    await show();
    expect(strip()!.querySelector('[aria-hidden="true"]')!.textContent).toBe('ตั้งรหัสผ่านกันแชทหาย');
    await press('ตั้งเลย');
    expect(field()).not.toBeNull();
    await press('ปิด');
    await press('ปิดคำแนะนำ');
    expect(strip()).toBeNull();
    expect(localStorage.getItem('nc.passwordNudgeDismissed')).toBe('1');
  });

  it('caps both buttons at 40 px, full or short', async () => {
    await show();
    for (const label of ['ตั้งเลย', 'ปิดคำแนะนำ']) expect(button(label)!.className).toContain('h-[min(2rem,40px)]!');
    expect(button('ปิดคำแนะนำ')!.className).toContain('w-[min(2rem,40px)]!');
  });
});
