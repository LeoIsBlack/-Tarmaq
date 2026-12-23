import { useEffect, useRef, type ButtonHTMLAttributes, type RefObject } from 'react';
import { haptic } from '../lib/haptics';
import { prefersReducedMotion } from './ui';

const HOLD_DELAY = 380;

/** Чем дольше держат, тем крупнее шаг: 1, потом по 5, по 10 и по 50 — ровными числами */
const stride = (tick: number) => (tick <= 20 ? 1 : tick <= 32 ? 5 : tick <= 60 ? 10 : 50);

/**
 * Следующее количество для «+» и «−». size — шаг удержания: 72 вниз по 5 даёт 70, 65, 60…
 */
export function stepTo(have: number, dir: 1 | -1, size: number): number {
  if (size <= 1) return have + dir;
  return dir > 0 ? (Math.floor(have / size) + 1) * size : (Math.ceil(have / size) - 1) * size;
}

/**
 * Кнопка «+» или «−»: нажали — один шаг, держат — счёт бежит и ускоряется.
 * onStep(size, held) меняет число; вернул false — дальше некуда, счёт останавливается.
 */
export function HoldButton({
  onStep,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'type'> & { onStep: (size: number, held: boolean) => boolean | void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const stepRef = useRef(onStep);
  stepRef.current = onStep;
  const timer = useRef(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  /** Счёт уже побежал: нажатие после отпускания — не ещё один шаг, а палец не листает страницу */
  const running = useRef(false);
  const held = useRef(false);

  const stop = () => {
    window.clearTimeout(timer.current);
    start.current = null;
    running.current = false;
  };

  const run = (tick: number) => {
    const el = ref.current;
    if (!el?.isConnected || el.disabled) {
      if (running.current) haptic('limit');
      return stop();
    }
    running.current = true;
    held.current = true;
    if (stepRef.current(stride(tick), true) === false) {
      haptic('limit');
      return stop();
    }
    haptic('tick');
    timer.current = window.setTimeout(() => run(tick + 1), Math.max(60, 130 - tick * 7));
  };

  useEffect(() => {
    const el = ref.current;
    // Пока счёт бежит, палец может чуть сползти: страница не должна поехать и оборвать его
    const onMove = (e: TouchEvent) => {
      if (running.current && e.cancelable) e.preventDefault();
    };
    el?.addEventListener('touchmove', onMove, { passive: false });
    const onUp = () => {
      stop();
      // Нажатие, которое браузер пришлёт следом, пропускаем; следующее с клавиатуры — уже нет
      window.setTimeout(() => {
        held.current = false;
      }, 60);
    };
    // Отпустили мимо кнопки или свернули приложение
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('blur', stop);
    return () => {
      stop();
      el?.removeEventListener('touchmove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', stop);
    };
  }, []);

  return (
    <button
      {...rest}
      ref={ref}
      type="button"
      className={`hold-btn ${rest.className ?? ''}`}
      onPointerDown={(e) => {
        held.current = false;
        if (e.button !== 0 || !e.isPrimary) return;
        window.clearTimeout(timer.current);
        start.current = { x: e.clientX, y: e.clientY };
        timer.current = window.setTimeout(() => run(1), HOLD_DELAY);
      }}
      onPointerMove={(e) => {
        const from = start.current;
        if (from && !running.current && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 10) stop();
      }}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        if (held.current) {
          held.current = false;
          return;
        }
        haptic(stepRef.current(1, false) === false ? 'limit' : 'tap');
      }}
    />
  );
}

/** Число сменилось — коротко подскакивает: выросло — снизу вверх, уменьшилось — сверху вниз */
export function useNumberPop(ref: RefObject<HTMLElement | null>, value: number) {
  const prev = useRef(value);
  useEffect(() => {
    const up = value > prev.current;
    const changed = value !== prev.current;
    prev.current = value;
    const el = ref.current;
    if (!changed || !el?.animate || prefersReducedMotion() || document.activeElement === el) return;
    const from = up ? 7 : -7;
    el.animate(
      [
        { transform: `translateY(${from}px) scale(0.9)`, opacity: 0.35 },
        { transform: 'translateY(0) scale(1.16)', opacity: 1, offset: 0.55 },
        { transform: 'none', opacity: 1 }
      ],
      { duration: 190, easing: 'ease-out' }
    );
  }, [ref, value]);
}
