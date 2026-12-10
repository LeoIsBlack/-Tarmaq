import './index.css'; // Must come first to declare CSS cascade layer order for Tailwind + Astryx

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Theme } from '@astryxdesign/core/theme';
import { InternationalizationProvider } from '@astryxdesign/core/i18n';
import ruRU from '@astryxdesign/core/locales/ru-RU.generated.js';
import { tarmaqTheme } from '../themes/tarmaq.js';
import App from './App';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* Все надписи компонентов Astryx (календарь, месяцы, кнопки) — на русском */}
    <InternationalizationProvider locale="ru-RU" messages={{ 'ru-RU': ruRU }}>
      <Theme theme={tarmaqTheme} mode="light">
        <App />
      </Theme>
    </InternationalizationProvider>
  </StrictMode>
);
