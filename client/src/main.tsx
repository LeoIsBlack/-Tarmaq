import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { installNumericInputBehavior } from './lib/numericInputs';

installNumericInputBehavior();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// Подписи для карточного вида списков на телефоне: каждой ячейке — название её колонки
const stackLabeler = new MutationObserver(() => {
  for (const cell of document.querySelectorAll<HTMLTableCellElement>('.t-table-stack tbody td:not([data-l])')) {
    const table = cell.closest('table');
    let index = 0;
    let prev = cell.previousElementSibling as HTMLTableCellElement | null;
    while (prev) {
      index += prev.colSpan;
      prev = prev.previousElementSibling as HTMLTableCellElement | null;
    }
    cell.dataset.l = table?.tHead?.rows[0]?.cells[index]?.textContent?.trim() || '';
  }
});
stackLabeler.observe(document.documentElement, { childList: true, subtree: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
