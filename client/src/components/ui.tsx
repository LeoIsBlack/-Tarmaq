import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';
import { CircleProgress } from './ui21st/CircleProgress';

/** Человек выключил анимацию в системе — окна и экраны появляются сразу */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

/** Ширина, на которой окно — шторка снизу (как sm: в Tailwind) */
const PHONE_SHEET = '(max-width: 639.98px)';

/**
 * Шторку на телефоне можно смахнуть вниз пальцем, как в iOS: она едет за пальцем, фон светлеет.
 * Отпустили ниже трети высоты или резко махнули вниз — onDismiss(); вернул false — шторка встаёт на место.
 */
function useSheetDrag(
  sheetRef: RefObject<HTMLDivElement | null>,
  backdropRef: RefObject<HTMLDivElement | null>,
  onDismiss: () => boolean
) {
  const gesture = useRef<{ id: number; startY: number; lastY: number; lastT: number; speed: number; dragging: boolean } | null>(
    null
  );
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const setOffset = (dy: number, animate: boolean) => {
    const sheet = sheetRef.current;
    const backdrop = backdropRef.current;
    if (!sheet) return;
    sheet.style.transition = animate ? 'transform 0.34s var(--ease-ios)' : 'none';
    sheet.style.transform = dy > 0 ? `translateY(${dy}px)` : '';
    if (backdrop) {
      backdrop.style.transition = animate ? 'opacity 0.34s var(--ease-ios)' : 'none';
      backdrop.style.opacity = dy > 0 ? String(Math.max(0.2, 1 - dy / (sheet.offsetHeight || 1))) : '';
    }
  };

  const finish = (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    if (!g.dragging) return;
    const sheet = sheetRef.current;
    const backdrop = backdropRef.current;
    const dy = Math.max(0, e.clientY - g.startY);
    const far = dy > Math.min(140, (sheet?.offsetHeight || 400) * 0.3);
    const fling = g.speed > 0.6 && dy > 24;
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

  return {
    onPointerDown(e: ReactPointerEvent<HTMLElement>) {
      if (!window.matchMedia(PHONE_SHEET).matches) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      gesture.current = { id: e.pointerId, startY: e.clientY, lastY: e.clientY, lastT: e.timeStamp, speed: 0, dragging: false };
    },
    onPointerMove(e: ReactPointerEvent<HTMLElement>) {
      const g = gesture.current;
      if (!g || g.id !== e.pointerId) return;
      const dy = e.clientY - g.startY;
      if (!g.dragging) {
        // Пока палец сдвинулся меньше 8 px — это нажатие (крестик должен нажиматься), а не жест
        if (dy < 8) return;
        g.dragging = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }
      g.speed = (e.clientY - g.lastY) / Math.max(1, e.timeStamp - g.lastT);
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
}

/**
 * Окно в стиле iOS: на телефоне — «шторка» снизу, на компьютере — карточка по центру.
 * Белый заголовок, серая круглая кнопка закрытия, Escape закрывает.
 */
export function TarmaqModal({
  open,
  title,
  subtitle,
  icon,
  maxWidthClass = 'max-w-lg',
  onClose,
  footer,
  children,
  dirty = false,
  onEscape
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
      // Сначала закрывается то, что открыто поверх: диалог подтверждения или раскрытый список
      if (document.querySelector('[role="alertdialog"], [role="listbox"]')) return;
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
  const sheetRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) {
      setShown(true);
      setNudge(0);
      // Открыли снова, пока окно ещё уезжало, — убираем следы жеста
      for (const el of [sheetRef.current, backdropRef.current]) {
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

  const drag = useSheetDrag(sheetRef, backdropRef, () => {
    if (dirtyRef.current || dirty) {
      // Введённое не теряем: шторка возвращается на место и покачивается
      window.setTimeout(() => setNudge((n) => n + 1), 300);
      return false;
    }
    onCloseRef.current();
    return true;
  });

  if (!shown) return null;

  return (
    <div
      ref={backdropRef}
      className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/35 sm:backdrop-blur-[2px] sm:p-4 ${
        closing ? 'ios-backdrop-out pointer-events-none' : 'ios-backdrop'
      }`}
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
      <div
        ref={sheetRef}
        // Уезжающее окно — уже не окно: «Назад» и Esc переходят к тому, что под ним
        role={closing ? undefined : 'dialog'}
        aria-modal={closing ? undefined : true}
        aria-hidden={closing || undefined}
        aria-label={view.title}
        className={`${
          closing ? 'ios-sheet-out' : nudge === 0 ? 'ios-sheet' : nudge % 2 ? 'modal-nudge-a' : 'modal-nudge-b'
        } w-full ${maxWidthClass} max-h-[92vh] flex flex-col rounded-t-[22px] sm:rounded-[22px] bg-white overflow-hidden shadow-[0_20px_60px_rgba(0,0,0,0.18)] safe-bottom`}
        onClick={(e) => e.stopPropagation()}
        onInput={() => {
          dirtyRef.current = true;
        }}
      >
        {/* «ручка» шторки на телефоне: за неё и за заголовок окно можно смахнуть вниз */}
        <div {...drag} className="ios-sheet-grab sm:hidden pt-2 pb-0.5">
          <div className="mx-auto h-1.5 w-10 rounded-full bg-line-strong" />
        </div>
        <div {...drag} className="ios-sheet-grab shrink-0 flex items-start justify-between gap-3 px-5 pt-3.5 sm:pt-4 pb-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {view.icon && <span className="text-accent shrink-0">{view.icon}</span>}
            <div className="min-w-0">
              <h3 className="text-[19px] font-bold tracking-tight text-ink">{view.title}</h3>
              {view.subtitle && <div className="text-[13px] text-muted mt-0.5">{view.subtitle}</div>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="h-8 w-8 shrink-0 rounded-full bg-fill text-muted hover:bg-fill-2 flex items-center justify-center cursor-pointer"
          >
            <X className="h-4 w-4" strokeWidth={2.5} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain px-5 pb-5 pt-2">{view.children}</div>

        {view.footer && (
          <div className="shrink-0 border-t border-line px-5 py-3 flex flex-wrap items-center justify-end gap-2">
            {view.footer}
          </div>
        )}
      </div>
    </div>
  );
}

interface KpiCardProps {
  label: string;
  value: string;
  hint?: string;
  tone?: 'default' | 'accent' | 'success' | 'warning' | 'danger';
  progress?: number;
  className?: string;
}

/** Показатель: подпись обычным текстом, крупное число, пояснение. Цвет — только у числа. */
export function KpiCard({ label, value, hint, tone = 'default', progress, className = '' }: KpiCardProps) {
  const valueColor =
    tone === 'accent'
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

  return (
    <div className={`t-panel @container px-3.5 py-3 sm:px-4 sm:py-3.5 min-w-0 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="text-[13px] font-medium text-muted leading-tight">{label}</div>
        {progress !== undefined && (
          <CircleProgress
            progress={progress}
            size={20}
            radius={7.5}
            strokeWidth={2.5}
            indicatorClassName={ringColor}
          />
        )}
      </div>
      <div
        className={`text-[clamp(17px,11.5cqw,26px)] font-bold tracking-tight tabular-nums leading-tight mt-1 whitespace-nowrap overflow-hidden text-ellipsis ${valueColor}`}
        title={typeof value === "string" || typeof value === "number" ? String(value) : undefined}
      >
        {value}
      </div>
      {hint && <div className="text-[12px] text-muted leading-snug mt-1 max-sm:hidden">{hint}</div>}
    </div>
  );
}
