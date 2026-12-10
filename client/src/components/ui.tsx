import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { CircleProgress } from './ui21st/CircleProgress';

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

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/35 backdrop-blur-[2px] sm:p-4"
      onPointerDown={(e) => {
        // Выделяли текст в поле и отпустили мышь снаружи — это не клик мимо окна
        pressedOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget || !pressedOnBackdrop.current) return;
        if (dirtyRef.current || dirty) setNudge((n) => n + 1);
        else onClose();
      }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`${nudge === 0 ? 'sheet-in' : nudge % 2 ? 'modal-nudge-a' : 'modal-nudge-b'} w-full ${maxWidthClass} max-h-[92vh] flex flex-col rounded-t-[22px] sm:rounded-[22px] bg-white overflow-hidden shadow-[0_20px_60px_rgba(0,0,0,0.18)] safe-bottom`}
        onClick={(e) => e.stopPropagation()}
        onInput={() => {
          dirtyRef.current = true;
        }}
      >
        {/* «ручка» шторки на телефоне */}
        <div className="sm:hidden mx-auto mt-2 h-1.5 w-10 rounded-full bg-line-strong" />
        <div className="shrink-0 flex items-start justify-between gap-3 px-5 pt-4 pb-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {icon && <span className="text-accent shrink-0">{icon}</span>}
            <div className="min-w-0">
              <h3 className="text-[19px] font-bold tracking-tight text-ink">{title}</h3>
              {subtitle && <div className="text-[13px] text-muted mt-0.5">{subtitle}</div>}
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

        <div className="flex-1 overflow-y-auto px-5 pb-5 pt-2">{children}</div>

        {footer && (
          <div className="shrink-0 border-t border-line px-5 py-3 flex flex-wrap items-center justify-end gap-2">
            {footer}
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
