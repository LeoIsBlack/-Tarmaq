import { useEffect, useRef, useSyncExternalStore, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { haptic } from '../lib/haptics';

/** Меньше — это обычное нажатие */
const START_PX = 8;
/** Палец ушёл выше меню на столько — отмена, подсветка возвращается к открытой вкладке */
const AWAY_PX = 72;
/** Какую часть пути до пальца подсветка проходит за кадр */
const FOLLOW = 0.38;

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

interface Gesture {
  id: number;
  startX: number;
  startY: number;
  active: boolean;
  navTop: number;
  /** Куда ставить подсветку для каждой вкладки, px от левого края меню */
  stops: { idx: number; x: number }[];
  half: number;
  navLeft: number;
  x: number;
  aim: number;
  raf: number;
}

/**
 * Палец ведёт по нижнему меню, подсветка едет за ним, раздел открывается один раз — когда палец отпустили.
 * Кнопка сканера не вкладка: подсветка проходит мимо, а протяжка по ней сканер не открывает.
 */
export function useTabbarScrub({
  navRef,
  pillRef,
  activeIndex,
  restTransform,
  onPick
}: {
  navRef: RefObject<HTMLElement | null>;
  pillRef: RefObject<HTMLElement | null>;
  activeIndex: number;
  /** Где подсветка стоит в покое для вкладки */
  restTransform: (idx: number) => string;
  onPick: (idx: number) => void;
}) {
  const gesture = useRef<Gesture | null>(null);
  const swallowClickUntil = useRef(0);

  const finish = (pick: boolean) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g?.active) return;
    window.cancelAnimationFrame(g.raf);
    swallowClickUntil.current = performance.now() + 400;
    const target = pick && hovered !== null ? hovered : activeIndex;
    navRef.current?.removeAttribute('data-scrubbing');
    const pill = pillRef.current;
    if (pill) {
      pill.style.transition = '';
      pill.style.transform = restTransform(target);
    }
    // Вкладка и подсветка меняются одним кадром: значок не мигает прежним разделом
    flushSync(() => {
      if (target !== activeIndex) onPick(target);
      setHovered(null);
    });
  };

  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(() => {
    const cancel = () => finishRef.current(false);
    window.addEventListener('resize', cancel);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('resize', cancel);
      window.removeEventListener('blur', cancel);
      if (gesture.current) window.cancelAnimationFrame(gesture.current.raf);
      gesture.current = null;
      setHovered(null);
    };
  }, []);

  const begin = (g: Gesture) => {
    const nav = navRef.current;
    const pill = pillRef.current;
    if (!nav || !pill) return false;
    const box = nav.getBoundingClientRect();
    const pillBox = pill.getBoundingClientRect();
    g.navLeft = box.left;
    g.navTop = box.top;
    g.half = pill.offsetWidth / 2;
    g.stops = Array.from(nav.querySelectorAll<HTMLElement>('[data-tab-idx]')).map((el) => {
      const r = el.getBoundingClientRect();
      return { idx: Number(el.dataset.tabIdx), x: r.left + r.width / 2 - box.left - g.half };
    });
    if (g.stops.length === 0) return false;
    g.x = pillBox.left - box.left;
    g.aim = g.x;
    g.active = true;
    try {
      nav.setPointerCapture(g.id);
    } catch {
      // палец уже убрали
    }
    nav.setAttribute('data-scrubbing', 'true');
    pill.style.transition = 'none';
    const follow = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : FOLLOW;
    const step = () => {
      const left = g.aim - g.x;
      g.x = Math.abs(left) < 0.3 ? g.aim : g.x + left * follow;
      pill.style.transform = `translate3d(${g.x.toFixed(1)}px, 0, 0)`;
      g.raf = window.requestAnimationFrame(step);
    };
    g.raf = window.requestAnimationFrame(step);
    return true;
  };

  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      // Новое касание: щелчок от него настоящий
      if (e.isPrimary) swallowClickUntil.current = 0;
      if (!e.isPrimary || e.button !== 0 || gesture.current) return;
      gesture.current = {
        id: e.pointerId, startX: e.clientX, startY: e.clientY,
        active: false, navTop: 0, navLeft: 0, half: 0, stops: [], x: 0, aim: 0, raf: 0
      };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const g = gesture.current;
      if (!g || e.pointerId !== g.id) return;
      if (!g.active && (Math.abs(e.clientX - g.startX) < START_PX || !begin(g))) return;
      const away = e.clientY < g.navTop - AWAY_PX;
      const at = e.clientX - g.navLeft - g.half;
      const nearest = away
        ? g.stops.find((s) => s.idx === activeIndex) ?? g.stops[0]
        : g.stops.reduce((a, b) => (Math.abs(b.x - at) < Math.abs(a.x - at) ? b : a));
      g.aim = away ? nearest.x : Math.max(g.stops[0].x, Math.min(g.stops[g.stops.length - 1].x, at));
      if (nearest.idx !== (hovered ?? activeIndex)) haptic('tick');
      setHovered(nearest.idx);
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerId === gesture.current?.id) finish(true);
    },
    onPointerCancel: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerId === gesture.current?.id) finish(false);
    },
    // Мышь отпустили за пределами меню, не начав вести
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerId === gesture.current?.id && !gesture.current.active) gesture.current = null;
    },
    onClickCapture: (e: MouseEvent<HTMLElement>) => {
      if (performance.now() > swallowClickUntil.current) return;
      swallowClickUntil.current = 0;
      e.preventDefault();
      e.stopPropagation();
    }
  };
}
