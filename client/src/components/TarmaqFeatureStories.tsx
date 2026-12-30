import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { X } from 'lucide-react';
import { haptic } from '../lib/haptics';

interface FeatureSlide {
  id: string;
  title: string;
  subtitle: string;
  chips: { label: string; tone: 'blue' | 'red' | 'amber' | 'teal' }[];
  image: string;
  imageAlt: string;
  cta?: string;
}

const SLIDES: FeatureSlide[] = [
  {
    id: 'sales',
    title: 'Заказ с телефона или ТСД за секунды',
    subtitle: 'Пикнул штрихкод — товар в накладной, даже без Wi-Fi',
    chips: [
      { label: 'Опт', tone: 'blue' },
      { label: 'Крупный опт', tone: 'teal' },
      { label: 'Спеццена', tone: 'amber' }
    ],
    image: '/brand/catalog.webp',
    imageAlt: 'Каталог и быстрый сбор заказа'
  },
  {
    id: 'orders',
    title: 'Накладные, оплата и долги под контролем',
    subtitle: 'Печать на A4 и 58/80 мм, история долга по каждому клиенту',
    chips: [
      { label: 'Наличные', tone: 'teal' },
      { label: 'Kaspi', tone: 'red' },
      { label: 'В долг', tone: 'amber' }
    ],
    image: '/brand/orders.webp',
    imageAlt: 'Накладные, оплата и учёт долгов'
  },
  {
    id: 'warehouse',
    title: 'Кладовщик выдаёт заказ по QR-коду',
    subtitle: 'Собрал по списку и нажал «Выдано» — остатки списались сами',
    chips: [
      { label: 'QR на накладной', tone: 'blue' },
      { label: 'Защита от дубля', tone: 'teal' }
    ],
    image: '/brand/warehouse-racks.webp',
    imageAlt: 'Выдача заказа со склада по QR'
  },
  {
    id: 'receiving',
    title: 'Приёмка и перенос базы без боли',
    subtitle: 'Принимайте товар от поставщиков и печатайте этикетки',
    chips: [
      { label: 'Excel', tone: 'teal' },
      { label: '1С', tone: 'amber' },
      { label: 'МойСклад', tone: 'blue' },
      { label: 'UMAG', tone: 'red' }
    ],
    image: '/brand/receiving.webp',
    imageAlt: 'Приёмка товара и импорт каталога'
  },
  {
    id: 'reports',
    title: 'Выручка, команда и чат в одном месте',
    subtitle: 'Владелец видит продажи, долги и работу склада в реальном времени',
    chips: [
      { label: 'Отчёты', tone: 'blue' },
      { label: 'Роли', tone: 'teal' },
      { label: 'Чат БЕТА', tone: 'red' }
    ],
    image: '/brand/reports.webp',
    imageAlt: 'Отчёты по выручке и работа команды',
    cta: 'Понятно, к работе'
  }
];

const CHIP_CLASS: Record<FeatureSlide['chips'][number]['tone'], string> = {
  blue: 'bg-accent text-white',
  red: 'bg-count text-white',
  amber: 'bg-warning text-white',
  teal: 'bg-success text-white'
};

/**
 * Полноэкранные мини-истории «Возможности Tarmaq» в стиле Kaspi Stories:
 * короткие заголовки, чипы, крупная иллюстрация, прогресс-бар сверху,
 * тап влево/вправо, удержание для паузы и свайп для перелистывания.
 */
export function TarmaqFeatureStories({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [turn, setTurn] = useState(0);

  const downRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const heldRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    setIndex(0);
    setPaused(false);
    setTurn((t) => t + 1);
  }, [open]);

  const goNext = useCallback(() => {
    haptic('tick');
    setIndex((i) => {
      if (i >= SLIDES.length - 1) {
        onClose();
        return i;
      }
      setTurn((t) => t + 1);
      return i + 1;
    });
  }, [onClose]);

  const goPrev = useCallback(() => {
    haptic('tick');
    setIndex((i) => {
      setTurn((t) => t + 1);
      return Math.max(0, i - 1);
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        goNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, goNext, goPrev]);

  const clearHold = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  useEffect(() => clearHold, []);

  if (!open) return null;

  const slide = SLIDES[index];

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest('button')) return;
    downRef.current = { x: e.clientX, y: e.clientY, time: performance.now() };
    heldRef.current = false;
    clearHold();
    holdTimerRef.current = window.setTimeout(() => {
      heldRef.current = true;
      setPaused(true);
    }, 180);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLElement>) => {
    clearHold();
    const start = downRef.current;
    downRef.current = null;
    if (heldRef.current) {
      heldRef.current = false;
      setPaused(false);
      return;
    }
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (dy > 72 && dy > Math.abs(dx) * 1.4) {
      onClose();
      return;
    }
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) goNext();
      else goPrev();
      return;
    }
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 16) {
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
      if (relX < 0.34) goPrev();
      else goNext();
    }
  };

  const onPointerCancel = () => {
    clearHold();
    downRef.current = null;
    if (heldRef.current) {
      heldRef.current = false;
      setPaused(false);
    }
  };

  return createPortal(
    <section
      role="dialog"
      aria-modal="true"
      aria-label="Возможности Tarmaq"
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      className="story-overlay fixed inset-0 z-50 flex flex-col select-none overflow-hidden"
    >
      <VStack className="mx-auto flex h-full w-full max-w-md min-h-0 flex-col">
        {/* Верхние полосы прогресса ниже status bar + кнопка закрытия */}
        <header className="story-header shrink-0">
          <HStack gap={1.5} className="w-full">
            {SLIDES.map((s, i) => {
              const done = i < index;
              const active = i === index;
              return (
                <span key={s.id} className="story-bar-track">
                  {done && <span className="story-bar-fill is-done" />}
                  {active && (
                    <span
                      key={`${s.id}-${turn}`}
                      className={`story-bar-fill is-active ${paused ? 'is-paused' : ''}`}
                      onAnimationEnd={goNext}
                    />
                  )}
                </span>
              );
            })}
          </HStack>

          <HStack hAlign="end" className="mt-3">
            <button
              type="button"
              onClick={() => {
                haptic('tick');
                onClose();
              }}
              aria-label="Закрыть"
              className="flex size-10 cursor-pointer items-center justify-center rounded-full bg-surface text-ink shadow-sm ring-1 ring-line active:scale-95"
            >
              <X className="size-5" />
            </button>
          </HStack>
        </header>

        {/* Основной слайд: заголовок, чипы, крупная иллюстрация */}
        <VStack
          key={slide.id}
          hAlign="center"
          className="story-slide-in flex-1 min-h-0 px-5 pt-2 pb-4 text-center"
        >
          <VStack hAlign="center" gap={3} className="w-full max-w-sm">
            <Text as="h2" weight="bold" className="text-xl sm:text-2xl leading-tight tracking-tight text-ink">
              {slide.title}
            </Text>

            <HStack hAlign="center" vAlign="center" gap={1.5} className="flex-wrap">
              {slide.chips.map((chip) => (
                <span
                  key={chip.label}
                  className={`inline-flex items-center rounded-lg px-2.5 py-1 text-xs font-bold ${CHIP_CLASS[chip.tone]}`}
                >
                  {chip.label}
                </span>
              ))}
            </HStack>

            <Text size="sm" className="text-muted leading-snug">
              {slide.subtitle}
            </Text>
          </VStack>

          <VStack hAlign="center" vAlign="center" className="flex-1 min-h-0 w-full py-3">
            <img
              src={slide.image}
              alt={slide.imageAlt}
              draggable={false}
              className="story-art h-full w-full object-contain drop-shadow-xl"
            />
          </VStack>
        </VStack>

        {/* Нижняя зона: подсказка или кнопка действия на последнем слайде */}
        <footer className="story-footer shrink-0">
          {slide.cta ? (
            <button
              type="button"
              onClick={() => {
                haptic('tap');
                onClose();
              }}
              className="t-btn-primary w-full !h-13 !rounded-2xl !text-base font-semibold"
            >
              {slide.cta}
            </button>
          ) : (
            <HStack hAlign="center">
              <Text size="sm" className="text-faint">
                Нажмите справа, чтобы продолжить ({index + 1} из {SLIDES.length})
              </Text>
            </HStack>
          )}
        </footer>
      </VStack>
    </section>,
    document.body
  );
}
