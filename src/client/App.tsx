import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Me } from '@/shared/types';
import { api, ApiError } from './api';
import { AppShell } from './AppShell';
import { parseAddPath } from './copy';
import { HaveAccount } from './screens/HaveAccount';
import { SpikeGlass } from './screens/SpikeGlass';
import { SpikeUi } from './screens/SpikeUi';
import { Start } from './screens/Start';
import { SessionProvider, type PendingAdd } from './session';

type Auth = { state: 'loading' } | { state: 'out' } | { state: 'in'; me: Me } | { state: 'error' };

export function App() {
  const [auth, setAuth] = useState<Auth>({ state: 'loading' });
  const [screen, setScreen] = useState<'start' | 'have-account'>('start');
  // A directly opened /add/:username survives sign-up; the shell sends it.
  const [addUsername, setAddUsername] = useState<string | null>(() => parseAddPath(location.pathname));
  // Sent without asking only when the account was created after opening the link (spec 7.1).
  const [signedUpHere, setSignedUpHere] = useState(false);
  const clearPendingAdd = useCallback(() => setAddUsername(null), []);
  const pendingAdd = useMemo<PendingAdd | null>(
    () => (addUsername === null ? null : { username: addUsername, confirm: !signedUpHere }),
    [addUsername, signedUpHere],
  );

  useEffect(() => {
    let cancelled = false;
    api
      .me()
      .then(({ user }) => !cancelled && setAuth({ state: 'in', me: user }))
      .catch((err) => {
        if (cancelled) return;
        setAuth(err instanceof ApiError && err.status === 401 ? { state: 'out' } : { state: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const signedIn = useCallback((me: Me) => setAuth({ state: 'in', me }), []);
  const signedUp = useCallback((me: Me) => {
    setSignedUpHere(true);
    setAuth({ state: 'in', me });
  }, []);
  const signedOut = useCallback(() => {
    setScreen('start');
    setSignedUpHere(false);
    setAuth({ state: 'out' });
  }, []);

  // TEMPORARY glass spike (spec 11.3); opens signed in or out. Removed in Task 15.
  if (location.pathname.startsWith('/__spike/glass')) return <SpikeGlass />;
  // TEMPORARY preview of src/client/ui (Task 5); opens signed in or out. Removed in Task 15.
  if (location.pathname.startsWith('/__spike/ui')) return <SpikeUi />;
  if (auth.state === 'loading') return <p className="p-6 text-neutral-500">กำลังโหลด…</p>;
  if (auth.state === 'error') {
    return (
      <main className="p-6">
        <p>เชื่อมต่อไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง</p>
        <button type="button" className="mt-3 underline" onClick={() => location.reload()}>
          ลองใหม่
        </button>
      </main>
    );
  }
  if (auth.state === 'in') {
    return (
      <SessionProvider me={auth.me} pendingAdd={pendingAdd} clearPendingAdd={clearPendingAdd} onSignedOut={signedOut}>
        <AppShell />
      </SessionProvider>
    );
  }
  return screen === 'start' ? (
    <Start onSignedIn={signedUp} onHaveAccount={() => setScreen('have-account')} />
  ) : (
    <HaveAccount onSignedIn={signedIn} onBack={() => setScreen('start')} />
  );
}
