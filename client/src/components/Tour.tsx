import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export type TourStep = {
  /** CSS-селектор; берётся первый видимый элемент. Обычно [data-tour="…"] */
  target: string;
  title: string;
  text: string;
  /** Текст для телефона, если там нет того, о чём говорит обычный (например, кнопок Excel) */
  textMobile?: string;
};

type Rect = { top: number; left: number; width: number; height: number };

const PAD = 6;
const CARD_W = 320;
const CARD_H = 190;
const GAP = 12;

function findVisible(selector: string): HTMLElement | null {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

/**
 * Пошаговое обучение: экран затемняется, видна только нужная область, рядом короткая подсказка.
 * Пока оно открыто, клавиши не доходят до приложения (F9 не оформит продажу за затемнением).
 * Esc — закрыть, ← → и Enter — листать.
 */
export function Tour({ steps, onClose }: { steps: TourStep[]; onClose: () => void }) {
  // Шаги, чьих областей нет на экране (например, бокового меню на телефоне), пропускаем
  const visibleSteps = useMemo(() => steps.filter((s) => findVisible(s.target)), [steps]);
  const [idx, setIdx] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [viewport, setViewport] = useState({ w: window.innerWidth, h: window.innerHeight });
  const cardRef = useRef<HTMLDivElement | null>(null);

  const step = visibleSteps[idx];
  const isLast = idx === visibleSteps.length - 1;

  const next = useCallback(() => {
    if (isLast) onClose();
    else setIdx((i) => i + 1);
  }, [isLast, onClose]);
  const prev = useCallback(() => setIdx((i) => Math.max(0, i - 1)), []);

  // Прокручиваем к области и следим за её положением; состояние меняем, только когда оно сдвинулось
  useLayoutEffect(() => {
    if (!step) return;
    const el = findVisible(step.target);
    if (!el) return;
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
    let raf = 0;
    let last = '';
    const loop = () => {
      const r = el.getBoundingClientRect();
      const key = [r.top, r.left, r.width, r.height, window.innerWidth, window.innerHeight].map(Math.round).join('|');
      if (key !== last) {
        last = key;
        setRect({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 });
        setViewport({ w: window.innerWidth, h: window.innerHeight });
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') return;
      // Enter и пробел на кнопке подсказки — обычное нажатие этой кнопки
      const onCardButton = cardRef.current?.contains(document.activeElement) && document.activeElement?.tagName === 'BUTTON';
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

  useEffect(() => {
    if (visibleSteps.length === 0) onClose();
  }, [visibleSteps.length, onClose]);

  if (!step || !rect) return null;

  // Телефон: карточка внизу, а если область в нижней половине — вверху, чтобы её не закрыть.
  // Компьютер: под областью, если влезает, иначе над ней.
  const { w: vw, h: vh } = viewport;
  let cardStyle: React.CSSProperties;
  if (vw < 640) {
    const lowerHalf = rect.top + rect.height / 2 > vh * 0.55;
    cardStyle = lowerHalf
      ? { left: 12, right: 12, top: 'calc(12px + env(safe-area-inset-top, 0px))' }
      : { left: 12, right: 12, bottom: 'calc(12px + env(safe-area-inset-bottom, 0px))' };
  } else {
    const left = Math.min(Math.max(12, rect.left), vw - CARD_W - 12);
    if (rect.top + rect.height + GAP + CARD_H < vh) cardStyle = { left, top: rect.top + rect.height + GAP, width: CARD_W };
    else if (rect.top - GAP - CARD_H > 0) cardStyle = { left, top: rect.top - GAP - CARD_H, width: CARD_W };
    else cardStyle = { left: vw / 2 - CARD_W / 2, bottom: 24, width: CARD_W };
  }

  return createPortal(
    <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label="Обучение">
      {/* Прозрачный слой: клики мимо подсказки не уходят в приложение */}
      <div className="absolute inset-0" onClick={(e) => e.stopPropagation()} />
      <div className="tour-spot" style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }} />
      <div key={idx} ref={cardRef} className="tour-card" style={cardStyle}>
        <div className="flex items-start justify-between gap-3">
          <div className="text-[12px] font-semibold text-accent tabular-nums">
            {idx + 1} из {visibleSteps.length}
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
        <p className="mt-1.5 text-[14px] text-ink-2 leading-snug">{viewport.w < 640 && step.textMobile ? step.textMobile : step.text}</p>
        <div className="mt-4 flex items-center justify-between gap-3">
          <div className="flex gap-1.5" aria-hidden>
            {visibleSteps.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 rounded-full transition-[width,background-color] ${i === idx ? 'w-4 bg-accent' : 'w-1.5 bg-line-strong'}`}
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
              {isLast ? 'Понятно' : 'Далее'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

const at = (name: string) => `[data-tour="${name}"]`;

const HELP_STEP: TourStep = {
  target: at('help'),
  title: 'Подсказки всегда здесь',
  text: 'Нажмите «Обучение», чтобы пройти подсказки ещё раз.'
};

/** Короткие туры по разделам: только то, что нужно в первый день */
export const TOURS: Record<string, TourStep[]> = {
  invoice: [
    {
      target: 'aside nav[aria-label="Разделы"], nav.fixed[aria-label="Разделы"]',
      title: 'Разделы',
      text: 'Продажа, заказы, склад и товары. Переключайтесь нажатием или клавишами Alt+1…6.'
    },
    {
      target: at('seller-client'),
      title: '1. Покупатель',
      text: 'Выберите оптовика из списка или добавьте нового. Для разового покупателя шаг можно пропустить.'
    },
    {
      target: at('seller-goods'),
      title: '2. Товары',
      text: 'Отсканируйте штрихкод, и товар попадёт в накладную. Без сканера найдите товар по названию.',
      textMobile: 'Нажмите + у товара или отсканируйте штрихкод. Внизу появится «Накладная»: в ней покупатель, оплата и печать.'
    },
    {
      target: at('seller-cart'),
      title: 'Накладная',
      text: 'Всё, что берёт клиент. Количество меняется кнопками − и + или вводом числа.'
    },
    {
      target: at('seller-pay'),
      title: '3. Оплата',
      text: 'Отметьте, как платит клиент. С «Позже» склад не выдаст товар, пока клиент не оплатит. «В долг» и «Частично» доступны только покупателю из списка.'
    },
    {
      target: at('submit'),
      title: 'На склад',
      text: 'Накладная сразу появится у кладовщика. Если нужна бумага, нажмите «Отправить и напечатать» (F9). Клиент придёт на склад с QR-кодом.'
    },
    HELP_STEP
  ],
  office: [
    {
      target: at('office-kpi'),
      title: 'Сводка',
      text: 'Что ждёт оплаты и выдачи, сколько принято сегодня и сколько должны клиенты.'
    },
    {
      target: at('office-tabs'),
      title: 'Накладные и клиенты',
      text: 'В «Накладных» все продажи. В «Клиентах» долги, спеццены и история расчётов.'
    },
    {
      target: at('office-search'),
      title: 'Поиск',
      text: 'По номеру накладной, покупателю или продавцу.'
    },
    {
      target: at('office-list'),
      title: 'Список',
      text: 'Откройте накладную, чтобы принять оплату, распечатать её или отменить.'
    },
    HELP_STEP
  ],
  warehouse: [
    {
      target: at('wh-kpi'),
      title: 'Что ждёт выдачи',
      text: 'Сколько накладных готово к выдаче, сколько не оплачено и сколько выдано сегодня.'
    },
    {
      target: at('wh-scan'),
      title: 'Скан накладной',
      text: 'Отсканируйте QR-код с накладной клиента, и откроется проверка товара.'
    },
    {
      target: at('wh-camera'),
      title: 'Нет сканера?',
      text: 'QR-код можно считать камерой телефона.'
    },
    {
      target: at('wh-list'),
      title: 'Очередь',
      text: 'Оплаченные стоят сверху. Неоплаченные выдавать нельзя, клиента нужно вернуть к продавцу.'
    },
    HELP_STEP
  ],
  products: [
    {
      target: at('prod-kpi'),
      title: 'Склад одним взглядом',
      text: 'Сколько товаров, на какую сумму и что пора докупить.'
    },
    {
      target: at('prod-search'),
      title: 'Поиск товара',
      text: 'По названию, артикулу, штрихкоду или полке.'
    },
    {
      target: at('prod-actions'),
      title: 'Добавить товар',
      text: 'Один товар добавьте кнопкой «+ Товар». Много сразу загрузите через меню «Excel»: скачайте шаблон, заполните и загрузите.',
      textMobile: 'Новый товар добавьте кнопкой «+». Много товаров сразу загружают из Excel на компьютере.'
    },
    {
      target: at('prod-list'),
      title: 'Каталог',
      text: 'Цены, остатки и полки. Нажмите на товар, чтобы изменить его.'
    },
    HELP_STEP
  ],
  labels: [
    {
      target: at('labels-options'),
      title: 'Размер и код',
      text: 'Размер этикетки и какой штрихкод печатать: на штуку или на коробку.'
    },
    {
      target: at('labels-list'),
      title: 'Что печатаем',
      text: 'Отметьте товары и укажите, сколько этикеток нужно.'
    },
    {
      target: at('labels-preview'),
      title: 'Предпросмотр',
      text: 'Так этикетка выйдет из принтера. Печатайте кнопкой вверху или клавишей F9.'
    },
    HELP_STEP
  ],
  owner: [
    {
      target: at('owner-tabs'),
      title: 'Отчёты и настройки',
      text: 'В отчётах выручка и долги. В настройках реквизиты для накладной и адрес для телефонов.'
    },
    {
      target: at('owner-period'),
      title: 'Период',
      text: 'Сегодня, неделя, месяц или всё время.'
    },
    HELP_STEP
  ]
};
