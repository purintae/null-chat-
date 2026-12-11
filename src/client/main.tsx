import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { NavProvider } from './nav/NavProvider';
import { parsePath } from './nav/routes';
import './styles.css';

const path = location.pathname;
// The temporary spike pages (App.tsx, removed in Task 15) keep their own URL: the navigator would
// seed /__spike/... as the chats tab and rewrite it to '/'.
const spike = path.startsWith('/__spike/');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {spike ? (
      <App />
    ) : (
      <NavProvider initial={parsePath(path)}>
        <App />
      </NavProvider>
    )}
  </StrictMode>,
);
