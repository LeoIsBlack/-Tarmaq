import { useEffect, useRef, useState } from 'react';

/**
 * Плавно завершает стартовый экран загрузки Tarmaq (#tarmaq-splash из index.html),
 * доводя индикатор до 100 % и освобождая DOM.
 */
export function dismissBootSplash(): void {
  if (typeof window === 'undefined') return;
  const w = window as Window & { __dismissTarmaqSplash?: () => void };
  w.__dismissTarmaqSplash?.();
}

/**
 * Глобальный счётчик сетевых запросов Tarmaq.
 * Быстрые ответы (< 150 мс) не мелькают полоской, а любая долгая загрузка
 * сразу запускает плавную полоску прогресса вверху экрана.
 */
let pendingCount = 0;
const listeners = new Set<(busy: boolean) => void>();

function emit() {
  const busy = pendingCount > 0;
  for (const fn of listeners) fn(busy);
}

export function beginNetworkLoad(): () => void {
  pendingCount += 1;
  if (pendingCount === 1) emit();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    pendingCount = Math.max(0, pendingCount - 1);
    if (pendingCount === 0) emit();
  };
}

export function useNetworkBusy(): boolean {
  const [busy, setBusy] = useState(() => pendingCount > 0);
  useEffect(() => {
    setBusy(pendingCount > 0);
    listeners.add(setBusy);
    return () => {
      listeners.delete(setBusy);
    };
  }, []);
  return busy;
}

/**
 * Кривая прогресса «быстро к 95 %, затем очень медленно»:
 *  • за первые ~1,8 с полоска энергично доходит до 95 %, создавая ощущение живого отклика;
 *  • после 95 % ползёт к 99 % маленькими шагами, не замирая даже при долгой загрузке базы;
 *  • как только загрузка завершилась — долетает до 100 % и мягко скрывается.
 */
export function calcSmartProgress(elapsedMs: number): number {
  if (elapsedMs <= 0) return 12;
  const FAST_DURATION_MS = 1600;
  const FAST_TARGET = 95;
  if (elapsedMs < FAST_DURATION_MS) {
    const u = elapsedMs / FAST_DURATION_MS;
    const eased = 1 - Math.pow(1 - u, 3);
    return Math.round((12 + (FAST_TARGET - 12) * eased) * 10) / 10;
  }
  const slowElapsed = elapsedMs - FAST_DURATION_MS;
  const creep = 4.2 * (1 - Math.exp(-slowElapsed / 9000));
  return Math.min(99.2, Math.round((FAST_TARGET + creep) * 10) / 10);
}

export interface SmartProgressState {
  /** Показывать ли полоску сейчас (включая короткое завершение на 100 %) */
  visible: boolean;
  /** Текущее значение 0..100 */
  value: number;
  /** Загрузка уже закончилась, полоска доигрывает 100 % перед скрытием */
  finishing: boolean;
}

export function useSmartProgress(
  active: boolean,
  options?: {
    /** Задержка перед появлением, мс (0 — показать сразу; 150 — не мигать на мгновенных ответах) */
    delayMs?: number;
  }
): SmartProgressState {
  const delayMs = options?.delayMs ?? 0;
  const [state, setState] = useState<SmartProgressState>(() => ({
    visible: active && delayMs === 0,
    value: active && delayMs === 0 ? 12 : 0,
    finishing: false
  }));

  const startedAtRef = useRef<number>(active && delayMs === 0 ? performance.now() : 0);
  const visibleRef = useRef<boolean>(active && delayMs === 0);

  useEffect(() => {
    let delayTimer = 0;
    let tickTimer = 0;
    let hideTimer = 0;

    const startTicking = () => {
      startedAtRef.current = performance.now();
      visibleRef.current = true;
      setState({ visible: true, value: 12, finishing: false });
      tickTimer = window.setInterval(() => {
        const elapsed = performance.now() - startedAtRef.current;
        const next = calcSmartProgress(elapsed);
        setState((prev) => (prev.finishing ? prev : { visible: true, value: next, finishing: false }));
      }, 75);
    };

    if (active) {
      if (visibleRef.current) {
        // Новый запрос пришёл, пока предыдущая полоска ещё завершалась: продолжаем плавно
        startedAtRef.current = performance.now() - 220;
        setState((prev) => ({
          visible: true,
          value: prev.finishing || prev.value >= 95 ? 28 : Math.max(12, prev.value),
          finishing: false
        }));
        tickTimer = window.setInterval(() => {
          const elapsed = performance.now() - startedAtRef.current;
          setState({ visible: true, value: calcSmartProgress(elapsed), finishing: false });
        }, 75);
      } else if (delayMs <= 0) {
        startTicking();
      } else {
        delayTimer = window.setTimeout(startTicking, delayMs);
      }
    } else if (visibleRef.current) {
      // Доводим полоску до 100 % и плавно гасим
      setState({ visible: true, value: 100, finishing: true });
      hideTimer = window.setTimeout(() => {
        visibleRef.current = false;
        setState({ visible: false, value: 0, finishing: false });
      }, 340);
    } else {
      setState((prev) => (prev.visible ? { visible: false, value: 0, finishing: false } : prev));
    }

    return () => {
      if (delayTimer) window.clearTimeout(delayTimer);
      if (tickTimer) window.clearInterval(tickTimer);
      if (hideTimer) window.clearTimeout(hideTimer);
    };
  }, [active, delayMs]);

  return state;
}

