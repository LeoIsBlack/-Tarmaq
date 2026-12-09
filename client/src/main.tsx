import './index.css'; // Must come first to declare CSS cascade layer order for Tailwind + Astryx

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Theme } from '@astryxdesign/core/theme';
import { tarmaqTheme } from '../themes/tarmaq.js';
import App from './App';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Theme theme={tarmaqTheme} mode="light">
      <App />
    </Theme>
  </StrictMode>
);
