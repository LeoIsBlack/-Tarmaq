import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { createPortal } from 'react-dom';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { ChevronLeft } from 'lucide-react';
import { openOverlays } from '../lib/back';
import { haptic } from '../lib/haptics';
import { editableField } from '../lib/native';
import {
  consumeSkipStackExitAnim,
  popStackPath,
  registerStackController
} from '../lib/router';
import { confirmDialog } from './ConfirmDialog';
import { prefersReducedMotion } from './ui';

const EDGE_ZONE_PX = 32;
const AXIS_LOCK_PX = 10;
const COMMIT_RATIO = 0.35;
const FLICK_VELOCITY = 0.45; // px/ms
const FLICK_MIN_PX = 28;
const REVERSE_CANCEL_VELOCITY = -0.15;
const VELOCITY_WINDOW_MS = 80;
const UNDER_SHIFT_PCT = 28;
const UNDER_DIM_MAX = 0.16;
const ANIM_MS = 300;
const EASE_IOS = 'cubic-bezier(0.22, 1, 0.36, 1)';

const OVERLAY_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

export interface StackScreenItem {
  /** Уникальный идентификатор экрана в стеке, например 'company' или 'staff/5' */
  key: string;
  /** Название раздела по центру шапки */
  title: string;
  /** Есть несохранённые данные — при закрытии спросит «Выйти без сохранения?» */
  isDirty?: boolean;
  /** Экрану нужна вся ширина компьютера: чек стоит рядом с настройками */
  isWide?: boolean;
  /** Необязательная кнопка справа в шапке */
  right?: ReactNode;
  /** Содержимое экрана */
  children: ReactNode;
}

/** Общая закреплённая шапка полноэкранного раздела */
export function ScreenHeader({
  title,
  onBack,
  right
}: {
  title: string;
  onBack: () => void;
  right?: ReactNode;
}) {
  return (
    <header className="screen-stack-header shrink-0">
      <HStack vAlign="center" hAlign="between" gap={2} className="h-[52px] px-2 sm:px-4">
        <button
          type="button"
          onClick={onBack}
          aria-label="Назад"
          className="bar-btn shrink-0"
        >
          <ChevronLeft className="h-6 w-6 -translate-x-px" />
        </button>
        <Text
          as="h1"
          weight="semibold"
          className="min-w-0 flex-1 truncate text-center text-[17px] text-ink"
        >
          {title}
        </Text>
        <HStack vAlign="center" hAlign="end" className="min-w-11 shrink-0">
          {right}
        </HStack>
      </HStack>
    </header>
  );
}

/** Пояснение под шапкой экрана: кто это, когда добавлен, что произойдёт */
export function ScreenNote({ children }: { children: ReactNode }) {
  return (
    <Text as="p" hasTabularNumbers className="px-4 text-center text-[13px] leading-[18px] text-muted">
      {children}
    </Text>
  );
}

function canScrollRightAt(target: Element): boolean {
  for (
    let el: Element | null = target;
    el && !el.hasAttribute('data-stack-screen');
    el = el.parentElement
  ) {
    if (el.scrollWidth > el.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(el).overflowX)) {
      if (el.scrollLeft > 2) return true;
    }
  }
  return false;
}

function shouldIgnoreEdgeStart(target: EventTarget | null, clientX: number): boolean {
  if (!(target instanceof Element)) return true;
  if (target.closest('[role="slider"], input[type="range"], [data-no-swipe-back]')) return true;
  // Поле ввода: если палец лёг внутрь текста (дальше 16 px от самого края), не мешаем двигать курсор
  if (clientX > 16 && target.closest('input, textarea, select, [contenteditable="true"]')) {
    return true;
  }
  if (canScrollRightAt(target)) return true;
  return false;
}

function clearTransformStyles(el: HTMLElement | null) {
  if (!el) return;
  el.style.transition = '';
  el.style.transform = '';
  el.style.willChange = '';
}

/**
 * Полноэкранный стек разделов в стиле iOS / Telegram:
 *  • каждый экран выезжает справа поверх всего приложения (нижнего меню нет);
 *  • предыдущий экран (или базовый «Кабинет» под первым уровнем) не размонтируется, получает inert,
 *    сдвигается на -28 % и мягко затемняется;
 *  • свайп от левого края (~30 px) ведёт экран 1-в-1 через ref + requestAnimationFrame без setState;
 *  • при открытой клавиатуре плавно закрывает её без прыжка прокрутки;
 *  • при несохранённых изменениях возвращает экран на место и спрашивает «Выйти без сохранения?».
 */
export function ScreenStack({
  screens,
  onPop
}: {
  screens: StackScreenItem[];
  /** Вызывается, когда верхний экран должен окончательно сняться со стека */
  onPop?: (opts?: { afterSwipe?: boolean }) => void;
}) {
  // Держим уходящий экран в DOM на время анимации закрытия (~300 мс)
  const [rendered, setRendered] = useState<StackScreenItem[]>(screens);
  const [closingKey, setClosingKey] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const layerRefs = useRef<Map<string, HTMLElement>>(new Map());
  const dimRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const bodyRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const prevKeysRef = useRef<string[]>(screens.map((s) => s.key));
  const animTimerRef = useRef<number | null>(null);
  const askingDirtyRef = useRef<boolean>(false);
  const draggingRef = useRef<boolean>(false);

  const screensRef = useRef(screens);
  screensRef.current = screens;
  const renderedRef = useRef(rendered);
  renderedRef.current = rendered;

  const getBaseShell = () => document.getElementById('app-shell');

  const clearAnimTimer = useCallback(() => {
    if (animTimerRef.current !== null) {
      window.clearTimeout(animTimerRef.current);
      animTimerRef.current = null;
    }
  }, []);

  // Синхронизация входного списка screens с учётом анимации открытия и закрытия
  useLayoutEffect(() => {
    const prevKeys = prevKeysRef.current;
    const nextKeys = screens.map((s) => s.key);
    prevKeysRef.current = nextKeys;

    // Обновление пропсов тех же самых экранов (например, isDirty или draft)
    if (
      nextKeys.length === prevKeys.length &&
      nextKeys.every((k, i) => k === prevKeys[i])
    ) {
      setRendered((curr) => {
        if (closingKey) {
          const closingItem = curr.find((c) => c.key === closingKey);
          return closingItem ? [...screens, closingItem] : screens;
        }
        return screens;
      });
      return;
    }

    // Добавился новый экран сверху (PUSH)
    if (nextKeys.length > prevKeys.length) {
      clearAnimTimer();
      setClosingKey(null);
      setRendered(screens);
      return;
    }

    // Верхний экран снят (POP извне, например по URL или после свайпа)
    if (nextKeys.length < prevKeys.length) {
      const skipAnim = consumeSkipStackExitAnim() || prefersReducedMotion();
      const removedKey = prevKeys[prevKeys.length - 1];
      if (skipAnim || !removedKey) {
        clearAnimTimer();
        setClosingKey(null);
        setRendered(screens);
        // Экран под снятым был сдвинут влево: ставим на место и раздел, и вложенный экран
        clearTransformStyles(
          screens.length === 0 ? getBaseShell() : (layerRefs.current.get(screens[screens.length - 1].key) ?? null)
        );
        return;
      }

      // Плавный уход снятого экрана вправо
      const removedItem = renderedRef.current.find((r) => r.key === removedKey);
      if (!removedItem) {
        setRendered(screens);
        return;
      }
      setClosingKey(removedKey);
      setRendered([...screens, removedItem]);
      return;
    }

    // Глубина та же, а экран другой (адрес заменили)
    clearAnimTimer();
    setClosingKey(null);
    setRendered(screens);
  }, [screens, closingKey, clearAnimTimer]);

  // Блокируем базовый каркас (#app-shell) от нажатий, пока стек открыт, не размонтируя его
  useEffect(() => {
    const shell = getBaseShell();
    if (!shell) return;
    const hasOpen = rendered.length > 0;
    if (hasOpen) {
      shell.setAttribute('inert', '');
    } else {
      shell.removeAttribute('inert');
      clearTransformStyles(shell);
    }
    return () => {
      shell.removeAttribute('inert');
      clearTransformStyles(shell);
    };
  }, [rendered.length]);

  // Запуск GPU-анимации при открытии (PUSH) нового верхнего экрана
  const animatedKeysRef = useRef<Set<string>>(new Set());
  useLayoutEffect(() => {
    for (const k of Array.from(animatedKeysRef.current)) {
      if (!rendered.some((s) => s.key === k)) animatedKeysRef.current.delete(k);
    }
    if (rendered.length === 0 || closingKey) return;

    const topIdx = rendered.length - 1;
    const topItem = rendered[topIdx];
    if (animatedKeysRef.current.has(topItem.key)) return;
    animatedKeysRef.current.add(topItem.key);

    const topEl = layerRefs.current.get(topItem.key) ?? null;
    const dimEl = dimRefs.current.get(topItem.key) ?? null;
    const underEl =
      topIdx > 0
        ? layerRefs.current.get(rendered[topIdx - 1].key) ?? null
        : getBaseShell();

    if (!topEl || prefersReducedMotion()) {
      if (dimEl) dimEl.style.opacity = String(UNDER_DIM_MAX);
      return;
    }

    topEl.style.transition = 'none';
    topEl.style.willChange = 'transform';
    topEl.style.transform = 'translate3d(100%, 0, 0)';

    if (dimEl) {
      dimEl.style.transition = 'none';
      dimEl.style.opacity = '0';
    }
    if (underEl) {
      underEl.style.transition = 'none';
      underEl.style.willChange = 'transform';
      underEl.style.transform = 'translate3d(0%, 0, 0)';
    }

    void topEl.offsetWidth;

    const tr = `transform ${ANIM_MS}ms ${EASE_IOS}`;
    topEl.style.transition = tr;
    topEl.style.transform = 'translate3d(0%, 0, 0)';

    if (dimEl) {
      dimEl.style.transition = `opacity ${ANIM_MS}ms ${EASE_IOS}`;
      dimEl.style.opacity = String(UNDER_DIM_MAX);
    }
    if (underEl) {
      underEl.style.transition = tr;
      underEl.style.transform = `translate3d(-${UNDER_SHIFT_PCT}%, 0, 0)`;
    }

    clearAnimTimer();
    animTimerRef.current = window.setTimeout(() => {
      animTimerRef.current = null;
      // В покое убираем transform с активного экрана, чтобы любые вложенные координаты были чистыми
      clearTransformStyles(topEl);
      if (underEl) {
        underEl.style.transition = '';
        underEl.style.willChange = '';
      }
      if (dimEl) dimEl.style.transition = '';
    }, ANIM_MS + 24);
  }, [rendered, closingKey, clearAnimTimer]);

  // Запуск GPU-анимации при программном закрытии (POP) верхнего экрана
  useLayoutEffect(() => {
    if (!closingKey) return;
    // Список берём из ref: свежие данные посреди закрытия не должны запускать анимацию заново
    const rendered = renderedRef.current;
    const topIdx = rendered.length - 1;
    const topEl = layerRefs.current.get(closingKey) ?? null;
    const dimEl = dimRefs.current.get(closingKey) ?? null;
    const underEl =
      topIdx > 0
        ? layerRefs.current.get(rendered[topIdx - 1].key) ?? null
        : getBaseShell();

    const finishPop = () => {
      setClosingKey(null);
      setRendered(screensRef.current);
      if (screensRef.current.length === 0) {
        clearTransformStyles(getBaseShell());
      } else if (underEl) {
        clearTransformStyles(underEl);
      }
    };

    if (!topEl || prefersReducedMotion()) {
      finishPop();
      return;
    }

    topEl.style.transition = 'none';
    topEl.style.willChange = 'transform';
    topEl.style.transform = 'translate3d(0%, 0, 0)';
    if (underEl) {
      underEl.style.transition = 'none';
      underEl.style.willChange = 'transform';
      underEl.style.transform = `translate3d(-${UNDER_SHIFT_PCT}%, 0, 0)`;
    }
    if (dimEl) {
      dimEl.style.transition = 'none';
      dimEl.style.opacity = String(UNDER_DIM_MAX);
    }

    void topEl.offsetWidth;

    const tr = `transform ${ANIM_MS}ms ${EASE_IOS}`;
    topEl.style.transition = tr;
    topEl.style.transform = 'translate3d(100%, 0, 0)';

    if (dimEl) {
      dimEl.style.transition = `opacity ${ANIM_MS}ms ${EASE_IOS}`;
      dimEl.style.opacity = '0';
    }
    if (underEl) {
      underEl.style.transition = tr;
      underEl.style.transform = 'translate3d(0%, 0, 0)';
    }

    clearAnimTimer();
    animTimerRef.current = window.setTimeout(() => {
      animTimerRef.current = null;
      finishPop();
    }, ANIM_MS + 24);
  }, [closingKey, clearAnimTimer]);

  const askDiscardChanges = useCallback(async (): Promise<boolean> => {
    if (askingDirtyRef.current) return false;
    askingDirtyRef.current = true;
    try {
      return await confirmDialog({
        title: 'Выйти без сохранения?',
        message: 'Введённые изменения не сохранены и будут потеряны.',
        confirmLabel: 'Выйти без сохранения',
        cancelLabel: 'Остаться',
        danger: true
      });
    } finally {
      askingDirtyRef.current = false;
    }
  }, []);

  const doPop = useCallback(
    (afterSwipe: boolean) => {
      if (onPop) onPop({ afterSwipe });
      else popStackPath({ afterSwipe });
    },
    [onPop]
  );

  // Закрытие по кнопке «Назад» / системному «Назад» / после подтверждения
  const requestCloseTop = useCallback(
    async (source: 'ui' | 'swipe' | 'system'): Promise<boolean> => {
      const list = screensRef.current;
      if (list.length === 0 || closingKey) return false;

      // Если открыта клавиатура — аккуратно закрываем её перед уходом
      const focused = editableField(document.activeElement);
      if (focused) focused.blur();

      const top = list[list.length - 1];
      if (top.isDirty) {
        const ok = await askDiscardChanges();
        if (!ok) return false;
        haptic('tap');
        doPop(false);
        return true;
      }

      if (source === 'ui') haptic('tick');
      doPop(source === 'swipe');
      return true;
    },
    [askDiscardChanges, closingKey, doPop]
  );

  // Мост управления для единого роутера и нативного жеста старой iOS-сборки
  const nativeEdgeRef = useRef<
    ((phase: 'start' | 'move' | 'finish' | 'cancel', progress: number, velocity: number) => boolean) | undefined
  >(undefined);

  useEffect(() => {
    if (screens.length === 0 && !closingKey) return;
    return registerStackController({
      depth: screens.length,
      requestPop: requestCloseTop,
      onNativeEdge: (phase, progress, velocity) =>
        nativeEdgeRef.current ? nativeEdgeRef.current(phase, progress, velocity) : false
    });
  }, [screens.length, closingKey, requestCloseTop]);

  // Esc на компьютере — тоже «Назад». Слушаем до всех: если открыто окно или список, Esc достаётся только им
  const hasScreens = screens.length > 0;
  useEffect(() => {
    if (!hasScreens) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.repeat || openOverlays(OVERLAY_SELECTOR).length > 0) return;
      void requestCloseTop('ui');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [hasScreens, requestCloseTop]);

  // Свайп назад от левого края (React touch + rAF, 0 setState во время ведения пальцем)
  useEffect(() => {
    const host = containerRef.current;
    if (!host || rendered.length === 0 || closingKey) return;

    let tracking = false;
    let axis: 'none' | 'x' | 'y' = 'none';
    let startX = 0;
    let startY = 0;
    let originX = 0;
    let currentDx = 0;
    let width = window.innerWidth || 360;
    let rafId = 0;
    let samples: Array<{ x: number; t: number }> = [];
    let lockedScrollTop: number | null = null;

    const getLayers = () => {
      const curr = renderedRef.current;
      const topIdx = curr.length - 1;
      if (topIdx < 0) return null;
      const topItem = curr[topIdx];
      const topEl = layerRefs.current.get(topItem.key) ?? null;
      const dimEl = dimRefs.current.get(topItem.key) ?? null;
      const bodyEl = bodyRefs.current.get(topItem.key) ?? null;
      const underEl =
        topIdx > 0
          ? layerRefs.current.get(curr[topIdx - 1].key) ?? null
          : getBaseShell();
      return { topItem, topIdx, topEl, dimEl, bodyEl, underEl };
    };

    const applyFrame = (dx: number) => {
      const layers = getLayers();
      if (!layers?.topEl) return;
      const clamped = Math.max(0, Math.min(width, dx));
      const p = width > 0 ? clamped / width : 0;
      layers.topEl.style.transform = `translate3d(${clamped.toFixed(1)}px, 0, 0)`;
      if (layers.underEl) {
        const shift = -UNDER_SHIFT_PCT * (1 - p);
        layers.underEl.style.transform = `translate3d(${shift.toFixed(2)}%, 0, 0)`;
      }
      if (layers.dimEl) {
        layers.dimEl.style.opacity = (UNDER_DIM_MAX * (1 - p)).toFixed(3);
      }
      if (lockedScrollTop !== null && layers.bodyEl && layers.bodyEl.scrollTop !== lockedScrollTop) {
        layers.bodyEl.scrollTop = lockedScrollTop;
      }
    };

    const scheduleFrame = (dx: number) => {
      currentDx = dx;
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        if (draggingRef.current) applyFrame(currentDx);
      });
    };

    const prepareDrag = () => {
      const layers = getLayers();
      if (!layers?.topEl) return false;
      clearAnimTimer();
      width = layers.topEl.clientWidth || window.innerWidth || 360;

      // Если открыта клавиатура — фиксируем scrollTop и закрываем её без прыжка экрана
      const focused = editableField(document.activeElement);
      if (focused || document.documentElement.classList.contains('kb-open')) {
        if (layers.bodyEl) lockedScrollTop = layers.bodyEl.scrollTop;
        focused?.blur();
      } else {
        lockedScrollTop = null;
      }

      layers.topEl.style.transition = 'none';
      layers.topEl.style.willChange = 'transform';
      if (layers.underEl) {
        layers.underEl.style.transition = 'none';
        layers.underEl.style.willChange = 'transform';
      }
      if (layers.dimEl) {
        layers.dimEl.style.transition = 'none';
      }
      draggingRef.current = true;
      return true;
    };

    const snapBack = (durationMs: number, onSettled?: () => void) => {
      const layers = getLayers();
      draggingRef.current = false;
      lockedScrollTop = null;
      if (!layers?.topEl) {
        onSettled?.();
        return;
      }
      const dur = prefersReducedMotion() ? 0 : durationMs;
      const tr = dur > 0 ? `transform ${dur}ms ${EASE_IOS}` : 'none';
      layers.topEl.style.transition = tr;
      layers.topEl.style.transform = 'translate3d(0px, 0, 0)';
      if (layers.underEl) {
        layers.underEl.style.transition = tr;
        layers.underEl.style.transform = `translate3d(-${UNDER_SHIFT_PCT}%, 0, 0)`;
      }
      if (layers.dimEl) {
        layers.dimEl.style.transition = dur > 0 ? `opacity ${dur}ms ${EASE_IOS}` : 'none';
        layers.dimEl.style.opacity = String(UNDER_DIM_MAX);
      }
      clearAnimTimer();
      animTimerRef.current = window.setTimeout(() => {
        animTimerRef.current = null;
        clearTransformStyles(layers.topEl);
        if (layers.underEl) {
          layers.underEl.style.transition = '';
          layers.underEl.style.willChange = '';
        }
        if (layers.dimEl) layers.dimEl.style.transition = '';
        onSettled?.();
      }, dur + 20);
    };

    const completeSwipeOut = (remainRatio: number, speedPxMs: number) => {
      const layers = getLayers();
      draggingRef.current = false;
      lockedScrollTop = null;
      if (!layers?.topEl) {
        doPop(true);
        return;
      }
      const dur = prefersReducedMotion()
        ? 0
        : Math.round(Math.max(165, Math.min(280, 180 + remainRatio * 100 - Math.min(50, speedPxMs * 35))));
      const tr = dur > 0 ? `transform ${dur}ms ${EASE_IOS}` : 'none';

      layers.topEl.style.transition = tr;
      layers.topEl.style.transform = `translate3d(${width}px, 0, 0)`;
      if (layers.underEl) {
        layers.underEl.style.transition = tr;
        layers.underEl.style.transform = 'translate3d(0%, 0, 0)';
      }
      if (layers.dimEl) {
        layers.dimEl.style.transition = dur > 0 ? `opacity ${dur}ms ${EASE_IOS}` : 'none';
        layers.dimEl.style.opacity = '0';
      }
      haptic('tick');

      clearAnimTimer();
      animTimerRef.current = window.setTimeout(() => {
        animTimerRef.current = null;
        if (layers.underEl) {
          if (layers.topIdx === 0) clearTransformStyles(layers.underEl);
          else {
            layers.underEl.style.transition = '';
            layers.underEl.style.willChange = '';
            layers.underEl.style.transform = '';
          }
        }
        doPop(true);
      }, dur + 16);
    };

    const finishDrag = (cancelled: boolean, endX: number, endTime: number) => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      const wasX = axis === 'x' && draggingRef.current;
      tracking = false;
      axis = 'none';
      if (!wasX) {
        draggingRef.current = false;
        samples = [];
        return;
      }

      const dx = Math.max(0, Math.min(width, endX - originX));
      const progress = width > 0 ? dx / width : 0;

      const cutoff = endTime - VELOCITY_WINDOW_MS;
      while (samples.length > 1 && samples[0].t < cutoff) samples.shift();
      let velocity = 0;
      if (samples.length >= 2) {
        const first = samples[0];
        const last = samples[samples.length - 1];
        const dt = last.t - first.t;
        if (endTime - last.t < 75 && dt >= 10) {
          velocity = (last.x - first.x) / dt;
        }
      }
      samples = [];

      const reversing = velocity <= REVERSE_CANCEL_VELOCITY;
      const shouldClose =
        !cancelled &&
        !reversing &&
        (progress > COMMIT_RATIO || (dx >= FLICK_MIN_PX && velocity >= FLICK_VELOCITY));

      const layers = getLayers();
      if (!shouldClose || !layers) {
        const backDur = Math.round(180 + progress * 90);
        snapBack(backDur);
        return;
      }

      // Если есть несохранённые изменения — плавно возвращаем экран на место и спрашиваем подтверждение
      if (layers.topItem.isDirty) {
        haptic('limit');
        const backDur = Math.round(190 + progress * 80);
        snapBack(backDur, () => {
          void askDiscardChanges().then((ok) => {
            if (ok) doPop(false);
          });
        });
        return;
      }

      completeSwipeOut(1 - progress, Math.max(0, velocity));
    };

    const onTouchStart = (e: TouchEvent) => {
      if (
        e.touches.length !== 1 ||
        closingKey ||
        askingDirtyRef.current ||
        openOverlays(OVERLAY_SELECTOR).length > 0
      ) {
        return;
      }
      const touch = e.touches[0];
      if (touch.clientX > EDGE_ZONE_PX) return;
      if (shouldIgnoreEdgeStart(e.target, touch.clientX)) return;

      tracking = true;
      axis = 'none';
      startX = touch.clientX;
      startY = touch.clientY;
      originX = touch.clientX;
      currentDx = 0;
      samples = [{ x: touch.clientX, t: e.timeStamp }];
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking || e.touches.length !== 1) return;
      if (openOverlays(OVERLAY_SELECTOR).length > 0) {
        finishDrag(true, originX, e.timeStamp);
        return;
      }

      const touch = e.touches[0];
      const rawDx = touch.clientX - startX;
      const rawDy = touch.clientY - startY;

      if (axis === 'none') {
        if (Math.max(Math.abs(rawDx), Math.abs(rawDy)) < AXIS_LOCK_PX) return;
        if (rawDx > 0 && rawDx > Math.abs(rawDy) * 1.25) {
          if (!prepareDrag()) {
            tracking = false;
            return;
          }
          axis = 'x';
          originX = touch.clientX;
          samples = [{ x: touch.clientX, t: e.timeStamp }];
        } else {
          tracking = false;
          axis = 'y';
          return;
        }
      }

      if (axis === 'x') {
        if (e.cancelable) e.preventDefault();
        const dragDx = Math.max(0, touch.clientX - originX);
        samples.push({ x: touch.clientX, t: e.timeStamp });
        const cutoff = e.timeStamp - VELOCITY_WINDOW_MS;
        while (samples.length > 1 && samples[0].t < cutoff) samples.shift();
        scheduleFrame(dragDx);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!tracking) return;
      const x = e.changedTouches[0]?.clientX ?? originX + currentDx;
      finishDrag(false, x, e.timeStamp);
    };

    const onTouchCancel = (e: TouchEvent) => {
      if (!tracking) return;
      finishDrag(true, originX + currentDx, e.timeStamp);
    };

    // Поддержка старой сборки iOS-приложения, если в ней ещё включён UIScreenEdgePanGestureRecognizer
    nativeEdgeRef.current = (phase, progress, velocityWidthsPerSec) => {
      if (openOverlays(OVERLAY_SELECTOR).length > 0 || closingKey || askingDirtyRef.current) {
        return false;
      }
      if (phase === 'start') {
        if (!prepareDrag()) return false;
        applyFrame(progress * width);
        return true;
      }
      if (!draggingRef.current) return false;
      if (phase === 'move') {
        scheduleFrame(Math.max(0, Math.min(1, progress)) * width);
        return true;
      }
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      const p = Math.max(0, Math.min(1, progress));
      const vPxMs = (velocityWidthsPerSec * width) / 1000;
      const commit = phase === 'finish' && (p > COMMIT_RATIO || vPxMs >= FLICK_VELOCITY);
      const layers = getLayers();
      if (!commit || !layers) {
        snapBack(Math.round(180 + p * 90));
        return true;
      }
      if (layers.topItem.isDirty) {
        haptic('limit');
        snapBack(Math.round(190 + p * 80), () => {
          void askDiscardChanges().then((ok) => {
            if (ok) doPop(false);
          });
        });
        return true;
      }
      completeSwipeOut(1 - p, Math.max(0, vPxMs));
      return true;
    };

    host.addEventListener('touchstart', onTouchStart, { passive: true });
    host.addEventListener('touchmove', onTouchMove, { passive: false });
    host.addEventListener('touchend', onTouchEnd, { passive: true });
    host.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      nativeEdgeRef.current = undefined;
      if (rafId) window.cancelAnimationFrame(rafId);
      draggingRef.current = false;
      host.removeEventListener('touchstart', onTouchStart);
      host.removeEventListener('touchmove', onTouchMove);
      host.removeEventListener('touchend', onTouchEnd);
      host.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [rendered.length, closingKey, askDiscardChanges, clearAnimTimer, doPop]);

  if (rendered.length === 0 || typeof document === 'undefined') return null;

  const activeTopIdx = rendered.length - 1;

  return createPortal(
    <div ref={containerRef} className="screen-stack-root" data-screen-stack="">
      {rendered.map((item, idx) => {
        const isTop = idx === activeTopIdx && item.key !== closingKey;
        const isInteractive = isTop && !closingKey;
        return (
          <div key={item.key} className="screen-stack-slot">
            <div
              ref={(el) => {
                if (el) dimRefs.current.set(item.key, el);
                else dimRefs.current.delete(item.key);
              }}
              aria-hidden="true"
              className="screen-stack-dim"
            />
            <section
              ref={(el) => {
                if (el) layerRefs.current.set(item.key, el);
                else layerRefs.current.delete(item.key);
              }}
              data-stack-screen={item.key}
              aria-label={item.title}
              aria-hidden={!isInteractive || undefined}
              inert={!isInteractive || undefined}
              className="screen-stack-layer"
            >
              <ScreenHeader
                title={item.title}
                onBack={() => {
                  void requestCloseTop('ui');
                }}
                right={item.right}
              />
              <div
                ref={(el) => {
                  if (el) bodyRefs.current.set(item.key, el);
                  else bodyRefs.current.delete(item.key);
                }}
                className="screen-stack-body"
              >
                <VStack className={`mx-auto w-full px-3 pt-3 pb-6 sm:px-6 ${item.isWide ? 'max-w-5xl' : 'max-w-2xl'}`}>
                  {item.children}
                </VStack>
              </div>
            </section>
          </div>
        );
      })}
    </div>,
    document.body
  );
}

