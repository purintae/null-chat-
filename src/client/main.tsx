import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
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
