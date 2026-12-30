import { useEffect, useMemo, useState } from 'react';
import type { Order } from '../types';

function midnight() {
  return new Date().setHours(0, 0, 0, 0);
}

/** Обновляем и открытую вкладку, и список после пробуждения телефона. */
export function useSalesDay() {
  const [start, setStart] = useState(midnight);
  const day = useMemo(() => {
    const next = new Date(start);
    return { start, end: next.setDate(next.getDate() + 1) };
  }, [start]);
  useEffect(() => {
    const refresh = () => setStart(midnight());
    const timer = window.setTimeout(refresh, Math.max(0, day.end - Date.now()));
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [day]);
  return day;
}

// Как в дневном отчёте: дата создания, включая ожидающие оплаты накладные.
export function soldToday(order: Order, day: ReturnType<typeof useSalesDay>) {
  const created = Date.parse(order.created_at);
  return order.status !== 'cancelled' && created >= day.start && created < day.end;
}
