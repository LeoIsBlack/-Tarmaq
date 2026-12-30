import { useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { haptic } from '../lib/haptics';

interface UseTabPagerOptions {
  pagerRef: RefObject<HTMLDivElement | null>;
  paneRefs: MutableRefObject<(HTMLDivElement | null)[]>;
  activeIndex: number;
  mounted: boolean;
  enabled: boolean;
  onRefresh: () => Promise<void>;
}

const PULL_THRESHOLD = 56;
const PULL_MAX = 84;

function hasOpenOverlay(): boolean {
  return Boolean(
    document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-screen-stack]')
  );
}

function ignoreTouchTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable], [role="slider"], .hold-btn, .tabbar, .ios-sheet-grab, .scroll-tabs, .t-chips, [data-no-tab-swipe], [class*="swipe-action"]'
    )
  );
}

/** Строка сдвинута пальцем, под ней видны кнопки */
export function isSwipeRowOpen(row: Element): boolean {
  const content = row.querySelector('[data-swipe-panel]')?.parentElement;
  return Boolean(content) && Math.abs(content!.getBoundingClientRect().left - row.getBoundingClientRect().left) > 1;
}

/**
 * Контейнер основных вкладок:
 *  • вкладки переключаются на месте без выезда справа и без показа двух панелей одновременно;
 *  • у каждой вкладки свой контейнер прокрутки;
 *  • потягивание вниз на самом верху активной вкладки запускает pull-to-refresh.
 */
export function useTabPager({
  pagerRef,
  paneRefs,
  activeIndex,
  mounted,
  enabled,
  onRefresh
}: UseTabPagerOptions) {
  const [pullPx, setPullPx] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const optsRef = useRef({ activeIndex, enabled, onRefresh, refreshing });
  optsRef.current = { activeIndex, enabled, onRefresh, refreshing };

  useEffect(() => {
    const pager = pagerRef.current;
    if (!mounted || !pager) return;

    let startX = 0;
    let startY = 0;
    let startScrollTop = 0;
    let axis: 'none' | 'y' | 'cancelled' = 'none';
    let dragActive = false;
    let pullTicked = false;
    let currentPull = 0;

    const resetDragState = () => {
      dragActive = false;
      axis = 'none';
      pullTicked = false;
      currentPull = 0;
    };

    const onTouchStart = (e: TouchEvent) => {
      const opts = optsRef.current;
      if (!opts.enabled || opts.refreshing || e.touches.length !== 1 || hasOpenOverlay()) return;
      if (ignoreTouchTarget(e.target)) return;

      const activePane = paneRefs.current[opts.activeIndex];
      if (!activePane || activePane.scrollTop > 0) return;

      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      startScrollTop = activePane.scrollTop;
      axis = 'none';
      pullTicked = false;
      currentPull = 0;
      dragActive = true;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!dragActive || e.touches.length !== 1) return;
      if (e.defaultPrevented) {
        if (axis === 'y') setPullPx(0);
        resetDragState();
        return;
      }
      const opts = optsRef.current;
      const currentPane = paneRefs.current[opts.activeIndex];

      if (!opts.enabled || !currentPane || hasOpenOverlay()) {
        if (axis === 'y') setPullPx(0);
        resetDragState();
        return;
      }

      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (axis === 'none') {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
        if (startScrollTop <= 0 && currentPane.scrollTop <= 0 && dy > 10 && dy > Math.abs(dx) * 1.4) {
          axis = 'y';
        } else {
          axis = 'cancelled';
          resetDragState();
          return;
        }
      }

      if (axis === 'y') {
        if (dy <= 0) {
          currentPull = 0;
          setPullPx(0);
          return;
        }
        if (e.cancelable) e.preventDefault();
        currentPull = Math.min(PULL_MAX, (dy - 10) * 0.45);
        setPullPx(currentPull);
        const ready = currentPull >= PULL_THRESHOLD;
        if (ready && !pullTicked) {
          pullTicked = true;
          haptic('tick');
        } else if (!ready) {
          pullTicked = false;
        }
      }
    };

    const finishGesture = (cancelled: boolean) => {
      if (!dragActive) return;
      const opts = optsRef.current;

      if (axis === 'y') {
        const shouldRefresh = !cancelled && currentPull >= PULL_THRESHOLD;
        resetDragState();
        if (shouldRefresh) {
          setRefreshing(true);
          setPullPx(PULL_THRESHOLD);
          haptic('tap');
          Promise.resolve(opts.onRefresh())
            .catch(() => undefined)
            .finally(() => {
              setRefreshing(false);
              setPullPx(0);
            });
        } else {
          setPullPx(0);
        }
        return;
      }

      resetDragState();
    };

    const onTouchEnd = () => finishGesture(false);
    const onTouchCancel = () => finishGesture(true);

    pager.addEventListener('touchstart', onTouchStart, { passive: true });
    pager.addEventListener('touchmove', onTouchMove, { passive: false });
    pager.addEventListener('touchend', onTouchEnd, { passive: true });
    pager.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      pager.removeEventListener('touchstart', onTouchStart);
      pager.removeEventListener('touchmove', onTouchMove);
      pager.removeEventListener('touchend', onTouchEnd);
      pager.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [mounted, pagerRef, paneRefs]);

  return {
    pullPx,
    pullReady: pullPx >= PULL_THRESHOLD,
    refreshing
  };
}
