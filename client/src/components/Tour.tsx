import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { Role } from '../types';

export type TourStep = {
  /** Раздел, который нужно автоматически открыть для этого шага (для сквозного тура по всему процессу) */
  role?: Role;
  /** CSS-селектор: берётся первый видимый элемент. Несколько — по порядку: на телефоне части экрана спрятаны */
  target: string | string[];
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

function findVisible(target: string | string[]): HTMLElement | null {
  for (const selector of Array.isArray(target) ? target : [target]) {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return el;
    }
  }
  return null;
}

/** Есть ли на открытом экране хоть что-то, о чём можно подсказать */
export const hasHints = (role: string): boolean => (TOURS[role] || []).some((s) => findVisible(s.target));

/**
 * Пошаговое обучение: умеет вести человека как внутри одного экрана, так и по ВСЕМУ процессу
 * (автоматически переключая разделы через onNavigate). Открывается только по желанию пользователя.
 */
export function Tour({
  steps: allSteps,
  currentRole,
  onNavigate,
  onClose
}: {
  steps: TourStep[];
  currentRole?: Role;
  onNavigate?: (role: Role) => void;
  onClose: () => void;
}) {
  // Подсказки по экрану: шаги о том, чего сейчас не видно, не считаем и не показываем
  const [steps] = useState(() => (onNavigate ? allSteps : allSteps.filter((s) => findVisible(s.target))));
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

  useEffect(() => {
    if (steps.length === 0) onClose();
  }, [steps, onClose]);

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
          const { top, height } = el.getBoundingClientRect();
          // Длинный список показываем с начала, остальное ставим посередине
          if (height > window.innerHeight * 0.7) window.scrollBy({ top: top - 100, behavior: 'smooth' });
          else el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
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
    const lowerHalf = rect.height < vh * 0.7 && rect.top + rect.height / 2 > vh * 0.55;
    cardStyle = lowerHalf
      ? { left: 12, right: 12, top: 'calc(12px + env(safe-area-inset-top, 0px))' }
      : { left: 12, right: 12, bottom: 'calc(84px + env(safe-area-inset-bottom, 0px))' };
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
          <div className="min-w-0 pt-0.5 text-[17px] font-bold text-ink leading-snug">{step.title}</div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть обучение"
            className="h-11 w-11 -mr-2 -mt-2 shrink-0 rounded-full flex items-center justify-center text-muted hover:bg-fill cursor-pointer"
          >
            <span className="h-7 w-7 rounded-full bg-fill flex items-center justify-center">
              <X className="h-4 w-4" strokeWidth={2.5} />
            </span>
          </button>
        </div>
        <p className="mt-1.5 text-[15px] text-ink-2 leading-snug" aria-live="polite">
          {isTouchOrSmall && step.textMobile ? step.textMobile : step.text}
        </p>
        <div className="mt-4 flex items-center justify-between gap-3">
          <span className="text-[14px] text-muted tabular-nums">
            {steps.length > 1 && `${idx + 1} из ${steps.length}`}
          </span>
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

/** Весь путь товара, раздел за разделом (разделы открываются сами) */
export const FULL_PROCESS_TOUR: TourStep[] = [
  {
    role: 'products',
    target: at('prod-actions'),
    title: 'Товар заводится сканом',
    text: 'Отсканируйте штрихкод: название, бренд и категория подставятся сами, останется цена. Готовый каталог из 1С, МойСклад или UMAG загружается через Excel.'
  },
  {
    role: 'receiving',
    target: at('recv-add'),
    title: 'Приход от поставщика',
    text: 'Создайте приёмку и сканируйте всё подряд, незнакомые товары тоже. Офис проверит цены и проведёт её: остатки и долг поставщику обновятся сами.'
  },
  {
    role: 'labels',
    target: at('labels-options'),
    title: 'Нет штрихкода? Напечатайте',
    text: 'Отметьте товары и напечатайте этикетки на рулоне любого размера. После приёмки список уже готов: сколько пришло, столько и этикеток.'
  },
  {
    role: 'invoice',
    target: at('seller-goods'),
    title: 'Продажа',
    text: 'Идите с клиентом по залу и сканируйте товары или нажимайте «+» в списке. Если перед штрихкодом набрать 24*, добавится сразу 24 шт.',
    textMobile: 'Идите с клиентом по залу и сканируйте товары или нажимайте «+». Всё собирается в накладной внизу экрана.'
  },
  {
    role: 'invoice',
    target: [at('seller-pay'), at('seller-cart-bar'), at('seller-goods')],
    title: 'Оплата и чек',
    text: 'Kaspi, наличные, карта, в долг или позже в кассе. В чеке или накладной A4 печатается QR-код, по нему склад выдаст товар.',
    textMobile: 'В накладной выберите клиента и оплату: Kaspi, наличные, в долг или позже в кассе. Затем отправьте её на склад.'
  },
  {
    role: 'office',
    target: at('office-tabs'),
    title: 'Оплаты и долги',
    text: 'Видно, кто заплатил, кто должен и сколько. Долг можно принимать частями, а постоянным клиентам назначить свои цены.'
  },
  {
    role: 'warehouse',
    target: at('wh-scan'),
    title: 'Выдача по QR-коду',
    text: 'Клиент показывает чек или телефон. Кладовщик сканирует QR-код, собирает товары по полкам и нажимает «Выдать». Второй раз по той же накладной товар не выдать.'
  },
  {
    role: 'owner',
    target: at('owner-reports'),
    title: 'Отчёты',
    text: 'Выручка, прибыль, долги и история каждого товара. Всё сохраняется в Excel.'
  },
  {
    role: 'cabinet',
    target: at('settings-staff'),
    title: 'Кабинет',
    text: 'Кто из сотрудников на связи и сколько продал. Здесь же реквизиты, вид чека и подключение телефонов.'
  }
];

/** Подсказки по открытому экрану: показываем только то, что сейчас на нём видно */
export const TOURS: Record<string, TourStep[]> = {
  home: [
    {
      target: at('home-search'),
      title: 'Поиск по всему',
      text: 'Название или штрихкод товара, номер накладной, имя клиента. Нажмите на найденное, и оно откроется.'
    },
    {
      target: at('home-sections'),
      title: 'Разделы',
      text: 'Кружок на значке показывает, сколько дел ждёт: новые заказы, накладные к выдаче, незаконченные приёмки.'
    },
    {
      target: at('home-popular'),
      title: 'Частые дела',
      text: 'Открывают сразу нужное место: должников, новую приёмку, товары, которых осталось мало.'
    },
    {
      target: at('scan'),
      title: 'Скан',
      text: 'Работает в любом разделе. В «Продаже» добавит товар в накладную, на главном экране покажет цену и остаток.'
    }
  ],
  invoice: [
    {
      target: at('seller-client'),
      title: 'Кто покупает',
      text: 'Выберите клиента, и цены станут его. Разовому покупателю ничего выбирать не нужно.'
    },
    {
      target: at('seller-goods'),
      title: 'Что покупает',
      text: 'Сканируйте штуку или коробку либо найдите товар по названию. Если перед штрихкодом набрать 24*, добавится сразу 24 шт.',
      textMobile: 'Отсканируйте штрихкод или нажмите «+» у товара. Внизу появится строка «Накладная».'
    },
    {
      target: at('seller-pay'),
      title: 'Как платит',
      text: 'Выберите оплату и отправьте накладную. Кладовщик увидит её сразу.'
    },
    {
      target: at('seller-cart-bar'),
      title: 'Накладная',
      text: 'Нажмите, чтобы выбрать клиента и оплату и отправить накладную на склад.'
    }
  ],
  products: [
    {
      target: at('prod-kpi'),
      title: 'Нажмите на число',
      text: 'В списке останутся только эти товары: что заканчивается или чего уже нет. «Все товары» вернут полный список.'
    },
    {
      target: at('prod-actions'),
      title: 'Новый товар',
      text: 'Отсканируйте штрихкод: название, бренд и категория подставятся сами. Большой каталог удобнее загрузить из Excel.'
    },
    {
      target: at('prod-list'),
      title: 'Карточка товара',
      text: 'Нажмите на строку. В карточке цены, остаток, фото, все штрихкоды и история: когда привезли, продали и списали.'
    }
  ],
  office: [
    {
      target: at('office-kpi'),
      title: 'Нажмите на число',
      text: 'Кто не заплатил, что ждёт выдачи, кто должен: в списке останутся ровно они. Нажмите ещё раз, и вернутся все.'
    },
    {
      target: at('office-tabs'),
      title: 'Накладные и клиенты',
      text: 'Во вкладке «Клиенты» долги, телефоны и личные цены. Там же принимают оплату долга.'
    }
  ],
  warehouse: [
    {
      target: at('wh-kpi'),
      title: 'Нажмите на число',
      text: 'Что можно выдавать, что ещё не оплачено и что выдали сегодня.'
    },
    {
      target: at('wh-camera'),
      title: 'Сканируйте QR-код клиента',
      text: 'Он на чеке и на странице в телефоне клиента. Накладная откроется сама.'
    },
    {
      target: at('wh-list'),
      title: 'Новые накладные приходят сами',
      text: 'Продавец отправил, и накладная уже здесь. Нажмите на неё, чтобы собрать товар.'
    },
    {
      target: at('pick-list'),
      title: 'Собирайте по полкам',
      text: 'Сканируйте каждый товар: он отметится сам, а чужой программа не примет. Товар без штрихкода отметьте кнопкой.'
    },
    {
      target: at('pick-bar'),
      title: 'Выдача',
      text: 'Когда всё проверено, нажмите «Выдать». Остаток спишется, а накладная закроется.'
    }
  ],
  receiving: [
    {
      target: at('recv-kpi'),
      title: 'Нажмите на число',
      text: 'Что сейчас считают на складе, что ждёт проверки цен в офисе и что уже проведено.'
    },
    {
      target: at('recv-add'),
      title: 'Новая приёмка',
      text: 'Укажите поставщика и сканируйте товары подряд. Незнакомый штрихкод программа найдёт в своей базе и сама подставит название.'
    },
    {
      target: at('rcpt-scan'),
      title: 'Сканируйте всё подряд',
      text: 'Один скан добавляет одну штуку, скан коробки сразу всю коробку. Если товара ещё нет в каталоге, откроется карточка с найденным названием.'
    },
    {
      target: at('rcpt-post'),
      title: 'Закончили считать',
      text: 'Сверьте количество и нажмите кнопку. Когда приёмку проведут, остатки вырастут, а долг поставщику запишется сам.'
    }
  ],
  labels: [
    {
      target: at('labels-list'),
      title: 'Отметьте, что напечатать',
      text: 'Нажмите на товар или отсканируйте его. Каждый скан прибавляет одну этикетку.'
    },
    {
      target: at('labels-options'),
      title: 'Размер и вид этикетки',
      text: 'Выберите размер рулона. В «Макете» можно убрать лишнее, поменять строки местами и добавить логотип.'
    }
  ],
  owner: [
    {
      target: at('owner-period'),
      title: 'За какое время',
      text: 'Сегодня, неделя, месяц или свои даты. Пересчитаются все числа ниже.'
    },
    {
      target: at('owner-reports'),
      title: 'Откуда взялось число',
      text: 'Нажмите на число или раздел, и увидите сами продажи, долги и товары.'
    },
    {
      target: at('owner-excel'),
      title: 'Отчёт в Excel',
      text: 'Сохраняется весь отчёт сразу или только открытый раздел.'
    }
  ],
  cabinet: [
    {
      target: at('settings-staff'),
      title: 'Сотрудники',
      text: 'Зелёная точка: программа у человека сейчас открыта. Нажмите на имя, и увидите его продажи, выдачи и доступы.'
    },
    {
      target: at('staff-add'),
      title: 'Новый сотрудник',
      text: 'У каждого свой вход по телефону и паролю. Здесь же выбирают, что человеку видно и что он может менять.'
    },
    {
      target: at('settings-devices'),
      title: 'Телефоны и ТСД',
      text: 'Нажмите, и появится QR-код. Наведите на него камеру телефона, и программа откроется там. Телефон должен быть в том же Wi-Fi.'
    }
  ]
};
