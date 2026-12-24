import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { Role } from '../types';
import { haptic } from '../lib/haptics';

export interface TabSwipeItem {
  key: Role;
  shortLabel: string;
}

interface UseTabPagerOptions {
  pagerRef: RefObject<HTMLDivElement | null>;
  paneRefs: MutableRefObject<(HTMLDivElement | null)[]>;
  pillRef: RefObject<HTMLSpanElement | null>;
  navRef: RefObject<HTMLElement | null>;
  tabs: TabSwipeItem[];
  activeIndex: number;
  scanTab: boolean;
  scanAt: number;
  mounted: boolean;
  enabled: boolean;
  onCommitIndex: (nextIndex: number) => void;
  onRefresh: () => Promise<void>;
}

const COMMIT_RATIO = 0.5;
const QUICK_PX = 24;
const QUICK_VELOCITY = 0.35; // px/ms
const REVERSE_CANCEL_VELOCITY = 0.15; // px/ms
const VELOCITY_WINDOW_MS = 80;
const PULL_THRESHOLD = 56;
const PULL_MAX = 84;
const EASE_SETTLE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const TAP_DURATION_MS = 230;

const reduceMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function hasOpenOverlay(): boolean {
  return Boolean(
    document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')
  );
}

function canScrollHorizontally(target: Element, dx: number): boolean {
  for (
    let el: Element | null = target;
    el && !el.hasAttribute('data-pane-idx') && !el.hasAttribute('data-ios-page');
    el = el.parentElement
  ) {
    if (el.scrollWidth > el.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(el).overflowX)) {
      if (dx < 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 2) return true;
      if (dx > 0 && el.scrollLeft > 2) return true;
    }
  }
  return false;
}

function ignoreTouchTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable], [role="slider"], .hold-btn, .tabbar, .ios-sheet-grab, .scroll-tabs, .t-chips, [data-no-tab-swipe], [class*="swipe-action"], [data-swipe-actions]'
    )
  );
}

function clearPaneStyles(el: HTMLDivElement | null) {
  if (!el) return;
  el.style.transform = '';
  el.style.transition = '';
  el.style.willChange = '';
  el.style.visibility = '';
  el.style.pointerEvents = '';
  el.style.zIndex = '';
  el.classList.remove('tab-pane-shadow');
}

/**
 * Настоящий 1-в-1 GPU-пейджер вкладок как в Telegram:
 *  • соседние экраны уже смонтированы в DOM (keep-alive) и сохраняют свой скролл и состояние;
 *  • во время свайпа двигаются только transform: translate3d(...) — 0 React-ререндеров, 60/120 FPS;
 *  • нижний индикатор (pill) и цвет активной кнопки синхронно перетекают вслед за пальцем;
 *  • при нажатии на иконку в нижней панели — такой же плавный слайд без рывков и мерцаний;
 *  • на границах (первая/последняя вкладка) — мягкий rubber-band;
 *  • вертикальный скролл и горизонтальные карусели/таблицы не конфликтуют с жестом.
 */
export function useTabPager({
  pagerRef,
  paneRefs,
  pillRef,
  navRef,
  tabs,
  activeIndex,
  scanTab,
  scanAt,
  mounted,
  enabled,
  onCommitIndex,
  onRefresh
}: UseTabPagerOptions) {
  const [pullPx, setPullPx] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const slotOf = useCallback(
    (idx: number) => (scanTab && idx >= scanAt ? idx + 1 : idx),
    [scanTab, scanAt]
  );

  const setPillSlot = useCallback((slot: number, transition: string, opacity = 1) => {
    const pill = pillRef.current;
    if (!pill) return;
    pill.style.transition = transition;
    pill.style.transform = `translate3d(${slot * 100}%, 0, 0)`;
    pill.style.opacity = opacity < 0.999 ? String(Number(opacity.toFixed(3))) : '';
  }, [pillRef]);

  const clearSwipeTarget = useCallback(() => {
    const nav = navRef.current;
    if (nav) delete nav.dataset.swipeTarget;
    if (pillRef.current) {
      pillRef.current.style.transition = '';
      pillRef.current.style.opacity = '';
    }
  }, [navRef, pillRef]);

  // Активная анимация доводки (можно прервать новым касанием)
  const animTimerRef = useRef<number | null>(null);
  const animFinalizeRef = useRef<(() => void) | null>(null);

  const flushActiveAnim = useCallback(() => {
    if (animTimerRef.current !== null) {
      window.clearTimeout(animTimerRef.current);
      animTimerRef.current = null;
    }
    const fin = animFinalizeRef.current;
    animFinalizeRef.current = null;
    if (fin) fin();
  }, []);

  const optsRef = useRef({
    tabs,
    activeIndex,
    enabled,
    onCommitIndex,
    onRefresh,
    refreshing,
    slotOf
  });
  optsRef.current = { tabs, activeIndex, enabled, onCommitIndex, onRefresh, refreshing, slotOf };

  // Слайд при нажатии на кнопку в нижней панели навигации
  const animateTo = useCallback(
    (targetIdx: number) => {
      flushActiveAnim();
      const opts = optsRef.current;
      const fromIdx = opts.activeIndex;
      if (targetIdx < 0 || targetIdx >= opts.tabs.length) return;
      if (targetIdx === fromIdx) return;

      const currentPane = paneRefs.current[fromIdx];
      const targetPane = paneRefs.current[targetIdx];
      const pager = pagerRef.current;
      const targetSlot = opts.slotOf(targetIdx);

      if (!currentPane || !targetPane || !pager || reduceMotion()) {
        setPillSlot(targetSlot, reduceMotion() ? 'none' : `transform ${TAP_DURATION_MS}ms ${EASE_SETTLE}`);
        opts.onCommitIndex(targetIdx);
        return;
      }

      const width = pager.clientWidth || window.innerWidth;
      const goingForward = targetIdx > fromIdx;
      const enterFrom = goingForward ? width : -width;
      const exitTo = goingForward ? -width : width;

      // Очистим все остальные панели на случай прерванного жеста
      paneRefs.current.forEach((p, i) => {
        if (i !== fromIdx && i !== targetIdx) clearPaneStyles(p);
      });

      currentPane.style.transition = 'none';
      currentPane.style.willChange = 'transform';
      currentPane.style.zIndex = '1';
      currentPane.style.transform = 'translate3d(0, 0, 0)';

      targetPane.style.transition = 'none';
      targetPane.style.willChange = 'transform';
      targetPane.style.visibility = 'visible';
      targetPane.style.pointerEvents = 'none';
      targetPane.style.zIndex = '2';
      targetPane.classList.add('tab-pane-shadow');
      targetPane.style.transform = `translate3d(${enterFrom}px, 0, 0)`;

      // Принудительный reflow, чтобы начальная позиция применилась до старта transition
      void targetPane.offsetWidth;

      const tr = `transform ${TAP_DURATION_MS}ms ${EASE_SETTLE}`;
      if (navRef.current) navRef.current.dataset.swipeTarget = String(targetIdx);
      setPillSlot(targetSlot, tr);

      currentPane.style.transition = tr;
      currentPane.style.transform = `translate3d(${exitTo}px, 0, 0)`;

      targetPane.style.transition = tr;
      targetPane.style.transform = 'translate3d(0, 0, 0)';

      const finalize = () => {
        flushSync(() => {
          optsRef.current.onCommitIndex(targetIdx);
        });
        clearPaneStyles(currentPane);
        clearPaneStyles(targetPane);
        clearSwipeTarget();
      };

      animFinalizeRef.current = finalize;
      animTimerRef.current = window.setTimeout(() => {
        animTimerRef.current = null;
        if (animFinalizeRef.current === finalize) {
          animFinalizeRef.current = null;
          finalize();
        }
      }, TAP_DURATION_MS + 24);
    },
    [flushActiveAnim, pagerRef, paneRefs, navRef, setPillSlot, clearSwipeTarget]
  );

  useEffect(() => {
    const pager = pagerRef.current;
    if (!mounted || !pager) return;

    let startX = 0;
    let startY = 0;
    let originX = 0;
    let lastX = 0;
    let samples: Array<{ x: number; t: number }> = [];
    let startScrollTop = 0;
    let axis: 'none' | 'x' | 'y' = 'none';
    let targetEl: Element | null = null;
    let revealedIdx: number | null = null;
    let dragActive = false;
    let swipeTicked = false;
    let pullTicked = false;
    let currentPull = 0;

    const resetDragState = () => {
      dragActive = false;
      axis = 'none';
      targetEl = null;
      revealedIdx = null;
      swipeTicked = false;
      pullTicked = false;
      currentPull = 0;
      samples = [];
    };

    const onTouchStart = (e: TouchEvent) => {
      const opts = optsRef.current;
      if (!opts.enabled || opts.refreshing || e.touches.length !== 1 || hasOpenOverlay()) return;
      if (ignoreTouchTarget(e.target)) return;

      // Если доводка ещё идёт — сразу завершаем её, чтобы новый жест был мгновенным
      if (animFinalizeRef.current) {
        flushActiveAnim();
      }

      const touch = e.touches[0];
      const activePane = paneRefs.current[optsRef.current.activeIndex];
      startX = touch.clientX;
      startY = touch.clientY;
      originX = touch.clientX;
      lastX = touch.clientX;
      samples = [];
      startScrollTop = activePane?.scrollTop ?? 0;
      axis = 'none';
      targetEl = e.target instanceof Element ? e.target : null;
      revealedIdx = null;
      swipeTicked = false;
      pullTicked = false;
      currentPull = 0;
      dragActive = true;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!dragActive || e.touches.length !== 1) return;
      const opts = optsRef.current;
      const currentPane = paneRefs.current[opts.activeIndex];

      if (!opts.enabled || !currentPane || hasOpenOverlay()) {
        if (axis === 'x') {
          paneRefs.current.forEach(clearPaneStyles);
          clearSwipeTarget();
          setPillSlot(opts.slotOf(opts.activeIndex), 'none');
        } else if (axis === 'y') {
          setPullPx(0);
        }
        resetDragState();
        return;
      }

      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (axis === 'none') {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;

        if (Math.abs(dx) > Math.abs(dy) * 1.25) {
          if (opts.activeIndex < 0) return resetDragState();
          if (targetEl && canScrollHorizontally(targetEl, dx)) return resetDragState();
          axis = 'x';
          originX = touch.clientX;
          lastX = touch.clientX;
          samples = [{ x: touch.clientX, t: e.timeStamp }];
          currentPane.style.transition = 'none';
          currentPane.style.willChange = 'transform';
          currentPane.style.zIndex = '1';
        } else if (
          startScrollTop <= 0 &&
          currentPane.scrollTop <= 0 &&
          dy > 10 &&
          dy > Math.abs(dx) * 1.4
        ) {
          axis = 'y';
        } else {
          return resetDragState();
        }
      }

      if (axis === 'x') {
        if (e.cancelable) e.preventDefault();

        const dragDx = touch.clientX - originX;
        samples.push({ x: touch.clientX, t: e.timeStamp });
        const cutoff = e.timeStamp - VELOCITY_WINDOW_MS;
        while (samples.length > 1 && samples[0].t < cutoff) samples.shift();
        lastX = touch.clientX;

        const width = pager.clientWidth || window.innerWidth;
        const curSlot = opts.slotOf(opts.activeIndex);

        if (dragDx === 0) {
          if (revealedIdx !== null) {
            clearPaneStyles(paneRefs.current[revealedIdx]);
            revealedIdx = null;
          }
          currentPane.style.transform = 'translate3d(0, 0, 0)';
          setPillSlot(curSlot, 'none');
          clearSwipeTarget();
          swipeTicked = false;
          return;
        }

        const clampedDx = Math.max(-width, Math.min(width, dragDx));
        const neighborIdx = dragDx < 0 ? opts.activeIndex + 1 : opts.activeIndex - 1;
        const neighborPane = paneRefs.current[neighborIdx];

        if (!neighborPane) {
          // Скрываем ранее приоткрытую соседнюю панель, если пользователь резко перевернул направление
          if (revealedIdx !== null) {
            clearPaneStyles(paneRefs.current[revealedIdx]);
            revealedIdx = null;
          }
          // Мягкое сопротивление (rubber-band) на первой и последней вкладке
          const rubber = Math.sign(dragDx) * 64 * (1 - Math.exp(-Math.abs(dragDx) / (width * 0.45)));
          currentPane.style.transform = `translate3d(${rubber}px, 0, 0)`;
          setPillSlot(curSlot + (rubber / width) * 0.25, 'none');
          clearSwipeTarget();
          swipeTicked = false;
          return;
        }

        // Если направление жеста сменилось на противоположное — прячем старого соседа
        if (revealedIdx !== null && revealedIdx !== neighborIdx) {
          clearPaneStyles(paneRefs.current[revealedIdx]);
        }
        revealedIdx = neighborIdx;

        neighborPane.style.transition = 'none';
        neighborPane.style.visibility = 'visible';
        neighborPane.style.pointerEvents = 'none';
        neighborPane.style.zIndex = '2';
        neighborPane.style.willChange = 'transform';
        neighborPane.classList.add('tab-pane-shadow');

        // 1-в-1 за пальцем без задержек
        const neighborOffset = clampedDx + (dragDx < 0 ? width : -width);
        currentPane.style.transform = `translate3d(${clampedDx}px, 0, 0)`;
        neighborPane.style.transform = `translate3d(${neighborOffset}px, 0, 0)`;

        // Синхронная подсветка нижней панели (0 React-рендеров).
        // Если подложка проезжает через центральную кнопку «Скан», мягко приглушаем её в середине прыжка
        const progress = Math.min(1, Math.abs(clampedDx) / width);
        const targetSlot = opts.slotOf(neighborIdx);
        const crossesScan = Math.abs(targetSlot - curSlot) > 1;
        const pillOpacity = crossesScan ? 1 - Math.sin(progress * Math.PI) * 0.72 : 1;
        setPillSlot(curSlot + (targetSlot - curSlot) * progress, 'none', pillOpacity);
        if (navRef.current) {
          navRef.current.dataset.swipeTarget = String(progress >= 0.5 ? neighborIdx : opts.activeIndex);
        }

        if (progress >= COMMIT_RATIO && !swipeTicked) {
          swipeTicked = true;
          haptic('tick');
        } else if (progress < COMMIT_RATIO) {
          swipeTicked = false;
        }
      } else if (axis === 'y') {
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

    const finishGesture = (cancelled: boolean, endX: number, endTime: number) => {
      if (!dragActive) return;
      const opts = optsRef.current;

      if (axis === 'x') {
        const currentPane = paneRefs.current[opts.activeIndex];
        const width = pager.clientWidth || window.innerWidth;
        const clampedDx = Math.max(-width, Math.min(width, endX - originX));
        const cutoff = endTime - VELOCITY_WINDOW_MS;
        while (samples.length > 1 && samples[0].t < cutoff) samples.shift();

        let recentVelocity = 0;
        if (samples.length >= 2) {
          const oldest = samples[0];
          const latest = samples[samples.length - 1];
          const span = latest.t - oldest.t;
          if (endTime - latest.t < 70 && span >= 12) {
            recentVelocity = (latest.x - oldest.x) / span;
          }
        }

        const neighborIdx = revealedIdx;
        const neighborPane = neighborIdx !== null ? paneRefs.current[neighborIdx] : null;
        const curSlot = opts.slotOf(opts.activeIndex);

        const reversing =
          Math.abs(recentVelocity) >= REVERSE_CANCEL_VELOCITY &&
          Math.sign(recentVelocity) !== Math.sign(clampedDx);
        const forwardFlick =
          Math.abs(clampedDx) >= QUICK_PX &&
          Math.abs(recentVelocity) >= QUICK_VELOCITY &&
          Math.sign(recentVelocity) === Math.sign(clampedDx);

        const shouldCommit =
          !cancelled &&
          clampedDx !== 0 &&
          neighborIdx !== null &&
          Boolean(neighborPane) &&
          !reversing &&
          (Math.abs(clampedDx) >= width * COMMIT_RATIO || forwardFlick);

        const progress = Math.min(1, Math.abs(clampedDx) / width);
        const speed = Math.abs(recentVelocity);
        const remain = shouldCommit ? 1 - progress : progress;
        const duration = reduceMotion()
          ? 0
          : Math.round(
              Math.max(170, Math.min(240, 170 + remain * 70 - Math.min(40, speed * 30)))
            );
        const tr = duration > 0 ? `transform ${duration}ms ${EASE_SETTLE}, opacity ${duration}ms ease` : 'none';

        if (shouldCommit && neighborIdx !== null && neighborPane && currentPane) {
          const exitTo = clampedDx < 0 ? -width : width;
          const targetSlot = opts.slotOf(neighborIdx);
          if (navRef.current) navRef.current.dataset.swipeTarget = String(neighborIdx);
          setPillSlot(targetSlot, tr);
          haptic('tap');

          currentPane.style.transition = tr;
          currentPane.style.transform = `translate3d(${exitTo}px, 0, 0)`;

          neighborPane.style.transition = tr;
          neighborPane.style.transform = 'translate3d(0, 0, 0)';

          resetDragState();

          const finalize = () => {
            flushSync(() => {
              optsRef.current.onCommitIndex(neighborIdx);
            });
            clearPaneStyles(currentPane);
            clearPaneStyles(neighborPane);
            clearSwipeTarget();
          };

          if (duration === 0) {
            finalize();
          } else {
            animFinalizeRef.current = finalize;
            animTimerRef.current = window.setTimeout(() => {
              animTimerRef.current = null;
              if (animFinalizeRef.current === finalize) {
                animFinalizeRef.current = null;
                finalize();
              }
            }, duration + 20);
          }
          return;
        }

        // Возврат на текущую вкладку
        if (currentPane) {
          currentPane.style.transition = tr;
          currentPane.style.transform = 'translate3d(0, 0, 0)';
        }
        if (neighborPane) {
          const backTo = clampedDx < 0 ? width : -width;
          neighborPane.style.transition = tr;
          neighborPane.style.transform = `translate3d(${backTo}px, 0, 0)`;
        }
        if (navRef.current) navRef.current.dataset.swipeTarget = String(opts.activeIndex);
        setPillSlot(curSlot, tr);

        resetDragState();

        const finalizeCancel = () => {
          clearPaneStyles(currentPane ?? null);
          clearPaneStyles(neighborPane ?? null);
          clearSwipeTarget();
        };

        if (duration === 0) {
          finalizeCancel();
        } else {
          animFinalizeRef.current = finalizeCancel;
          animTimerRef.current = window.setTimeout(() => {
            animTimerRef.current = null;
            if (animFinalizeRef.current === finalizeCancel) {
              animFinalizeRef.current = null;
              finalizeCancel();
            }
          }, duration + 20);
        }
        return;
      }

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

    const onTouchEnd = (e: TouchEvent) =>
      finishGesture(false, e.changedTouches[0]?.clientX ?? lastX, e.timeStamp);
    const onTouchCancel = () => finishGesture(true, lastX, performance.now());

    pager.addEventListener('touchstart', onTouchStart, { passive: true });
    pager.addEventListener('touchmove', onTouchMove, { passive: false });
    pager.addEventListener('touchend', onTouchEnd, { passive: true });
    pager.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      pager.removeEventListener('touchstart', onTouchStart);
      pager.removeEventListener('touchmove', onTouchMove);
      pager.removeEventListener('touchend', onTouchEnd);
      pager.removeEventListener('touchcancel', onTouchCancel);
      flushActiveAnim();
      paneRefs.current.forEach(clearPaneStyles);
      clearSwipeTarget();
    };
  }, [mounted, pagerRef, paneRefs, navRef, setPillSlot, clearSwipeTarget, flushActiveAnim]);

  return {
    animateTo,
    pullPx,
    pullReady: pullPx >= PULL_THRESHOLD,
    refreshing
  };
}
