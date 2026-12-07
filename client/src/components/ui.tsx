import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  maxWidthClass?: string;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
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
  children
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/35 backdrop-blur-[2px] sm:p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`sheet-in w-full ${maxWidthClass} max-h-[92vh] flex flex-col rounded-t-[22px] sm:rounded-[22px] bg-white overflow-hidden shadow-[0_20px_60px_rgba(0,0,0,0.18)] safe-bottom`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* «ручка» шторки на телефоне */}
        <div className="sm:hidden mx-auto mt-2 h-1.5 w-10 rounded-full bg-[#D1D1D6]" />
        <div className="shrink-0 flex items-start justify-between gap-3 px-5 pt-4 pb-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {icon && <span className="text-[#2F6BEA] shrink-0">{icon}</span>}
            <div className="min-w-0">
              <h3 className="text-[19px] font-bold tracking-tight text-[#1D1D1F]">{title}</h3>
              {subtitle && <div className="text-[13px] text-[#6E6E73] mt-0.5">{subtitle}</div>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="h-8 w-8 shrink-0 rounded-full bg-[#F2F2F7] text-[#6E6E73] hover:bg-[#E8E8ED] flex items-center justify-center cursor-pointer"
          >
            <X className="h-4 w-4" strokeWidth={2.5} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 pb-5 pt-2">{children}</div>

        {footer && (
          <div className="shrink-0 border-t border-[#E5E5EA] px-5 py-3 flex flex-wrap items-center justify-end gap-2">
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
}

/** Показатель: подпись обычным текстом, крупное число, пояснение. Цвет — только у числа. */
export function KpiCard({ label, value, hint, tone = 'default' }: KpiCardProps) {
  const valueColor =
    tone === 'accent'
      ? 'text-[#2F6BEA]'
      : tone === 'success'
      ? 'text-[#248A3D]'
      : tone === 'warning'
      ? 'text-[#B25000]'
      : tone === 'danger'
      ? 'text-[#D70015]'
      : 'text-[#1D1D1F]';

  return (
    <div className="t-panel px-4 py-3.5 min-w-0">
      <div className="text-[13px] font-medium text-[#6E6E73] leading-tight">{label}</div>
      <div
        className={`text-[clamp(20px,5vw,26px)] font-bold tracking-tight tabular-nums leading-tight mt-1 whitespace-nowrap ${valueColor}`}
      >
        {value}
      </div>
      {hint && <div className="text-[12px] text-[#6E6E73] leading-snug mt-1">{hint}</div>}
    </div>
  );
}
