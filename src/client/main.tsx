import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { settleBoot } from './lib/staleChunk';
import { safeStorage } from './lib/storage';
import { followThemeColor } from './lib/themeColor';
import { NavProvider } from './nav/NavProvider';
import { parsePath } from './nav/routes';
import './styles.css';

followThemeColor(document, (query) => matchMedia(query));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <NavProvider initial={parsePath(location.pathname)}>
      <App />
    </NavProvider>
  </StrictMode>,
);

// Booted: once it has run a while, a stale chunk after a later deploy may reload the page again.
settleBoot(safeStorage('session'));
