import { cleanStr } from './catalog.js';

// Один разбор периода для сводки, полного отчёта и кабинета: иначе одни и те же числа считались бы за разное время
export function reportRange(query) {
  const period = cleanStr(query.period, 'month');
  const fromQ = cleanStr(query.from);
  const toQ = cleanStr(query.to);
  const now = Date.now();
  let cutoffIso = null;
  let untilIso = null;
  if (fromQ && /^\d{4}-\d{2}-\d{2}$/.test(fromQ)) {
    cutoffIso = new Date(`${fromQ}T00:00:00`).toISOString();
  } else if (period === 'day') {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    cutoffIso = d.toISOString();
  } else if (period === 'week') {
    cutoffIso = new Date(now - 7 * 24 * 3600 * 1000).toISOString();
  } else if (period === 'month') {
    cutoffIso = new Date(now - 30 * 24 * 3600 * 1000).toISOString();
  }
  if (toQ && /^\d{4}-\d{2}-\d{2}$/.test(toQ)) {
    untilIso = new Date(`${toQ}T23:59:59.999`).toISOString();
  }
  const inRange = (iso) => {
    if (!iso) return false;
    if (cutoffIso && iso < cutoffIso) return false;
    if (untilIso && iso > untilIso) return false;
    return true;
  };
  // Для SQL: границы без NULL, чтобы условие было одним выражением
  const sqlFrom = cutoffIso || '0000';
  const sqlTo = untilIso || '9999';
  return { period, cutoffIso, untilIso, inRange, sqlFrom, sqlTo };
}
