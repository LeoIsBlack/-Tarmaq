import { useEffect, useEffectEvent, useSyncExternalStore, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { openOverlays } from '../lib/back';
import { haptic } from '../lib/haptics';

// Свайп вкладок работает только при касании самого нижнего меню-бара.
const DRAG_START_PX = 8;
const TAP_SLOP = 8;

// Вкладка под пальцем. Отдельно от состояния приложения: на неё откликаются только кнопки меню, а не все экраны
let hovered: number | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
function setHovered(next: number | null) {
  if (next === hovered) return;
  hovered = next;
  listeners.forEach((l) => l());
}

/** Номер вкладки под пальцем; null — по меню не ведут */
export const useScrubbedTab = () => useSyncExternalStore(subscribe, () => hovered);

interface Stop {
  idx: number;
  center: number;
}

export function useTabbarScrub({
  enabled, nested, navRef, pillRef, activeIndex, restTransform, onPick
}: {
  enabled: boolean;
  nested: boolean;
  navRef: RefObject<HTMLElement | null>;
  pillRef: RefObject<HTMLElement | null>;
  activeIndex: number;
  restTransform: (idx: number) => string;
  onPick: (idx: number) => void;
}) {
  const settle = useEffectEvent((pill: HTMLElement, target: number | null) => {
    pill.style.transform = restTransform(target ?? activeIndex);
    flushSync(() => {
      if (target !== null) onPick(target);
      setHovered(null);
    });
  });

  useEffect(() => {
    const nav = navRef.current;
    const pill = pillRef.current;
    if (!enabled || !nav || !pill) return;

    let start: PointerEvent | null = null;
    let fromBar = false;
    let leftTapArea = false;
    let stops: Stop[] = [];
    let half = 0;
    let suppressUntil = 0;

    const finish = (pick: boolean) => {
      start = null;
      if (!stops.length) return;
      stops = [];
      suppressUntil = performance.now() + 400;
      nav.removeAttribute('data-scrubbing');
      settle(pill, pick ? hovered : null);
    };
    const cancel = () => finish(false);

    const down = (e: PointerEvent) => {
      if (!e.isPrimary) return cancel();
      suppressUntil = 0;
      if (e.button !== 0 || !(e.target instanceof Element) || !nav.offsetWidth) return;
      // Если палец не касается самого нижнего меню-бара — вкладки не свайпаются
      if (!nav.contains(e.target)) return;
      fromBar = true;
      leftTapArea = false;
      if (openOverlays('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-screen-stack], [data-fullscreen-page]').length) return;
      start = e;
    };

    // Координата непрерывна, а ближайший раздел выбирается только среди кнопок с data-tab-idx.
    const track = (clientX: number) => {
      // Доли ширины остаются верными и при касании в середине анимации панели.
      const box = nav.getBoundingClientRect();
      const pointer = (clientX - box.left) / box.width;
      const x = Math.max(stops[0].center, Math.min(stops[stops.length - 1].center, pointer));
      const nearest = stops.reduce((a, b) => Math.abs(b.center - x) < Math.abs(a.center - x) ? b : a);
      pill.style.transform = `translate3d(${(x - half) * 100}cqw, 0, 0)`;
      if (nearest.idx !== (hovered ?? activeIndex)) haptic('tick');
      setHovered(nearest.idx);
    };

    const move = (e: PointerEvent) => {
      if (!start || start.pointerId !== e.pointerId) return;
      if (!stops.length) {
        const dx = Math.abs(e.clientX - start.clientX);
        const dy = Math.abs(e.clientY - start.clientY);
        // На панели палец может уйти вверх и продолжить движение вбок.
        // На странице ждём горизонтального движения. При реальной прокрутке
        // браузер сам прервёт отслеживание через pointercancel.
        if (dy >= TAP_SLOP) leftTapArea = true;
        if (dx < DRAG_START_PX || (!fromBar && dy > dx)) return;
        const box = nav.getBoundingClientRect();
        half = pill.getBoundingClientRect().width / box.width / 2;
        stops = Array.from(nav.querySelectorAll<HTMLElement>('[data-tab-idx]'), (button) => {
          const r = button.getBoundingClientRect();
          return { idx: Number(button.dataset.tabIdx), center: (r.left + r.width / 2 - box.left) / box.width };
        });
        if (!stops.length) return cancel();
        try {
          if (e.buttons) nav.setPointerCapture(e.pointerId);
        } catch {
          // Окно продолжает слушать события и без захвата указателя.
        }
        nav.setAttribute('data-scrubbing', 'true');
      }
      track(e.clientX);
    };
    // Внутри прокручиваемых списков браузер иначе отменяет pointermove.
    const keepDrag = (e: TouchEvent) => {
      if (stops.length && e.cancelable) e.preventDefault();
    };
    const up = (e: PointerEvent) => {
      if (start?.pointerId !== e.pointerId) return;
      // Короткий быстрый жест может завершиться между двумя кадрами.
      move(e);
      if (fromBar && leftTapArea && !stops.length) suppressUntil = performance.now() + 400;
      finish(true);
    };
    const click = (e: MouseEvent) => {
      if (!e.detail || performance.now() >= suppressUntil) return;
      suppressUntil = 0;
      e.preventDefault();
      e.stopPropagation();
    };

    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    window.addEventListener('pointerdown', down, options);
    window.addEventListener('pointermove', move, options);
    window.addEventListener('touchmove', keepDrag, { ...options, passive: false });
    window.addEventListener('pointerup', up, options);
    window.addEventListener('pointercancel', cancel, options);
    window.addEventListener('click', click, options);
    // Потеря фокуса отдельной кнопкой не означает выход из приложения.
    window.addEventListener('blur', cancel, { signal: controller.signal });
    window.addEventListener('resize', cancel, options);
    return () => {
      controller.abort();
      nav.removeAttribute('data-scrubbing');
      setHovered(null);
    };
  }, [enabled, nested, activeIndex, navRef, pillRef]);
}
