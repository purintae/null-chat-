import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Me } from '@/shared/types';
import { api } from './api';
import { AppShell } from './AppShell';
import { parseAddPath } from './copy';
import { clearCreated, initialAddUsername, loadCreated, saveCreated, signedInView, signedOutView, type CreatedFlag } from './lib/onboarding';
import { currentPlatform, installSkipped, skipInstall } from './lib/platform';
import { clearSignin } from './lib/signin';
import { safeStorage } from './lib/storage';
import { accountWithoutCache, bootAccount, enterAccount, type LocalAccount } from './local/account';
import { LocalContext } from './local/context';
import { useNav } from './nav/NavProvider';
import type { Route } from './nav/routes';
import { AddLanding } from './screens/AddLanding';
import { Created } from './screens/Created';
import { HaveAccount } from './screens/HaveAccount';
import { Install } from './screens/Install';
import { Password } from './screens/more/Password';
import { Start } from './screens/Start';
import { Waiting } from './screens/Waiting';
import { SessionProvider, type PendingAdd } from './session';
import { AuthFrame, AuthScreen } from './ui/AuthScreen';
import { Button } from './ui/Button';
import { AppToaster, toast } from './ui/toast';

/** Signed in: Me, the account's cache on this device, and whether it started offline from that cache. */
type Auth = { state: 'loading' } | { state: 'out' } | { state: 'in'; me: Me; local: LocalAccount; offline: boolean } | { state: 'error' };

const CHATS: Route = { name: 'tab', tab: 'chats' };
const session = () => safeStorage('session');

/**
 * Who is here, and the screen for it. Signed out: the way in (signedOutView). Signed in: the shell,
 * or right after signing up the "ได้ username" screen and the password page it opens (signedInView).
 * Signing in, going in after signing up and signing out each start the navigator over (`reset`), so
 * back never returns to a screen of the other side. Each account has its own cache on this device
 * (local/): read before the signed-in tree mounts, and wiped when it signs out (spec 7.1, 7.3).
 */
export function App() {
  const nav = useNav();
  const { reset } = nav;
  const [auth, setAuth] = useState<Auth>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // Just signed up, not in yet (sessionStorage: it survives a reload of that screen).
  const [created, setCreated] = useState<CreatedFlag | null>(() => loadCreated(session()));
  // A directly opened /add/:username survives sign-up (and that screen's reload); the shell sends it.
  const [addUsername, setAddUsername] = useState<string | null>(() => initialAddUsername(created, parseAddPath(location.pathname)));
  // Sent without asking only when the account was created after opening the link (spec 7.1).
  const [signedUpHere, setSignedUpHere] = useState(() => created !== null);
  const [skipped, setSkipped] = useState(() => installSkipped(safeStorage('local')));
  const [platform] = useState(currentPlatform);
  // Signed up on this page (not a reload of the screen after it): that screen takes focus.
  const [signedUpNow, setSignedUpNow] = useState(false);
  const clearPendingAdd = useCallback(() => setAddUsername(null), []);
  const pendingAdd = useMemo<PendingAdd | null>(
    () => (addUsername === null ? null : { username: addUsername, confirm: !signedUpHere }),
    [addUsername, signedUpHere],
  );

  // Start: signed in (the cache read first), signed out (every account's data wiped), or offline from
  // the cached Me of the account signed in here (local/account bootAccount).
  useEffect(() => {
    let cancelled = false;
    void bootAccount(async () => (await api.me()).user).then(
      (boot) => {
        if (cancelled) {
          if (boot.state === 'in') boot.local.close();
          return;
        }
        // Signed in (a sign-in that finished as the page reloaded included): no request to wait on.
        if (boot.state === 'in' && !boot.offline) clearSignin(session());
        if (boot.state === 'out' && loadCreated(session())) {
          // The new account's session is gone (signed out elsewhere, or site data cleared).
          clearCreated(session());
          setCreated(null);
          setSignedUpHere(false);
        }
        setAuth(boot);
      },
      // Never an endless "กำลังโหลด…": anything unexpected is "เชื่อมต่อไม่ได้" with its retry.
      () => {
        if (!cancelled) setAuth({ state: 'error' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  // Signed in or up: loading while the account's cache opens (any other account's data goes first), so
  // nothing on the way-in screen can be sent twice. A cache that cannot open is no reason to stay out.
  const goIn = useCallback((me: Me, then: () => void) => {
    setAuth({ state: 'loading' });
    void enterAccount(me)
      .catch(() => accountWithoutCache(me.id))
      .then((local) => {
        setAuth({ state: 'in', me, local, offline: false });
        then();
      });
  }, []);

  // Where the app starts after signing in: the chats list (spec 6.1 step 4), or the /add/ link's
  // page, which the shell at once turns into the friends tab and sends.
  const home = useCallback((): Route => (addUsername === null ? CHATS : { name: 'addLink', username: addUsername }), [addUsername]);

  const signedUp = useCallback(
    (me: Me) => {
      const flag = { addUsername };
      saveCreated(session(), flag);
      setCreated(flag);
      setSignedUpHere(true);
      setSignedUpNow(true);
      // Created first, on the app's start (a stale signed-in URL such as /more/password would
      // otherwise open over it); its password page then stacks on that.
      goIn(me, () => reset(home()));
    },
    [addUsername, goIn, reset, home],
  );
  const enter = useCallback(() => {
    clearCreated(session());
    setCreated(null);
    reset(home());
  }, [reset, home]);
  const signedIn = useCallback(
    (me: Me) => {
      clearSignin(session());
      goIn(me, () => reset(home()));
    },
    [goIn, reset, home],
  );
  // The session has already wiped the account's data (SessionProvider): only the screens change here.
  const signedOut = useCallback(() => {
    clearCreated(session());
    setCreated(null);
    setSignedUpHere(false);
    // The toasts are one queue for the page: none of the old session's (or its actions) shows over sign-in.
    toast.dismiss();
    setAuth({ state: 'out' });
    reset(CHATS);
  }, [reset]);
  const skip = useCallback(() => {
    skipInstall(safeStorage('local'));
    setSkipped(true);
  }, []);

  // Each side has its own frame (`key`), so its first screen does not count as a new one (no focus move).
  if (auth.state === 'loading') {
    return (
      <AuthFrame key="boot" screenKey="loading">
        <AuthScreen>
          <p role="status" className="text-secondary text-sub">
            กำลังโหลด…
          </p>
        </AuthScreen>
      </AuthFrame>
    );
  }
  if (auth.state === 'error') {
    return (
      <AuthFrame key="boot" screenKey="error">
        <AuthScreen>
          <h1 className="text-title font-bold text-ink">เชื่อมต่อไม่ได้</h1>
          <p className="mt-[8px] text-secondary text-sub">ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง</p>
          <div className="mt-[16px]">
            <Button
              label="ลองใหม่"
              onClick={() => {
                setAuth({ state: 'loading' });
                setAttempt((n) => n + 1);
              }}
            />
          </div>
        </AuthScreen>
      </AuthFrame>
    );
  }

  if (auth.state === 'in') {
    const view = signedInView(created !== null, nav.route);
    return (
      <LocalContext.Provider value={auth.local}>
        <SessionProvider key={auth.local.userId} me={auth.me} offline={auth.offline} pendingAdd={pendingAdd} clearPendingAdd={clearPendingAdd} onSignedOut={signedOut}>
          {view === 'shell' ? (
            <AppShell />
          ) : (
            <>
              <AuthFrame key="in" screenKey={view} focusFirst={signedUpNow}>
                {view === 'password' ? <Password /> : <Created onSetPassword={() => nav.push({ name: 'more', page: 'password' })} onEnter={enter} />}
              </AuthFrame>
              <AppToaster />
            </>
          )}
        </SessionProvider>
      </LocalContext.Provider>
    );
  }

  const view = signedOutView(nav.route, platform, skipped);
  const gate = platform.ios && !platform.standalone && !skipped;
  let screen: ReactNode;
  switch (view) {
    case 'addLanding':
      screen = (
        <AddLanding
          username={nav.route.name === 'addLink' ? nav.route.username : ''}
          onInstall={() => nav.push({ name: 'install' })}
          onContinue={skip}
        />
      );
      break;
    case 'gate':
      screen = <Install reader="new" onSkip={skip} />;
      break;
    case 'installPage': {
      // Opened from "มีบัญชีอยู่แล้ว": the reader has an account, and signs in in the app.
      const below = nav.below?.name;
      // Back to the screen that opened the guide. A guide opened as a URL sits on the more tab's
      // root, which means nothing signed out: the way in starts over at '/' instead.
      const leave = () => (below !== 'tab' || nav.tab === 'chats' ? nav.back() : reset(CHATS));
      screen = (
        <Install
          reader={below === 'signin' || below === 'signinWait' ? 'existing' : 'new'}
          onBack={leave}
          onSkip={
            gate
              ? () => {
                  // The add-link landing behind it becomes sign-up.
                  skip();
                  leave();
                }
              : undefined
          }
        />
      );
      break;
    }
    case 'start':
      screen = <Start addUsername={addUsername} onSignedUp={signedUp} onHaveAccount={() => nav.push({ name: 'signin' })} />;
      break;
    case 'signin':
      screen = (
        <HaveAccount
          onBack={nav.back}
          onSignedIn={signedIn}
          onWait={() => nav.push({ name: 'signinWait' })}
          onInstallGuide={platform.ios && !platform.standalone ? () => nav.push({ name: 'install' }) : undefined}
        />
      );
      break;
    case 'signinWait':
      screen = <Waiting onSignedIn={signedIn} onCancel={nav.back} />;
      break;
  }
  return (
    <>
      <AuthFrame key="out" screenKey={view}>
        {screen}
      </AuthFrame>
      <AppToaster />
    </>
  );
}
