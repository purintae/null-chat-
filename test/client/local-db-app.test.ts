import { act, createElement as h, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Me } from '@/shared/types';

const mocks = vi.hoisted(() => ({ boot: vi.fn(), enter: vi.fn(), signup: vi.fn(), opened: [] as { close(): void }[] }));
vi.mock('@/client/local/account', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/client/local/account')>();
  return {
    ...real,
    bootAccount: mocks.boot,
    enterAccount: mocks.enter,
    // The real one, kept so the test can close what App opened.
    accountWithoutCache: (userId: string) => {
      const local = real.accountWithoutCache(userId);
      mocks.opened.push(local);
      return local;
    },
  };
});
vi.mock('@/client/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/client/api')>()), api: { signup: mocks.signup } }));
// The signed-in tree is not under test here: what it is given is.
vi.mock('@/client/session', () => ({ SessionProvider: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/client/AppShell', () => ({ AppShell: () => null }));
vi.mock('@/client/screens/Created', async () => {
  const { useLocal } = await import('@/client/local/context');
  return {
    Created: () => {
      const local = useLocal();
      return h('p', { id: 'created' }, local ? `in as ${local.userId}, cache ${local.db === null ? 'off' : 'on'}` : 'no account');
    },
  };
});

const { App } = await import('@/client/App');
const { NavProvider } = await import('@/client/nav/NavProvider');

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

const jean: Me = { id: 'u1', username: 'jean-aaaaaa', profileName: 'Jean Purin', isAdmin: false, hasPassword: false, avatarId: null };

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mocks.boot.mockReset();
  mocks.enter.mockReset();
  mocks.signup.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  for (const local of mocks.opened.splice(0)) local.close();
  host.remove();
  sessionStorage.clear();
});

const show = () => act(async () => root.render(h(NavProvider, { initial: { name: 'tab', tab: 'chats' }, wide: false, children: h(App) })));

it('a start that fails unexpectedly lands on "เชื่อมต่อไม่ได้", not an endless "กำลังโหลด…"', async () => {
  mocks.boot.mockRejectedValue(new Error('unexpected'));
  await show();
  await vi.waitFor(() => expect(host.textContent).toContain('เชื่อมต่อไม่ได้'));
  expect(host.textContent).not.toContain('กำลังโหลด');
});

it('a sign-up whose cache cannot be opened goes in without the cache', async () => {
  mocks.boot.mockResolvedValue({ state: 'out' });
  mocks.enter.mockRejectedValue(new Error('unexpected'));
  mocks.signup.mockResolvedValue({ user: jean });
  await show();
  // The way in is its own chunk: sign-up shows once it is in.
  await vi.waitFor(() => expect(host.querySelector('#profile-name')).not.toBeNull());
  const field = host.querySelector<HTMLInputElement>('#profile-name')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setValue.call(field, 'Jean Purin');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await vi.waitFor(() => expect(host.querySelector('#created')?.textContent).toBe('in as u1, cache off'));
  expect(mocks.enter).toHaveBeenCalledWith(jean);
  expect(mocks.opened).toHaveLength(1);
});
