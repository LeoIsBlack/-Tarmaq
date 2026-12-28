import type { Role } from '../types';
import { openOverlays, pageDepth, type ShellPage } from './back';
import { getActiveStackController, requestAppBack } from './router';

function appleDevice(): boolean {
  return (
    document.documentElement.dataset.app === 'ios' ||
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

const isMainTab = (role?: string) =>
  role === 'invoice' || role === 'products' || role === 'office';

export function isHomeTabTransition(from: Role | undefined, to: Role): boolean {
  return (from === 'home' && isMainTab(to)) || (to === 'home' && isMainTab(from));
}

export const iosHomeScroll = () => 0;

/**
 * Заглушка для обратной совместимости: DOM страницы и нижнее меню больше никогда не клонируются,
 * чтобы старый экран, шапка и таббар не дублировались поверх нового.
 */
export function captureIosPage(_role: Role): void {
  // Намеренно пусто: у каждой вкладки свой живой экземпляр в DOM, а вложенные разделы идут через ScreenStack.
}

export function useIosNavigation(_role: Role, _page: ShellPage | null, _inHomeFlow = false): void {
  // Переключение вкладок происходит на месте без клонирования экрана и без выезда справа.
}

type Phase = 'start' | 'move' | 'finish' | 'cancel';

let lastTouchEnd = -Infinity;

export function legacyIosBack(): boolean {
  if (getActiveStackController()?.depth) return requestAppBack('system');
  return performance.now() - lastTouchEnd < 350 || iosBack();
}

/** Единый возврат для кнопки «Назад» в шапке и вложенных окон */
export function iosBack(leave?: () => void): boolean {
  if (getActiveStackController()?.depth && !leave) return requestAppBack('ui');
  if (leave) {
    leave();
    return true;
  }
  return requestAppBack('ui');
}

/** Совместимость с нативным мостом края (если старый билд iOS-оболочки шлёт edgeBack) */
export function edgeBack(phase: Phase, progress: number, velocity = 0): void {
  const stackCtrl = getActiveStackController();
  if (stackCtrl?.depth && stackCtrl.onNativeEdge?.(phase, progress, velocity)) return;
  if (phase === 'finish' && (progress >= 0.35 || velocity > 1.1)) {
    requestAppBack('swipe');
  }
}

function canSwipeBackNested(): boolean {
  // ScreenStack сам обрабатывает свой 1-в-1 свайп от левого края
  if (document.querySelector('[data-screen-stack]')) return false;
  // Если открыто модальное окно или меню (кроме полноэкранного листа data-fullscreen-page), свайп назад не запускаем
  const overlays = openOverlays('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]');
  if (overlays.length > 0) {
    const top = overlays[overlays.length - 1];
    return top instanceof HTMLElement && top.hasAttribute('data-fullscreen-page');
  }
  // Внутри открытой подстраницы раздела (useShellPage) или не-вкладочного раздела (Склад, Приёмка, Кабинет и т.д.)
  if (pageDepth() > 0) return true;
  const page = document.querySelector<HTMLElement>('#app-shell > [data-ios-page]');
  return Boolean(page && !page.hasAttribute('data-is-tab'));
}

function shouldIgnoreEdgeTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  if (target.closest('input, textarea, select, [contenteditable], [role="slider"], .hold-btn, .tabbar, .ios-sheet-grab')) {
    return true;
  }
  for (let el: Element | null = target; el && !el.hasAttribute('data-ios-page'); el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(el).overflowX)) {
      if (el.scrollLeft > 2) return true;
    }
  }
  return false;
}

/**
 * Лёгкий жест возврата от левого края (<= 30 px) для внутренних подстраниц useShellPage
 * и не-вкладочных разделов, когда ScreenStack не открыт. Корневые вкладки не затрагивает.
 */
export function installIosSwipe(): void {
  if (!appleDevice()) return;
  const EDGE_PX = 30;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastTime = 0;
  let speed = 0;
  let tracking = false;
  let locked = false;

  const reset = () => {
    window.removeEventListener('touchmove', onMove);
    window.removeEventListener('touchend', onEnd);
    tracking = false;
    locked = false;
  };

  function onMove(e: TouchEvent) {
    if (!tracking || e.touches.length !== 1) return reset();
    const touch = e.touches[0];
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    if (!locked) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
      if (dx <= 0 || dx <= Math.abs(dy) * 1.25 || !canSwipeBackNested()) return reset();
      locked = true;
    }
    if (e.cancelable) e.preventDefault();
    speed = (touch.clientX - lastX) / Math.max(1, e.timeStamp - lastTime);
    lastX = touch.clientX;
    lastTime = e.timeStamp;
  }

  function onEnd(e: TouchEvent) {
    if (tracking && locked) {
      lastTouchEnd = performance.now();
      const width = window.innerWidth || 375;
      const ratio = (lastX - startX) / width;
      const recentFlick = e.timeStamp - lastTime < 90 && speed >= 0.45 && lastX - startX >= 28;
      if (ratio >= 0.35 || recentFlick) {
        requestAppBack('swipe');
      }
    }
    reset();
  }

  window.addEventListener(
    'touchstart',
    (e) => {
      reset();
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      if (touch.clientX > EDGE_PX) return;
      if (!canSwipeBackNested() || shouldIgnoreEdgeTarget(e.target)) return;
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = touch.clientX;
      lastTime = e.timeStamp;
      speed = 0;
      tracking = true;
      window.addEventListener('touchmove', onMove, { passive: false });
      window.addEventListener('touchend', onEnd, { passive: true });
    },
    { passive: true }
  );

  window.addEventListener('touchcancel', reset, { passive: true });
  window.addEventListener('blur', reset);
}
