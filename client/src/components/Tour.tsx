import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { Role } from '../types';

export type TourStep = {
  /** Раздел, который нужно автоматически открыть для этого шага (для сквозного тура по всему процессу) */
  role?: Role;
  /** Подпись этапа процесса над заголовком */
  phase?: string;
  /** CSS-селектор; берётся первый видимый элемент. Обычно [data-tour="…"] */
  target: string;
  title: string;
  text: string;
  /** Текст для телефона / ТСД без упоминания клавиш и десктопных панелей */
  textMobile?: string;
};

type Rect = { top: number; left: number; width: number; height: number };

const PAD = 6;
const CARD_W = 340;
const CARD_H = 205;
const GAP = 12;

function findVisible(selector: string): HTMLElement | null {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

/**
 * Пошаговое обучение: умеет вести человека как внутри одного экрана, так и по ВСЕМУ процессу
 * (автоматически переключая разделы через onNavigate). Открывается только по желанию пользователя.
 */
export function Tour({
  steps,
  currentRole,
  onNavigate,
  onClose
}: {
  steps: TourStep[];
  currentRole?: Role;
  onNavigate?: (role: Role) => void;
  onClose: () => void;
}) {
  const [idx, setIdx] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [viewport, setViewport] = useState({ w: window.innerWidth, h: window.innerHeight });
  const cardRef = useRef<HTMLDivElement | null>(null);

  const step = steps[idx];
  const isLast = idx === steps.length - 1;

  const next = useCallback(() => {
    if (isLast) onClose();
    else setIdx((i) => i + 1);
  }, [isLast, onClose]);

  const prev = useCallback(() => setIdx((i) => Math.max(0, i - 1)), []);

  // Если шаг относится к другому разделу — переключаем раздел автоматически
  useEffect(() => {
    if (!step) return;
    if (step.role && onNavigate && currentRole !== step.role) {
      onNavigate(step.role);
    }
  }, [step, currentRole, onNavigate]);

  // Ждём появления целевого элемента после переключения раздела и отслеживаем его координаты
  useLayoutEffect(() => {
    if (!step) return;
    let raf = 0;
    let last = '';
    let scrolled = false;
    let attempts = 0;

    const loop = () => {
      const el = findVisible(step.target);
      if (el) {
        if (!scrolled) {
          scrolled = true;
          el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
        }
        const r = el.getBoundingClientRect();
        const key = [r.top, r.left, r.width, r.height, window.innerWidth, window.innerHeight].map(Math.round).join('|');
        if (key !== last) {
          last = key;
          setRect({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 });
          setViewport({ w: window.innerWidth, h: window.innerHeight });
        }
      } else {
        attempts += 1;
        // Если на телефоне этого элемента вообще нет (например, скрыт на мобильном), через ~350 мс переходим дальше
        if (attempts > 22 && (!step.role || currentRole === step.role)) {
          if (!isLast) setIdx((i) => i + 1);
          else onClose();
          return;
        }
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [step, currentRole, isLast, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') return;
      const onCardButton =
        cardRef.current?.contains(document.activeElement) && document.activeElement?.tagName === 'BUTTON';
      if ((e.key === 'Enter' || e.key === ' ') && onCardButton) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' || e.key === 'Enter') next();
      else if (e.key === 'ArrowLeft') prev();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [next, prev, onClose]);

  if (!step || !rect) return null;

  const { w: vw, h: vh } = viewport;
  const isTouchOrSmall = vw < 1024 || window.matchMedia('(pointer: coarse)').matches;
  let cardStyle: React.CSSProperties;
  if (vw < 640) {
    const lowerHalf = rect.top + rect.height / 2 > vh * 0.55;
    cardStyle = lowerHalf
      ? { left: 12, right: 12, top: 'calc(12px + env(safe-area-inset-top, 0px))' }
      : { left: 12, right: 12, bottom: 'calc(72px + env(safe-area-inset-bottom, 0px))' };
  } else {
    const left = Math.min(Math.max(12, rect.left), vw - CARD_W - 12);
    if (rect.top + rect.height + GAP + CARD_H < vh) cardStyle = { left, top: rect.top + rect.height + GAP, width: CARD_W };
    else if (rect.top - GAP - CARD_H > 0) cardStyle = { left, top: rect.top - GAP - CARD_H, width: CARD_W };
    else cardStyle = { left: vw / 2 - CARD_W / 2, bottom: 24, width: CARD_W };
  }

  return createPortal(
    <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label="Обучение">
      <div className="absolute inset-0" onClick={(e) => e.stopPropagation()} />
      <div className="tour-spot" style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }} />
      <div key={idx} ref={cardRef} className="tour-card" style={cardStyle}>
        <div className="flex items-start justify-between gap-3">
          <div className="text-[12px] font-semibold text-accent tabular-nums">
            {step.phase ? `${step.phase} · ` : ''}Шаг {idx + 1} из {steps.length}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть обучение"
            className="-mt-1 -mr-1 h-7 w-7 rounded-full flex items-center justify-center text-muted hover:bg-fill cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-1 text-[17px] font-bold text-ink leading-snug">{step.title}</div>
        <p className="mt-1.5 text-[14px] text-ink-2 leading-snug">
          {isTouchOrSmall && step.textMobile ? step.textMobile : step.text}
        </p>
        <div className="mt-4 flex items-center justify-between gap-3">
          <div className="flex gap-1.5" aria-hidden>
            {steps.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 rounded-full transition-[width,background-color] ${
                  i === idx ? 'w-4 bg-accent' : 'w-1.5 bg-line-strong'
                }`}
              />
            ))}
          </div>
          <div className="flex gap-2">
            {idx > 0 && (
              <button type="button" onClick={prev} className="t-btn-secondary t-btn-sm">
                Назад
              </button>
            )}
            <button type="button" onClick={next} className="t-btn-primary t-btn-sm" autoFocus>
              {isLast ? 'Готово' : 'Далее'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

const at = (name: string) => `[data-tour="${name}"]`;

/** Сквозной тур по всему бизнес-процессу оптовой базы (переключает разделы сам) */
export const FULL_PROCESS_TOUR: TourStep[] = [
  {
    role: 'products',
    phase: 'Этап 1 · База',
    target: at('prod-actions'),
    title: 'Загрузите или создайте товары',
    text: 'Перенесите номенклатуру из 1С, МойСклад или UMAG через «Импорт / Выгрузка» либо добавьте карточку товара с фото, закупочной ценой, наценкой % и штрихкодами штук и коробок.',
    textMobile: 'Добавляйте товары с фото, закупом, наценкой и штрихкодами или загрузите готовую базу из Excel.'
  },
  {
    role: 'receiving',
    phase: 'Этап 2 · Приход',
    target: 'main .t-toolbar',
    title: 'Приёмка товара от поставщика',
    text: 'Когда пришла машина: кладовщик сканирует коробки и штуки в черновик, а офис проверяет закупочные цены, наценку и проводит приёмку — остатки и долг поставщику обновляются сами.'
  },
  {
    role: 'labels',
    phase: 'Этап 3 · Маркировка',
    target: at('labels-options'),
    title: 'Этикетки со штрихкодами',
    text: 'Если на товаре или коробке нет штрихкода, распечатайте термоэтикетки любого размера прямо на принтер этикеток (можно в 1 клик сразу после приёмки).'
  },
  {
    role: 'invoice',
    phase: 'Этап 4 · Зал образцов',
    target: at('seller-goods'),
    title: 'Сбор заказа с клиентом',
    text: 'Продавец идёт с клиентом по залу, сканирует штрихкоды ТСД, сканером или камерой телефона и набирает количество штук или коробок.',
    textMobile: 'Сканируйте товар камерой или ТСД или нажимайте «+» в списке — позиции сразу попадают в накладную.'
  },
  {
    role: 'invoice',
    phase: 'Этап 5 · Оплата и чек',
    target: at('seller-pay'),
    title: 'Оплата, долг и печать чека с QR',
    text: 'Отметьте наличные, Kaspi, карту, в долг или «Позже» (оплата в кассе) и распечатайте чек 58/80 мм или накладную A4 с вашим логотипом и QR-кодом для склада.',
    textMobile: 'В «Накладной» выберите покупателя, способ оплаты (Kaspi, наличные, в долг) и отправьте заказ на склад.'
  },
  {
    role: 'office',
    phase: 'Этап 6 · Касса и долги',
    target: at('office-tabs'),
    title: 'Контроль оплат и долгов клиентов',
    text: 'Кассир принимает оплату по заказам из зала, ведёт индивидуальные спеццены постоянных оптовиков и принимает погашение долгов.'
  },
  {
    role: 'warehouse',
    phase: 'Этап 7 · Выдача',
    target: at('wh-scan'),
    title: 'Безошибочная выдача на складе',
    text: 'Клиент приходит на склад с чеком или ссылкой в телефоне. Кладовщик пикает QR-код, проверяет товары по полкам и нажимает «Выдать» — повторно по одной накладной товар никто не заберёт!'
  },
  {
    role: 'owner',
    phase: 'Этап 8 · Владелец',
    target: at('owner-tabs'),
    title: 'Полные отчёты, прибыль и конструктор чека',
    text: 'Смотрите выручку, прибыль, движение каждого товара и долги, скачивайте полный отчёт в Excel и настраивайте свой шаблон чека и подключение ТСД по Wi-Fi.'
  }
];

/** Подсказки по текущему разделу */
export const TOURS: Record<string, TourStep[]> = {
  invoice: [
    {
      target: at('seller-client'),
      title: '1. Покупатель',
      text: 'Выберите оптовика из списка (подтянутся его спеццены и крупный опт) или оставьте разового покупателя.'
    },
    {
      target: at('seller-goods'),
      title: '2. Товары',
      text: 'Сканируйте штрихкод штуки или коробки либо ищите по названию. Запись 24*код добавит сразу 24 шт.',
      textMobile: 'Нажмите + у товара или отсканируйте штрихкод камерой. Внизу появится полоска «Накладная».'
    },
    {
      target: at('seller-pay'),
      title: '3. Оплата и отправка на склад',
      text: 'Выберите Kaspi, наличные, карту или «В долг». После отправки заказ мгновенно появится у кладовщика.'
    }
  ],
  products: [
    {
      target: at('prod-kpi'),
      title: 'Оценка склада',
      text: 'Стоимость товаров в закупе и в опте, а также позиции, где остаток опустился ниже минимума.'
    },
    {
      target: at('prod-actions'),
      title: 'Карточка и перенос из 1С / UMAG',
      text: 'Кнопка «Импорт / Выгрузка» переносит базу из других систем и печатает складскую ведомость для инвентаризации.'
    },
    {
      target: at('prod-list'),
      title: 'Нажмите на строку товара',
      text: 'В карточке — фото, доп. штрихкоды, двусторонний расчёт наценки %, списание/инвентаризация и история всех движений.'
    }
  ],
  office: [
    {
      target: at('office-kpi'),
      title: 'Касса одним взглядом',
      text: 'Что ждёт оплаты, что уже можно выдавать, выручка за сегодня и общий долг клиентов.'
    },
    {
      target: at('office-tabs'),
      title: 'Накладные и должники',
      text: 'Переключайтесь между всеми заказами и базой клиентов с погашением долгов и персональными ценами.'
    }
  ],
  warehouse: [
    {
      target: at('wh-scan'),
      title: 'Скан QR с чека или телефона клиента',
      text: 'Отсканируйте QR-код накладной — откроется список сборки по полкам. Неоплаченные заказы система выдать не даст.'
    },
    {
      target: at('wh-list'),
      title: 'Живая очередь сборки',
      text: 'Новые оплаченные накладные появляются здесь мгновенно без перезагрузки страницы.'
    }
  ],
  receiving: [
    {
      target: 'main .kpi-strip',
      title: 'Склад считает — офис проводит',
      text: 'Видно, какие поставки сейчас сканируются на складе, какие ждут проверки цен в офисе и сколько мы должны поставщикам.'
    },
    {
      target: 'main .t-toolbar',
      title: 'Приёмки и поставщики',
      text: 'Создайте приёмку, отсканируйте приход (новые товары можно завести прямо на ходу), проверьте закуп/опт и проведите документ.'
    }
  ],
  labels: [
    {
      target: at('labels-options'),
      title: 'Любой размер и макет этикетки',
      text: 'Выберите стандартный размер или задайте свой в миллиметрах, включите логотип магазина и настройте порядок строк.'
    },
    {
      target: at('labels-list'),
      title: 'Список печати',
      text: 'Отметьте позиции или просто отсканируйте товары подряд — каждый скан прибавит одну этикетку.'
    }
  ],
  owner: [
    {
      target: at('owner-tabs'),
      title: 'Полная аналитика и настройки чека',
      text: 'Смотрите прибыль, продажи по каждому товару и журнал движения склада, скачивайте Excel на 7 листов и настраивайте макет чека с вашим логотипом.'
    }
  ]
};
