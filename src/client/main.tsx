import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { setGlassTempo } from '@/components/liquid-glass/engine';
import { App } from './App';
import { settleBoot } from './lib/staleChunk';
import { safeStorage } from './lib/storage';
import { followThemeColor } from './lib/themeColor';
import { NavProvider } from './nav/NavProvider';
import { parsePath } from './nav/routes';
import './styles.css';

followThemeColor(document, (query) => matchMedia(query));

// Every glass motion at the kit's quick tempo (Jean, 2026-12-15: the default felt slow): the same
// motions in less time, e.g. a dropdown menu in place by 250 ms instead of about 530. A component's
// own `tempo` prop would still win. The dialog's dim and the toast's slide have fixed times in the
// kit and do not change.
setGlassTempo('quick');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <NavProvider initial={parsePath(location.pathname)}>
      <App />
    </NavProvider>
  </StrictMode>,
);

// Booted: once it has run a while, a stale chunk after a later deploy may reload the page again.
settleBoot(safeStorage('session'));

// The service worker (push and the offline app shell), in the built app; scope the whole site. A
// failure only costs push and opening offline.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const register = () =>
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => console.warn('service worker not registered', err));
  if (document.readyState === 'complete') void register();
  else addEventListener('load', () => void register(), { once: true });
}
