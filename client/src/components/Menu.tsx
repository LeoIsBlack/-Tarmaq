import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Ellipsis } from 'lucide-react';

export type MenuItem = {
  label: string;
  hint?: string;
  icon?: ReactNode;
  onSelect: () => void;
  /** Необратимое действие — красным и последним */
  danger?: boolean;
};

/**
 * Кнопка со списком редких действий (например, всё про Excel в одном месте).
 * Закрывается кликом мимо, Esc и Tab; ↑ ↓ — по пунктам.
 */
export function MenuButton({
  label,
  icon,
  items,
  className = '',
  compact = false
}: {
  label: string;
  icon?: ReactNode;
  items: MenuItem[];
  className?: string;
  /** Только «…»: подпись остаётся для чтения вслух */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    // Перехватываем раньше экрана, чтобы Esc закрыл меню, а не очистил поиск
    const onKey = (e: KeyboardEvent) => {
      const els = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
      const idx = els.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOpen(false);
        buttonRef.current?.focus({ preventScroll: true });
      } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && els.length > 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const next = e.key === 'ArrowDown' ? (idx + 1) % els.length : (idx - 1 + els.length) % els.length;
        els[next]?.focus({ preventScroll: true });
      } else if (e.key === 'Tab') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    listRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={compact ? label : undefined}
        title={compact ? label : undefined}
        className={compact ? 'bar-btn' : 't-btn-secondary'}
      >
        {compact ? (
          <Ellipsis className="h-5 w-5" />
        ) : (
          <>
            {icon}
            {label}
            <ChevronDown className={`h-4 w-4 text-faint transition-transform ${open ? 'rotate-180' : ''}`} />
          </>
        )}
      </button>
      {open && (
        <div
          ref={listRef}
          id={menuId}
          role="menu"
          aria-label={label}
          className="select-pop absolute right-0 top-full z-50 mt-1.5 w-[280px] rounded-[14px] border border-line bg-surface p-1.5 shadow-[0_12px_40px_rgba(0,0,0,0.14)]"
        >
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                it.onSelect();
              }}
              className="flex w-full min-h-11 items-center gap-3 rounded-[10px] px-3 py-2.5 text-left outline-none cursor-pointer hover:bg-fill focus-visible:bg-fill"
            >
              {it.icon && <span className={`shrink-0 ${it.danger ? 'text-danger' : 'text-muted'}`}>{it.icon}</span>}
              <span className="min-w-0">
                <span className={`block text-[15px] font-medium ${it.danger ? 'text-danger' : 'text-ink'}`}>{it.label}</span>
                {it.hint && <span className="mt-0.5 block text-[12px] leading-snug text-muted">{it.hint}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
