import { useLayoutEffect, useRef, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';

const phone = () => window.matchMedia('(max-width: 639.98px)').matches;
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

type Drag = {
  id: number;
  trigger: boolean;
  start: number;
  origin: number;
  last: number;
  time: number;
  speed: number;
  moved: boolean;
  travel: number;
};

/** Координата в долях высоты панели. 0 — открыта, 1 — за нижней границей экрана. */
export function useSwipeSheet(open: boolean, show: (() => void) | null, hide: () => void, busy: boolean) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const shadeRef = useRef<HTMLElement>(null);
  const state = useRef({
    y: 1, target: 0, drag: null as Drag | null, skipClick: false,
    animation: null as Animation | null, fade: null as Animation | null
  });
  const motion = state.current;
  const hideRef = useRef(hide);
  hideRef.current = hide;

  // При прерывании считываем реальное положение панели только один раз.
  function stop(freeze = false) {
    if (!motion.animation) return;
    const sheet = sheetRef.current;
    if (freeze && sheet) {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(sheet).transform);
      paint(matrix.m42 / (sheet.offsetHeight || 1) + 1 - matrix.m22);
    }
    motion.animation.cancel();
    motion.fade?.cancel();
    motion.animation = motion.fade = null;
    sheet?.removeAttribute('data-moving');
  }

  function transform(y: number) {
    return 'translate3d(0, ' + Math.max(0, y) * 100 + '%, 0) scaleY(' + (1 - Math.min(0, y)) + ')';
  }

  function paint(y: number) {
    const sheet = sheetRef.current;
    if (!sheet) return;
    motion.y = y;
    sheet.style.transform = y === 0 ? '' : transform(y);
    if (shadeRef.current) shadeRef.current.style.opacity = y > 0 ? String(1 - y) : '';
  }

  function settle(target: number, speed = 0) {
    stop(true);
    motion.target = target;
    const start = motion.y;
    const sheet = sheetRef.current;
    if (!sheet) return;
    const height = sheet.offsetHeight || 1;
    const distance = start - target;
    const finish = () => {
      stop();
      paint(target);
      if (target === 1) hideRef.current();
    };
    if (reduced() || !sheet.animate || (Math.abs(distance) < 0.001 && speed >= -0.2)) return finish();

    // Аналитическое решение затухающей пружины. Для нажатия затухание
    // критическое, для взмаха вверх зависит от скорости отпускания.
    const impulse = target === 0 ? clamp((-speed - 0.2) / 1.25, 0, 1) : 0;
    const damping = 1 - impulse * 0.25;
    const omega = target === 0 ? 19 : 24;
    const decay = damping * omega;
    const freq = omega * Math.sqrt(1 - damping * damping);
    const velocity = clamp(speed * 1000 / height, -8, 8);
    // Браузер интерполирует движение по времени с частотой экрана.
    // Во время анимации не меняем стили из JS и не пересчитываем дерево панели.
    const duration = target === 0 ? 530 : 420;
    const steps = Math.ceil(duration * 120 / 1000);
    const positions = Array.from({ length: steps + 1 }, (_, i) => {
      if (i === steps) return target;
      const t = duration * i / (steps * 1000);
      const wave = freq > 0 ? Math.sin(freq * t) / freq : t;
      const y = target + Math.exp(-decay * t) *
        (distance * Math.cos(freq * t) + (velocity + decay * distance) * wave);
      return clamp(y, -0.045, 1);
    });
    sheet.toggleAttribute('data-moving', true);
    const timing = { duration, fill: 'forwards' as const };
    const animation = sheet.animate({ transform: positions.map(transform) }, timing);
    motion.animation = animation;
    motion.fade = shadeRef.current?.animate({ opacity: positions.map(y => clamp(1 - y, 0, 1)) }, timing) ?? null;
    animation.onfinish = () => {
      if (motion.animation === animation) finish();
    };
  }

  useLayoutEffect(() => {
    if (!open || !phone()) return;
    paint(1);
    if (!motion.drag) settle(0);
    const resize = () => {
      if (!phone()) {
        stop();
        motion.drag = null;
        paint(0);
      }
    };
    window.addEventListener('resize', resize);
    return () => {
      stop();
      motion.drag = null;
      window.removeEventListener('resize', resize);
    };
  }, [open]);

  function down(e: PointerEvent<HTMLElement>, trigger: boolean) {
    if (!phone() || busy || !e.isPrimary || e.button !== 0 || motion.drag) return;
    if (!trigger) {
      const target = e.target as Element;
      if (!e.currentTarget.contains(target) || target.closest('button, input')) return;
      if (!motion.animation && !target.closest('.ios-sheet-grab')) return;
    }
    motion.skipClick = false;
    stop(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    motion.drag = {
      id: e.pointerId, trigger, start: e.clientY, origin: trigger ? 1 : Math.max(0, motion.y),
      last: e.clientY, time: e.timeStamp, speed: 0, moved: false, travel: 0
    };
  }

  function move(e: PointerEvent<HTMLElement>) {
    const drag = motion.drag;
    if (!drag || drag.id !== e.pointerId || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const dy = e.clientY - drag.start;
    if (!drag.moved) {
      if (Math.abs(dy) < 5) return;
      drag.moved = true;
      motion.skipClick = drag.trigger;
    }
    if (drag.trigger && show && !sheetRef.current && dy < 0) flushSync(show);
    const sheet = sheetRef.current;
    if (!sheet) return;
    const dt = Math.max(1, e.timeStamp - drag.time);
    const speed = (e.clientY - drag.last) / dt;
    drag.speed = dt > 80 || speed * drag.speed <= 0 ? speed : 0.35 * drag.speed + 0.65 * speed;
    drag.last = e.clientY;
    drag.time = e.timeStamp;
    // У аватара наверху экрана для взмаха меньше места, чем у нижней ручки.
    if (!drag.travel) {
      const height = sheet.offsetHeight || 1;
      drag.travel = drag.trigger ? Math.min(height, Math.max(1, drag.start)) : height;
    }
    paint(clamp(drag.origin + dy / drag.travel, 0, 1));
  }

  function release(y: number, speed: number, cancelled: boolean) {
    const close = speed > 0.35 || (speed >= -0.35 && y > 0.5);
    settle(cancelled || busy ? 0 : Number(close), cancelled ? 0 : speed);
  }

  function end(e: PointerEvent<HTMLElement>) {
    const drag = motion.drag;
    if (!drag || drag.id !== e.pointerId) return;
    motion.drag = null;
    if (!sheetRef.current) return;
    if (!drag.moved) return settle(motion.target);
    const speed = e.timeStamp - drag.time > 90 ? 0 : drag.speed;
    if (e.type === 'pointercancel' && drag.trigger) settle(1);
    else release(motion.y, speed, e.type === 'pointercancel');
  }

  const events = { onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end };
  return {
    sheetRef,
    shadeRef,
    trigger: {
      ...events,
      'data-native-press': '',
      onPointerDown: (e: PointerEvent<HTMLElement>) => down(e, true),
      onClick: (e: React.MouseEvent) => {
        if (!open && (!motion.skipClick || e.detail === 0)) show?.();
        motion.skipClick = false;
      }
    },
    panel: { ...events, onPointerDown: (e: PointerEvent<HTMLElement>) => down(e, false) },
    hasPointer: () => Boolean(motion.drag),
    dragBody(dy: number) {
      stop();
      paint(clamp(dy / (sheetRef.current?.offsetHeight || 1), 0, 1));
    },
    releaseBody(speed: number, cancelled: boolean) {
      release(motion.y, speed, cancelled);
    },
    dismiss() {
      if (busy) return;
      if (phone()) settle(1);
      else hideRef.current();
    },
    finishDismiss: hide
  };
}
