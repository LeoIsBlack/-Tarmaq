import type { useSwipeSheet } from '../hooks/useSwipeSheet';
import { HoldButton, stepTo, useNumberPop } from './HoldButton';
import { createPortal, flushSync } from 'react-dom';
import { bindEdgeSwipe } from '../lib/edgeSwipe';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject
} from 'react';
import { ChevronDown, ChevronRight, Minus, Plus, X } from 'lucide-react';
import { backTarget, openOverlays } from '../lib/back';
import { CircleProgress } from './ui21st/CircleProgress';

/** Человек выключил анимацию в системе — окна и экраны появляются сразу */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

/** Экран телефона или ТСД (уже 640 px) — для коротких подписей, которые нельзя переключить одним CSS */
export function useIsPhone(): boolean {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE_SHEET).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_SHEET);
    const onChange = () => setPhone(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return phone;
}

/**
 * Переключатель, который может не поместиться по ширине: его листают пальцем.
 * Край, за которым есть ещё варианты, растворяется, а выбранный вариант всегда на виду.
 */
export function ScrollTabs({ children, className = '' }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const measure = () => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setEdge((e) => (e.left === left && e.right === right ? e : { left, right }));
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, []);
  // Выбрали вариант у края — подвигаем ленту, чтобы он был виден целиком
  const selected = useRef<Element | null>(null);
  useEffect(() => {
    const el = ref.current;
    const item = el?.querySelector('[aria-checked="true"]');
    if (!el || !item || item === selected.current) return;
    selected.current = item;
    const a = el.getBoundingClientRect();
    const b = item.getBoundingClientRect();
    const shift = b.left < a.left + 28 ? b.left - a.left - 28 : b.right > a.right - 28 ? b.right - a.right + 28 : 0;
    if (shift) el.scrollBy({ left: shift, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  });
  return (
    <div
      ref={ref}
      onScroll={measure}
      className={`scroll-tabs max-w-full overflow-x-auto no-scrollbar ${edge.left ? 'more-left' : ''} ${
        edge.right ? 'more-right' : ''
      } ${className}`}
    >
      <div className="w-max max-sm:min-w-full">{children}</div>
    </div>
  );
}

/** Фото товара; файла нет или он не открылся — обычный значок вместо «сломанной картинки» */
export function ProductImage({ src, empty, isLazy }: { src?: string | null; empty: ReactNode; isLazy?: boolean }) {
  const [broken, setBroken] = useState('');
  if (!src || broken === src) return <>{empty}</>;
  return <img src={src} alt="" loading={isLazy ? 'lazy' : undefined} onError={() => setBroken(src)} className="h-full w-full object-cover" />;
}

/**
 * Поле с ценой: пока не печатают — «175 272», как везде в программе; нажали — обычное число без пробелов.
 * Наружу всегда отдаёт число с точкой, как раньше.
 */
export function MoneyInput({
  value,
  onChange,
  onFocus,
  onBlur,
  ref,
  ...rest
}: Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type' | 'inputMode'> & { value: string; onChange: (value: string) => void }) {
  const [editing, setEditing] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  // «175 272» при нажатии сменяется на «175272», и выделение от этого слетает: выделяем заново,
  // чтобы новая цена заменила старую, а не дописалась к ней
  useLayoutEffect(() => {
    if (editing) field.current?.select();
  }, [editing]);
  const [whole, cents] = value.split('.');
  const shown = editing || !/^\d+$/.test(whole) ? value.replace('.', ',') : Number(whole).toLocaleString('ru-RU') + (cents ? `,${cents}` : '');
  return (
    <input
      {...rest}
      ref={(el) => {
        field.current = el;
        if (typeof ref === 'function') ref(el);
        else if (ref) ref.current = el;
      }}
      data-money
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={shown}
      onFocus={(e) => {
        setEditing(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setEditing(false);
        onBlur?.(e);
      }}
      onChange={(e) => {
        const [head, ...tail] = e.target.value.replace(/,/g, '.').replace(/[^\d.]/g, '').split('.');
        onChange(tail.length ? `${head}.${tail.join('')}` : head);
      }}
    />
  );
}

/** Поле для текста в несколько строк: растёт вместе с текстом, и видно его целиком */
export function GrowingTextarea(props: ComponentProps<'textarea'>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.height = 'auto';
      if (el.scrollHeight) el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    // Окно выезжает и меняет ширину, поворот телефона — тоже
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [props.value]);
  return <textarea ref={ref} {...props} />;
}

/* ───── Группы полей, как в «Настройках» iPhone ───── */

/**
 * Белая группа строк на сером. title — о чём группа, note — пояснение под ней.
 * Окно с такими группами открывают с grouped: <TarmaqModal grouped>.
 */
export function FormGroup({
  title,
  note,
  children,
  className = ''
}: {
  title?: ReactNode;
  note?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`form-group ${className}`}>
      {title && <h4 className="form-group-title">{title}</h4>}
      <div className="form-box">{children}</div>
      {note && <div className="form-group-note">{note}</div>}
    </section>
  );
}

/**
 * Строка формы: подпись слева, значение справа. Длинный текст (комментарий) — stacked: подпись сверху.
 * note — подсказка или ошибка под строкой.
 */
export function FormRow({
  label,
  htmlFor,
  note,
  noteTone = 'muted',
  stacked = false,
  children
}: {
  label: ReactNode;
  htmlFor?: string;
  note?: ReactNode;
  noteTone?: 'muted' | 'danger';
  stacked?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`form-row ${stacked ? 'form-row-stacked' : ''}`}>
      <div className="form-row-line">
        <label htmlFor={htmlFor} className="form-row-label">
          {label}
        </label>
        <div className="form-row-control">{children}</div>
      </div>
      {note && <div className={`form-row-note ${noteTone === 'danger' ? 'text-danger' : ''}`}>{note}</div>}
    </div>
  );
}

/** Строка, которая открывает страницу или окно: подпись, справа значение и «›» */
export function LinkRow({
  label,
  hint,
  value,
  icon,
  onClick
}: {
  label: ReactNode;
  hint?: ReactNode;
  value?: ReactNode;
  icon?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} className="form-more">
      {icon && <span className="shrink-0 text-accent">{icon}</span>}
      <span className="min-w-0 flex-1 py-2">
        <span className="block break-words text-ink">{label}</span>
        {hint && <span className="block text-[13px] leading-[18px] text-muted">{hint}</span>}
      </span>
      {value !== undefined && <span className="max-w-[60%] shrink-0 truncate text-muted tabular-nums">{value}</span>}
      <ChevronRight className="h-4 w-4 shrink-0 text-faint" />
    </button>
  );
}

/** Редкие поля под одной строкой «Ещё». Раскрыли однажды — на этом устройстве так и останется */
export function FormMore({
  storageKey,
  label = 'Ещё',
  summary,
  reveal = 0,
  children
}: {
  storageKey: string;
  label?: string;
  /** Что внутри: заполненные значения или названия полей */
  summary?: string;
  /** Увеличили — раскрыть: внутри появилось поле, которое нужно заполнить */
  reveal?: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(`tarmaq.more.${storageKey}`) === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (reveal) setOpen(true);
  }, [reveal]);
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(`tarmaq.more.${storageKey}`, open ? '0' : '1');
    } catch {
      /* хранилище недоступно */
    }
  };
  return (
    <section className="form-group">
      <div className="form-box">
        <button type="button" onClick={toggle} aria-expanded={open} className="form-more">
          <span className="font-medium text-ink">{label}</span>
          {!open && summary && <span className="min-w-0 flex-1 truncate text-right text-muted">{summary}</span>}
          <ChevronDown className={`h-4 w-4 text-faint transition-transform ${open ? 'ml-auto rotate-180' : ''}`} />
        </button>
        {open && children}
      </div>
    </section>
  );
}

/** Количество: − число +. Число можно и вписать; пустое поле не ломает счёт */
export function Stepper({
  id,
  value,
  onChange,
  label,
  min = 1,
  max = 99_999,
  step = 1,
  inputRef
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  label: string;
  min?: number;
  max?: number;
  /** На сколько меняют кнопки; вписать можно любое число */
  step?: number;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const n = Math.floor(Number(value) || 0);
  const set = (next: number) => onChange(String(Math.max(min, Math.min(max, next))));
  const own = useRef<HTMLInputElement>(null);
  const field = inputRef ?? own;
  useNumberPop(field, n);
  const move = (dir: 1 | -1) => (size: number) => {
    if (dir > 0 ? n >= max : n <= min) return false;
    set(size > 1 ? stepTo(n, dir, size * step) : n + dir * step);
  };
  return (
    <div className="stepper" role="group" aria-label={label}>
      <HoldButton onStep={move(-1)} disabled={n <= min} aria-label={`${label}: меньше`}>
        <Minus className="h-5 w-5" strokeWidth={2.5} />
      </HoldButton>
      <input
        ref={field}
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={() => {
          if (n < min || n > max || String(n) !== value) set(n);
        }}
      />
      <HoldButton onStep={move(1)} disabled={n >= max} aria-label={`${label}: больше`}>
        <Plus className="h-5 w-5" strokeWidth={2.5} />
      </HoldButton>
    </div>
  );
}

/** То же для числа из данных: недописанное («1» на пути к «12») не применяется, поле можно очистить и набрать заново */
export function NumberStepper({
  value,
  label,
  min = 1,
  max = 99_999,
  step = 1,
  onCommit
}: {
  value: number;
  label: string;
  min?: number;
  max?: number;
  step?: number;
  onCommit: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Stepper
      value={draft ?? String(value)}
      label={label}
      min={min}
      max={max}
      step={step}
      onChange={(v) => {
        const n = Math.floor(Number(v));
        if (v.trim() !== '' && n >= min && n <= max) {
          setDraft(null);
          onCommit(n);
        } else {
          setDraft(v);
        }
      }}
    />
  );
}

/** Ширина, на которой окно — шторка снизу (как sm: в Tailwind) */
const PHONE_SHEET = '(max-width: 639.98px)';

/**
 * Шторку на телефоне можно смахнуть вниз пальцем, как в iOS: она едет за пальцем, фон светлеет.
 * Протянули примерно на палец или махнули вниз — onDismiss(); вернул false — шторка встаёт на место.
 */
function useSheetDrag(
  sheetRef: RefObject<HTMLDivElement | null>,
  backdropRef: RefObject<HTMLDivElement | null>,
  bodyRef: RefObject<HTMLDivElement | null>,
  /** Окно открыто */
  active: boolean,
  onDismiss: () => boolean,
  swipe?: ReturnType<typeof useSwipeSheet>
) {
  const gesture = useRef<{ id: number; startX: number; startY: number; lastY: number; lastT: number; speed: number; dragging: boolean } | null>(
    null
  );
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const setOffset = (dy: number, animate: boolean) => {
    if (swipe) return swipe.dragBody(dy);
    const sheet = sheetRef.current;
    const backdrop = backdropRef.current;
    if (!sheet) return;
    const height = dy > 0 ? sheet.offsetHeight || 1 : 1;
    sheet.style.transition = animate ? 'transform 0.34s var(--ease-ios)' : 'none';
    sheet.style.transform = dy > 0 ? `translateY(${dy}px)` : '';
    if (backdrop) {
      backdrop.style.transition = animate ? 'opacity 0.34s var(--ease-ios)' : 'none';
      backdrop.style.opacity = dy > 0 ? String(Math.max(0.2, 1 - dy / height)) : '';
    }
  };

  const finish = (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    if (g.dragging) release(Math.max(0, e.clientY - g.startY), g.speed, cancelled);
  };

  const release = (dy: number, speed: number, cancelled: boolean) => {
    if (swipe) return swipe.releaseBody(speed, cancelled);
    const sheet = sheetRef.current;
    const backdrop = backdropRef.current;
    const far = dy > Math.min(64, (sheet?.offsetHeight || 400) * 0.25);
    const fling = speed > 0.35 && dy > 24;
    if (!cancelled && (far || fling) && onDismissRef.current()) {
      // Уезжает вниз с того места, где отпустили, а не с начала
      sheet?.style.setProperty('--sheet-drag', `${dy}px`);
      backdrop?.style.setProperty('--backdrop-from', backdrop.style.opacity || '1');
      // Окно так и не закрылось (экран под ним не дал) — возвращаем на место
      window.setTimeout(() => {
        if (sheet?.isConnected && !backdrop?.hasAttribute('data-closing')) setOffset(0, true);
      }, 60);
      return;
    }
    setOffset(0, true);
  };

  // Содержимое прокручено до самого верха — шторку можно стянуть вниз и за него, а не только за заголовок.
  // Нужны touch-события: прокрутку браузер забирает у pointer-событий себе
  const actionsRef = useRef({ setOffset, release, swipe });
  actionsRef.current = { setOffset, release, swipe };
  useEffect(() => {
    const body = bodyRef.current;
    if (!active || !body) return;
    let g: { x: number; startY: number; lastY: number; lastT: number; speed: number; dragging: boolean } | null = null;
    const onStart = (e: TouchEvent) => {
      // Второй палец — уже не этот жест
      if (g?.dragging) actionsRef.current.setOffset(0, true);
      g = null;
      if (actionsRef.current.swipe?.hasPointer()) return;
      if (e.touches.length !== 1 || !window.matchMedia(PHONE_SHEET).matches || !(e.target instanceof Element)) return;
      // Поле, в котором печатают, и кнопки «− +» (их держат) не трогаем; с остального шторку можно тянуть
      if (e.target.closest('[role="slider"], input[type="range"], .hold-btn')) return;
      const field = e.target.closest('input, textarea, select, [contenteditable]');
      if (field && field === document.activeElement) return;
      for (let el: Element | null = e.target; el; el = el === body ? null : el.parentElement) {
        if (el.scrollTop > 0 || getComputedStyle(el).touchAction === 'none') return;
      }
      const t = e.touches[0];
      g = { x: t.clientX, startY: t.clientY, lastY: t.clientY, lastT: e.timeStamp, speed: 0, dragging: false };
    };
    const onMove = (e: TouchEvent) => {
      if (!g) return;
      const t = e.touches[0];
      if (!g.dragging) {
        const dy = t.clientY - g.startY;
        const dx = Math.abs(t.clientX - g.x);
        if (Math.max(Math.abs(dy), dx) < 6) return;
        // Вверх или вбок — обычная прокрутка
        if (dy <= dx || !e.cancelable) {
          g = null;
          return;
        }
        g.dragging = true;
        g.startY = t.clientY;
      }
      if (e.cancelable) e.preventDefault();
      g.speed = 0.4 * g.speed + (0.6 * (t.clientY - g.lastY)) / Math.max(1, e.timeStamp - g.lastT);
      g.lastY = t.clientY;
      g.lastT = e.timeStamp;
      actionsRef.current.setOffset(Math.max(0, t.clientY - g.startY), false);
    };
    const end = (cancelled: boolean) => {
      const was = g;
      g = null;
      if (was?.dragging) actionsRef.current.release(Math.max(0, was.lastY - was.startY), was.speed, cancelled);
    };
    const onEnd = () => end(false);
    const onCancel = () => end(true);
    body.addEventListener('touchstart', onStart, { passive: true });
    body.addEventListener('touchmove', onMove, { passive: false });
    body.addEventListener('touchend', onEnd);
    body.addEventListener('touchcancel', onCancel);
    return () => {
      body.removeEventListener('touchstart', onStart);
      body.removeEventListener('touchmove', onMove);
      body.removeEventListener('touchend', onEnd);
      body.removeEventListener('touchcancel', onCancel);
    };
  }, [active, bodyRef]);

  return {
    onPointerDown(e: ReactPointerEvent<HTMLElement>) {
      if (!window.matchMedia(PHONE_SHEET).matches) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      gesture.current = { id: e.pointerId, startX: e.clientX, startY: e.clientY, lastY: e.clientY, lastT: e.timeStamp, speed: 0, dragging: false };
    },
    onPointerMove(e: ReactPointerEvent<HTMLElement>) {
      const g = gesture.current;
      if (!g || g.id !== e.pointerId) return;
      const dy = e.clientY - g.startY;
      if (!g.dragging) {
        // Пока палец сдвинулся меньше 8 px — это нажатие (крестик должен нажиматься), а не жест
        if (Math.abs(e.clientX - g.startX) > Math.max(8, Math.abs(dy))) {
          gesture.current = null;
          return;
        }
        if (dy < 8) return;
        g.dragging = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }
      g.speed = 0.4 * g.speed + (0.6 * (e.clientY - g.lastY)) / Math.max(1, e.timeStamp - g.lastT);
      g.lastY = e.clientY;
      g.lastT = e.timeStamp;
      setOffset(Math.max(0, dy), false);
    },
    onPointerUp(e: ReactPointerEvent<HTMLElement>) {
      finish(e, false);
    },
    onPointerCancel(e: ReactPointerEvent<HTMLElement>) {
      finish(e, true);
    }
  };
}

interface ModalProps {
  /** Для поиска и фильтров не нужна защита от потери введённых данных. */
  trackChanges?: boolean;
  swipe?: ReturnType<typeof useSwipeSheet>;
  open: boolean;
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  maxWidthClass?: string;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
  /** В окне выбрано то, что не видно как ввод (кнопками, подставлено само) — клик мимо его не закрывает */
  dirty?: boolean;
  /** Esc: вернуть true, если окно само обработало (например, очистило поиск) и закрываться не надо */
  onEscape?: () => boolean;
  /** Серое окно с белыми группами строк (FormGroup) — для форм */
  grouped?: boolean;
}

/**
 * Окно в стиле iOS: на телефоне — «шторка» снизу, на компьютере — карточка по центру.
 * Белый заголовок, серая круглая кнопка закрытия, Escape закрывает.
 */
export function TarmaqModal({
  trackChanges = true,
  swipe,
  open,
  title,
  subtitle,
  icon,
  maxWidthClass = 'max-w-lg',
  onClose,
  footer,
  children,
  dirty = false,
  onEscape,
  grouped = false
}: ModalProps) {
  // Esc закрывает только это окно: перехватываем раньше обработчиков экрана под ним
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Сначала закрывается то, что открыто поверх: диалог подтверждения, раскрытый список, окно над этим окном
      if (openOverlays('[role="alertdialog"], [role="listbox"]').length > 0 || sheetRef.current?.querySelector('[role="menu"]')) return;
      const top = openOverlays('[role="dialog"]').pop();
      if (top && top !== sheetRef.current) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (onEscapeRef.current?.()) return;
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  // Защита от случайного закрытия: если в окне уже что-то ввели, клик мимо не теряет данные —
  // окно только покачивается. Закрыть можно крестиком, «Отменой» или Esc.
  const dirtyRef = useRef(false);
  const pressedOnBackdrop = useRef(false);
  const [nudge, setNudge] = useState(0);
  useEffect(() => {
    if (open) dirtyRef.current = false;
  }, [open]);

  // Окно уезжает плавно: после закрытия ещё ~0,3 с показываем последнее содержимое, уже без нажатий
  const [shown, setShown] = useState(open);
  const closing = shown && !open;
  const last = useRef({ title, subtitle, icon, footer, children });
  if (open) last.current = { title, subtitle, icon, footer, children };
  const view = open ? { title, subtitle, icon, footer, children } : last.current;
  const defaultSheet = useRef<HTMLDivElement>(null);
  const sheetRef = swipe?.sheetRef ?? defaultSheet;
  const backdropRef = useRef<HTMLDivElement>(null);
  const defaultShade = useRef<HTMLElement>(null);
  const shadeRef = swipe?.shadeRef ?? defaultShade;
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) {
      setShown(true);
      setNudge(0);
      // Открыли снова, пока окно ещё уезжало, — убираем следы жеста
      for (const el of [swipe ? null : sheetRef.current, backdropRef.current]) {
        el?.style.removeProperty('transform');
        el?.style.removeProperty('opacity');
        el?.style.removeProperty('transition');
      }
      return;
    }
    if (!shown) return;
    const t = window.setTimeout(() => setShown(false), prefersReducedMotion() ? 0 : 300);
    return () => window.clearTimeout(t);
  }, [open, shown]);

  const defaultDrag = useSheetDrag(sheetRef, backdropRef, bodyRef, open, () => {
    if (dirtyRef.current || dirty) {
      // Введённое не теряем: шторка возвращается на место и покачивается
      window.setTimeout(() => setNudge((n) => n + 1), 300);
      return false;
    }
    onCloseRef.current();
    return true;
  }, swipe);
  const drag = swipe ? {} : defaultDrag;
  const finishDismiss = useRef(swipe?.finishDismiss);
  finishDismiss.current = swipe?.finishDismiss;

  // Жест от края закрывает только верхнюю шторку, с той же защитой ввода, что и жест вниз.
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!open || !sheet || !window.matchMedia(PHONE_SHEET).matches) return;
    const edgeSwipe = bindEdgeSwipe(sheet, () => {
      const valid = () => backTarget() === sheet;
      if (!valid()) return null;
      return {
        top: sheet,
        dim: shadeRef.current,
        dimOpacity: 1,
        scroll: bodyRef.current,
        valid,
        blocked: () => dirtyRef.current || dirty,
        onBlocked: () => setNudge(n => n + 1),
        commit: () => flushSync(() => {
          // Шторка уже за краем окна, второй выезд вниз не нужен.
          setShown(false);
          (finishDismiss.current ?? onCloseRef.current)();
        })
      };
    });
    return edgeSwipe.dispose;
  }, [open, dirty]);

  // Содержимое появляется сразу вместе с open: окно камеры ищет в нём своё место в тот же миг
  if (!open && (!shown || (swipe && window.matchMedia(PHONE_SHEET).matches))) return null;

  return createPortal(
    <div
      ref={backdropRef}
      className={`sheet-backdrop fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:backdrop-blur-[2px] sm:p-4 ${
        closing ? 'ios-backdrop-out pointer-events-none' : 'ios-backdrop'
      }`}
      data-swipe-sheet={swipe ? '' : undefined}
      data-closing={closing ? '' : undefined}
      onPointerDown={(e) => {
        // Выделяли текст в поле и отпустили мышь снаружи — это не клик мимо окна
        pressedOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (closing || e.target !== e.currentTarget || !pressedOnBackdrop.current) return;
        if (dirtyRef.current || dirty) setNudge((n) => n + 1);
        else onClose();
      }}
      role="presentation"
    >
      <section ref={shadeRef} aria-hidden="true" className="pointer-events-none absolute inset-0 bg-black/35" />
      <div
        ref={sheetRef}
        {...swipe?.panel}
        // Уезжающее окно — уже не окно: «Назад» и Esc переходят к тому, что под ним
        role={closing ? undefined : 'dialog'}
        aria-modal={closing ? undefined : true}
        aria-hidden={closing || undefined}
        aria-label={view.title}
        className={`${
          closing ? 'ios-sheet-out' : nudge === 0 ? 'ios-sheet' : nudge % 2 ? 'modal-nudge-a' : 'modal-nudge-b'
        } kb-sheet relative w-full ${maxWidthClass} flex flex-col rounded-t-[22px] sm:rounded-[22px] ${
          grouped ? 'bg-fill' : 'bg-surface'
        } overflow-hidden shadow-[0_20px_60px_rgba(0,0,0,0.18)] safe-bottom`}
        onClick={(e) => e.stopPropagation()}
        onInput={() => {
          if (trackChanges) dirtyRef.current = true;
        }}
      >
        {/* «ручка» шторки на телефоне: за неё и за заголовок окно можно смахнуть вниз */}
        <div {...drag} className="ios-sheet-grab sm:hidden pt-2 pb-0.5">
          <div className="mx-auto h-1.5 w-10 rounded-full bg-line-strong" />
        </div>
        <div {...drag} className="ios-sheet-grab shrink-0 flex items-start justify-between gap-3 px-5 pt-3.5 sm:pt-4 pb-2">
          <div className="flex items-start gap-2.5 min-w-0">
            {view.icon && <span className="text-accent shrink-0 h-7 inline-flex items-center">{view.icon}</span>}
            <div className="min-w-0">
              <h3 className="text-[19px] font-bold tracking-tight text-ink">{view.title}</h3>
              {view.subtitle && <div className="text-[13px] text-muted mt-0.5">{view.subtitle}</div>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className={`relative h-11 w-11 -mr-1.5 -mt-1 shrink-0 rounded-full ${
              grouped ? 'bg-fill-2 hover:bg-line' : 'bg-fill hover:bg-fill-2'
            } text-muted flex items-center justify-center cursor-pointer`}
          >
            <X className="h-4 w-4" strokeWidth={2.5} />
          </button>
        </div>

        <div ref={bodyRef} className={`sheet-body flex-1 overflow-y-auto overscroll-contain pb-5 pt-2 ${grouped ? 'px-4' : 'px-5'}`}>{view.children}</div>

        {view.footer && (
          <div
            className={`shrink-0 py-3 flex flex-wrap items-center justify-end gap-2 max-sm:[&>button]:grow ${
              grouped ? 'sheet-footer px-4' : 'border-t border-line px-5'
            }`}
          >
            {view.footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

interface KpiCardProps {
  label: string;
  value: string;
  hint?: string;
  tone?: 'default' | 'accent' | 'success' | 'warning' | 'danger';
  progress?: number;
  className?: string;
  /** Нажатие показывает в списке именно то, что посчитано */
  onClick?: () => void;
  selected?: boolean;
}

/**
 * Показатель: подпись обычным текстом, крупное число, пояснение. Цвет — только у числа.
 * С onClick — ещё и фильтр, как плитки в «Напоминаниях» iPhone: нажали на число — в списке ровно эти строки.
 */
/** Длинный список показываем частями: тысячи строк сразу тормозят на ТСД. key — что сейчас отобрано */
export function useListPart<T>(list: T[], key: string, step = 100, initial = step) {
  const [part, setPart] = useState({ key, limit: initial });
  const limit = part.key === key ? part.limit : initial;
  return {
    shown: list.length > limit ? list.slice(0, limit) : list,
    rest: Math.max(0, list.length - limit),
    more: () => setPart({ key, limit: limit + step })
  };
}

/**
 * Последняя строка таблицы, а без colSpan — списка <ul>. Докрутили почти до конца — следующая часть
 * появляется сама, кнопка — запасной путь
 */
export function MoreRow({ rest, onMore, colSpan, step = 100 }: { rest: number; onMore: () => void; colSpan?: number; step?: number }) {
  const rowRef = useRef<HTMLElement>(null);
  const moreRef = useRef(onMore);
  moreRef.current = onMore;
  useEffect(() => {
    if (!rowRef.current || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) moreRef.current();
      },
      { rootMargin: '600px 0px' }
    );
    io.observe(rowRef.current);
    return () => io.disconnect();
  }, [rest]);
  if (rest === 0) return null;
  const button = (
    <button type="button" onClick={onMore} className="h-12 w-full text-[15px] font-medium text-accent hover:bg-fill cursor-pointer">
      Показать ещё {Math.min(step, rest)}
    </button>
  );
  if (colSpan === undefined) return <li ref={rowRef as RefObject<HTMLLIElement>}>{button}</li>;
  return (
    <tr ref={rowRef as RefObject<HTMLTableRowElement>}>
      <td colSpan={colSpan} className="!p-0">
        {button}
      </td>
    </tr>
  );
}

/**
 * Пустое состояние списка или поиска: всегда объясняет, почему пусто и что сделать дальше.
 */
export function EmptyState({
  art,
  title,
  hint,
  actions
}: {
  art?: ReactNode;
  title: ReactNode;
  hint?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-md px-4 py-8 text-center space-y-2">
      {art}
      <div className="text-[15px] font-semibold text-ink leading-snug">{title}</div>
      {hint && <div className="text-[13px] text-muted leading-snug">{hint}</div>}
      {actions && <div className="pt-1.5 flex flex-wrap items-center justify-center gap-2">{actions}</div>}
    </div>
  );
}

export function KpiCard({ label, value, hint, tone = 'default', progress, className = '', onClick, selected }: KpiCardProps) {
  const valueColor =
    selected
      ? 'text-accent-hover'
      : tone === 'accent'
      ? 'text-accent'
      : tone === 'success'
      ? 'text-success'
      : tone === 'warning'
      ? 'text-warning'
      : tone === 'danger'
      ? 'text-danger'
      : 'text-ink';

  const ringColor =
    tone === 'success'
      ? 'text-success'
      : tone === 'warning'
      ? 'text-warning'
      : tone === 'danger'
      ? 'text-danger'
      : 'text-accent';

  // Очень длинная сумма мельче, но видна целиком: обрезанное число хуже мелкого
  const valueSize = value.length > 15 ? 'text-[clamp(13px,8.6cqw,26px)]' : 'text-[clamp(17px,11.5cqw,26px)]';

  const Box = onClick ? 'button' : 'div';
  return (
    <Box
      {...(onClick ? { type: 'button' as const, onClick, 'aria-pressed': selected } : {})}
      className={`t-panel @container flex flex-col px-3.5 max-[380px]:px-2.5 py-3 sm:px-4 sm:py-3.5 min-w-0 text-left ${
        onClick ? 'kpi-filter' : ''
      } ${selected ? 'is-selected' : ''} ${className}`}
    >
      {/* Подпись занимает всё лишнее место: числа в соседних ячейках стоят на одной линии, даже если подпись в две строки */}
      <div className="flex flex-1 items-start justify-between gap-2 min-h-5">
        {/* В узкой плитке подпись чуть мельче, но слово видно целиком: «Заканчиваются» не упирается в край,
            «Выдано сегодня» не переносится */}
        <div className={`${label.length > 13 ? 'text-[clamp(11px,11.4cqw,13px)]' : 'text-[clamp(11px,13.2cqw,13px)]'} font-medium leading-5 ${selected ? 'text-accent-hover' : 'text-muted'}`}>{label}</div>
        {!selected && progress !== undefined && progress > 0 && (
          <CircleProgress
            progress={progress}
            size={20}
            radius={7.5}
            strokeWidth={2.5}
            indicatorClassName={ringColor}
            className="max-sm:hidden"
          />
        )}
      </div>
      <div
        className={`${valueSize} font-bold tracking-tight tabular-nums leading-tight mt-1 whitespace-nowrap overflow-hidden text-ellipsis ${valueColor}`}
        title={typeof value === "string" || typeof value === "number" ? String(value) : undefined}
      >
        {value}
      </div>
      <div
        className={`text-[12px] leading-snug mt-1 max-sm:hidden truncate w-full ${selected ? 'text-accent-hover' : 'text-muted'}`}
        title={hint}
      >
        {hint || '\u00A0'}
      </div>
    </Box>
  );
}
