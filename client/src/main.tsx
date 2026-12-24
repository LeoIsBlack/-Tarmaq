import './index.css'; // Must come first to declare CSS cascade layer order for Tailwind + Astryx

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Theme } from '@astryxdesign/core/theme';
import { InternationalizationProvider } from '@astryxdesign/core/i18n';
import ruRU from '@astryxdesign/core/locales/ru-RU.generated.js';
import { tarmaqTheme } from '../themes/tarmaq.js';
import App from './App';
import { installBrowserBack } from './lib/back';
import { installIosSwipe, iosBack } from './lib/iosNavigation';
import { installKeyboardFit } from './lib/keyboard';
import { installNativeHooks, isNativeApp } from './lib/native';
import { installNumericInputBehavior } from './lib/numericInputs';

// В приложении Tarmaq для Android и ТСД: сканер, печать, файлы и кнопка «Назад» идут через приложение.
// Офлайн там держит само приложение, сервис-воркер ему не нужен.
installNativeHooks();
installKeyboardFit();
installNumericInputBehavior();
if (!isNativeApp()) installBrowserBack(() => iosBack());
installIosSwipe();

if ('serviceWorker' in navigator && !isNativeApp()) {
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
