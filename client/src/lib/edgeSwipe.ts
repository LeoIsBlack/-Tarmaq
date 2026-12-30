import { markSwipeBack } from './iosNavigation';
import { editableField } from './native';

export const UNDER_SHIFT_PCT = 28;
export const UNDER_DIM_MAX = 0.16;
export const EASE_IOS = 'cubic-bezier(0.25, 0.76, 0.21, 1)';
const EDGE = 32;
const LOCK = 10;
const COMMIT = 0.35;
const VELOCITY_WINDOW = 80;

type Phase = 'start' | 'move' | 'finish' | 'cancel';

interface BackMotion {
  top: HTMLElement;
  under?: HTMLElement | null;
  dim?: HTMLElement | null;
  dimOpacity?: number;
  scroll?: HTMLElement | null;
  /** Экран, поверх которого начали свайп, ещё на месте. */
  valid: () => boolean;
  blocked?: () => boolean;
  onBlocked?: () => void;
  commit: () => void;
  cleanup?: () => void;
}

function ignoreTarget(target: EventTarget | null, x: number) {
  if (!(target instanceof Element)) return true;
  if (target.closest('.tabbar, .hold-btn, [role="slider"], input[type="range"], [data-no-swipe-back], [data-no-tab-swipe]')) return true;
  if (target.closest('[style*="swipe-travel: -"], .scroll-tabs, .t-chips')) return true;
  if (x > 16 && target.closest('input, textarea, select, [contenteditable="true"]')) return true;
  for (let el: Element | null = target; el && !el.matches('[data-stack-screen], [data-ios-page]'); el = el.parentElement) {
    if (el.scrollLeft > 2 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

/** Один жест для экранов стека, разделов и полноэкранных окон. Ведём слои без рендеров React. */
export function bindEdgeSwipe(host: HTMLElement, begin: () => BackMotion | null) {
  let origin: { x: number; y: number; locked: boolean } | null = null;
  let samples: { x: number; t: number }[] = [];
  let motion: BackMotion | null = null;
  let width = 0;
  let progress = 0;
  let scrollTop: number | undefined;
  let frame = 0;
  let timer = 0;
  let native = false;

  function start() {
    if (motion) return false;
    motion = begin();
    if (!motion) return false;
    const { top, under, dim, scroll } = motion;
    width = top.clientWidth || window.innerWidth;
    progress = 0;
    const field = editableField(document.activeElement);
    scrollTop = field || document.documentElement.classList.contains('kb-open') ? scroll?.scrollTop : undefined;
    field?.blur();
    for (const el of [top, under]) {
      if (!el) continue;
      el.style.transition = 'none';
      el.style.willChange = 'transform';
    }
    if (dim) dim.style.transition = 'none';
    paint();
    return true;
  }

  function paint() {
    frame = 0;
    if (!motion) return;
    const { top, under, dim, scroll } = motion;
    top.style.transform = `translate3d(${progress * 100}%, 0, 0)`;
    if (under) under.style.transform = `translate3d(${-UNDER_SHIFT_PCT * (1 - progress)}%, 0, 0)`;
    if (dim) dim.style.opacity = String((motion.dimOpacity ?? UNDER_DIM_MAX) * (1 - progress));
    if (scroll && scrollTop !== undefined && scroll.scrollTop !== scrollTop) scroll.scrollTop = scrollTop;
  }

  function move(p: number) {
    progress = Math.max(0, Math.min(1, p));
    if (!frame) frame = requestAnimationFrame(paint);
  }

  function stopTracking() {
    origin = null;
    samples = [];
  }

  function reset() {
    stopTracking();
    native = false;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    frame = timer = 0;
    const prev = motion;
    motion = null;
    if (!prev) return;
    for (const el of [prev.top, prev.under]) {
      if (!el) continue;
      el.style.transition = '';
      el.style.willChange = '';
      el.style.transform = '';
    }
    if (prev.dim) {
      prev.dim.style.transition = '';
      prev.dim.style.opacity = '';
    }
    prev.cleanup?.();
  }

  function finish(commit: boolean, velocity = 0) {
    stopTracking();
    if (!motion || timer) return;
    const current = motion;
    const { top, under, dim } = current;
    const canLeave = commit && current.valid();
    const blocked = canLeave && current.blocked?.();
    const leave = canLeave && !blocked;
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : Math.round(
      leave ? Math.max(180, 195 + (1 - progress) * 110 - Math.min(50, velocity * 35)) : 195 + progress * 100
    );
    if (frame) {
      cancelAnimationFrame(frame);
      paint();
    }
    const transition = `transform ${duration}ms ${EASE_IOS}`;
    top.style.transition = transition;
    if (under) under.style.transition = transition;
    if (dim) dim.style.transition = `opacity ${duration}ms ${EASE_IOS}`;
    progress = leave ? 1 : 0;
    paint();
    if (leave || blocked) markSwipeBack();
    timer = window.setTimeout(() => {
      const valid = current.valid();
      reset();
      if (!valid) return;
      if (blocked) current.onBlocked?.();
      else if (leave) current.commit();
    }, duration + 16);
  }

  function cancel() {
    finish(false);
  }

  function onStart(e: TouchEvent) {
    if (native) return;
    if (e.touches.length !== 1) return cancel();
    const t = e.touches[0];
    if (motion || t.clientX > EDGE || ignoreTarget(e.target, t.clientX)) return;
    origin = { x: t.clientX, y: t.clientY, locked: false };
    samples = [{ x: t.clientX, t: e.timeStamp }];
  }

  function onMove(e: TouchEvent) {
    if (!origin || native || timer) return;
    if (e.touches.length !== 1) return cancel();
    const { clientX: x, clientY: y } = e.touches[0];
    if (!origin.locked) {
      if (e.defaultPrevented) return cancel();
      const dx = x - origin.x;
      const dy = Math.abs(y - origin.y);
      if (Math.max(Math.abs(dx), dy) < LOCK) return;
      if (dx <= dy * 1.25) return cancel();
      origin.locked = true;
      // Быстрый жест может прийти одним touchmove. Считаем от точки касания.
      start();
    }
    // В том числе на главной: браузер не должен уходить за пределы приложения.
    if (e.cancelable) e.preventDefault();
    if (!motion) return;
    samples.push({ x, t: e.timeStamp });
    while (samples.length > 1 && samples[0].t < e.timeStamp - VELOCITY_WINDOW) samples.shift();
    move((x - origin.x) / width);
  }

  function onEnd(e: TouchEvent) {
    if (!origin || native) return;
    if (!motion) return cancel();
    const first = samples[0];
    const last = samples[samples.length - 1];
    const speed = last && last.t - first.t >= 10 && e.timeStamp - last.t < 75
      ? (last.x - first.x) / (last.t - first.t) : 0;
    const dx = (e.changedTouches[0]?.clientX ?? origin.x + progress * width) - origin.x;
    finish(speed > -0.15 && (dx > width * COMMIT || (dx >= 28 && speed >= 0.45)), speed);
  }

  function onNativeEdge(phase: Phase, p: number, velocity: number) {
    if (phase === 'start') {
      if (!start()) return false;
      native = true;
    }
    if (!native || !motion || timer) return false;
    if (phase === 'start' || phase === 'move') move(p);
    else {
      const speed = velocity * width / 1000;
      finish(phase === 'finish' && (p > COMMIT || speed >= 0.45), speed);
    }
    return true;
  }

  host.addEventListener('touchstart', onStart, { passive: true });
  // WebKit определяет, кто обрабатывает жест, уже при касании. Подписка
  // внутри touchstart запаздывает на страницах с прокруткой через #root.
  host.addEventListener('touchmove', onMove, { passive: false });
  host.addEventListener('touchend', onEnd, { passive: true });
  host.addEventListener('touchcancel', cancel, { passive: true });
  window.addEventListener('blur', cancel);
  window.addEventListener('orientationchange', cancel);
  return {
    onNativeEdge,
    dispose() {
      host.removeEventListener('touchstart', onStart);
      host.removeEventListener('touchmove', onMove);
      host.removeEventListener('touchend', onEnd);
      host.removeEventListener('touchcancel', cancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('orientationchange', cancel);
      reset();
    }
  };
}
