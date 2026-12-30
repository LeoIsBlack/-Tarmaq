import { onScreenScroll } from '../lib/scrollHeader';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { ChevronLeft } from 'lucide-react';
import { openOverlays } from '../lib/back';
import { bindEdgeSwipe, EASE_IOS, UNDER_DIM_MAX, UNDER_SHIFT_PCT } from '../lib/edgeSwipe';
import { haptic } from '../lib/haptics';
import { editableField } from '../lib/native';
import {
  consumeSkipStackExitAnim,
  popStackPath,
  registerStackController
} from '../lib/router';
import { confirmDialog } from './ConfirmDialog';
import { prefersReducedMotion } from './ui';

const ANIM_MS = 335;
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
      <HStack vAlign="center" hAlign="between" gap={2} className="h-13 px-2 sm:px-4">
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
          className="screen-scroll-title min-w-0 flex-1 truncate text-center text-ink"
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

function clearTransformStyles(el: HTMLElement | null) {
  if (!el) return;
  el.style.transition = '';
  el.style.transform = '';
  el.style.willChange = '';
}

// transform на #app-shell привязал бы fixed-панель к прокручиваемому каркасу.
// Сдвигаем только страницу, оставляя навигацию закреплённой у края окна.
function getBasePage() {
  return document.querySelector<HTMLElement>('#app-shell > [data-ios-page]');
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

  const screensRef = useRef(screens);
  screensRef.current = screens;
  const renderedRef = useRef(rendered);
  renderedRef.current = rendered;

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
          screens.length === 0 ? getBasePage() : (layerRefs.current.get(screens[screens.length - 1].key) ?? null)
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

  // Блокируем весь каркас до конца последнего POP. Смена глубины внутри
  // стека не должна сбрасывать сдвиг страницы посреди перехода.
  const stackOpen = rendered.length > 0;
  useLayoutEffect(() => {
    if (!stackOpen) return;
    const shell = document.getElementById('app-shell');
    const page = getBasePage();
    shell?.setAttribute('inert', '');
    return () => {
      clearAnimTimer();
      shell?.removeAttribute('inert');
      clearTransformStyles(page);
    };
  }, [stackOpen, clearAnimTimer]);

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
        : getBasePage();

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
        : getBasePage();

    const finishPop = () => {
      setClosingKey(null);
      setRendered(screensRef.current);
      clearTransformStyles(underEl);
    };

    if (!topEl || prefersReducedMotion()) {
      finishPop();
      return;
    }

    // При быстром «Назад» разворачиваем текущий переход с видимой позиции.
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

  // Тот же жест, что и в остальных разделах. Под верхним экраном остаётся живой родитель.
  const topKey = rendered[rendered.length - 1]?.key;
  useLayoutEffect(() => {
    const host = containerRef.current;
    if (!host || !topKey || closingKey) return;
    const swipe = bindEdgeSwipe(host, () => {
      const valid = () =>
        !askingDirtyRef.current && screensRef.current.at(-1)?.key === topKey &&
        !openOverlays(OVERLAY_SELECTOR).length;
      const top = layerRefs.current.get(topKey);
      if (!top || !valid()) return null;
      clearAnimTimer();
      const parent = renderedRef.current.at(-2);
      const under = parent ? layerRefs.current.get(parent.key) : getBasePage();
      const dim = dimRefs.current.get(topKey);
      return {
        top, under, dim, scroll: bodyRefs.current.get(topKey),
        valid,
        blocked: () => Boolean(screensRef.current.at(-1)?.isDirty),
        onBlocked: () => void requestCloseTop('ui'),
        commit: () => flushSync(() => doPop(true)),
        cleanup: () => {
          if (screensRef.current.at(-1)?.key !== topKey) return;
          if (under) under.style.transform = `translate3d(-${UNDER_SHIFT_PCT}%, 0, 0)`;
          if (dim) dim.style.opacity = String(UNDER_DIM_MAX);
        }
      };
    });
    nativeEdgeRef.current = swipe.onNativeEdge;
    return () => {
      nativeEdgeRef.current = undefined;
      swipe.dispose();
    };
  }, [topKey, closingKey, clearAnimTimer, doPop, requestCloseTop]);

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
                onScroll={onScreenScroll}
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

