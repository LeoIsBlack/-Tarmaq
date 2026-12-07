import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';

export interface SelectOption<T extends string | number> {
  value: T;
  label: string;
  hint?: string;
}

interface SelectProps<T extends string | number> {
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  id?: string;
  ariaLabel?: string;
  /** Заголовок шторки на телефоне */
  title?: string;
  className?: string;
  /** Поиск по списку; по умолчанию включается, когда вариантов больше 8 */
  searchable?: boolean;
  muted?: boolean;
}

const MOBILE_QUERY = '(max-width: 639px)';

/** Выпадающий список в стиле iOS: поповер на компьютере, шторка снизу на телефоне. */
export function Select<T extends string | number>({
  value,
  options,
  onChange,
  id,
  ariaLabel,
  title,
  className = '',
  searchable,
  muted
}: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; width: number; maxHeight: number } | null>(null);
  const [mobile, setMobile] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listId = useId();

  const withSearch = searchable ?? options.length > 8;
  const selected = options.find((o) => o.value === value);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q) || o.hint?.toLowerCase().includes(q));
  }, [options, query]);

  const place = () => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = Math.max(r.width, 220);
    const left = Math.min(r.left, window.innerWidth - width - 8);
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    if (below >= 240 || below >= above) {
      setPos({ left, top: r.bottom + 6, width, maxHeight: Math.min(360, below) });
    } else {
      setPos({ left, bottom: window.innerHeight - r.top + 6, width, maxHeight: Math.min(360, above) });
    }
  };

  const openList = () => {
    setMobile(window.matchMedia(MOBILE_QUERY).matches);
    setQuery('');
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    place();
    setOpen(true);
  };

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };

  const choose = (opt: SelectOption<T>) => {
    if (opt.value !== value) onChange(opt.value);
    close();
  };

  useLayoutEffect(() => {
    if (!open) return;
    if (withSearch && !mobile) searchRef.current?.focus();
    else listRef.current?.focus();
  }, [open, withSearch, mobile]);

  useEffect(() => {
    if (!open || mobile) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!listRef.current?.parentElement?.contains(t) && !triggerRef.current?.contains(t)) close(false);
    };
    const onMove = () => place();
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, mobile]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[active]) choose(filtered[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      // не закрывать модальное окно, в котором лежит список
      e.nativeEvent.stopImmediatePropagation();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  const list = (
    <ul
      ref={listRef}
      id={listId}
      role="listbox"
      tabIndex={-1}
      aria-label={ariaLabel || title}
      onKeyDown={onListKey}
      className="overflow-auto overscroll-contain outline-none p-1.5"
      style={mobile ? { maxHeight: '60vh' } : { maxHeight: pos ? pos.maxHeight - (withSearch ? 52 : 0) : 320 }}
    >
      {filtered.length === 0 && <li className="px-3 py-3 text-[14px] text-[#8E8E93]">Ничего не найдено</li>}
      {filtered.map((o, i) => {
        const isSel = o.value === value;
        return (
          <li
            key={String(o.value)}
            data-i={i}
            role="option"
            aria-selected={isSel}
            onMouseEnter={() => setActive(i)}
            onClick={() => choose(o)}
            className={`flex items-center gap-2 rounded-[10px] px-3 cursor-pointer select-none ${
              mobile ? 'min-h-[50px] text-[17px]' : 'min-h-[38px] text-[15px]'
            } ${i === active ? 'bg-[#F2F2F7]' : ''} ${isSel ? 'font-semibold text-[#2F6BEA]' : 'text-[#1D1D1F]'}`}
          >
            <span className="min-w-0 flex-1 py-1.5">
              <span className="block truncate">{o.label}</span>
              {o.hint && <span className="block truncate text-[12px] font-normal text-[#8E8E93]">{o.hint}</span>}
            </span>
            {isSel && <Check className="h-4 w-4 shrink-0" strokeWidth={2.5} />}
          </li>
        );
      })}
    </ul>
  );

  const searchBox = withSearch && (
    <div className="relative px-1.5 pt-1.5">
      <Search className="h-4 w-4 text-[#8E8E93] absolute left-4.5 top-1/2 -translate-y-1/2 mt-[3px]" />
      <input
        ref={searchRef}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onListKey}
        placeholder="Поиск"
        aria-controls={listId}
        className="t-input w-full !h-10 !pl-9"
      />
    </div>
  );

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel ? `${ariaLabel}: ${selected?.label ?? ''}` : undefined}
        onClick={() => (open ? close() : openList())}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            openList();
          }
        }}
        className={`t-select inline-flex items-center justify-between gap-2 text-left cursor-pointer ${
          open ? '!bg-white !border-[#2F6BEA] shadow-[0_0_0_4px_rgba(47,107,234,0.15)]' : ''
        } ${className}`}
      >
        <span className={`truncate ${muted ? 'text-[#6E6E73]' : ''}`}>{selected?.label ?? '—'}</span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[#8E8E93] transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open &&
        createPortal(
          mobile ? (
            <div
              className="fixed inset-0 z-[70] flex items-end bg-black/35"
              onClick={() => close()}
              role="presentation"
            >
              <div
                className="sheet-in w-full rounded-t-[22px] bg-white safe-bottom pb-2"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-[#D1D1D6]" />
                <div className="flex items-center justify-between px-5 pt-3 pb-1">
                  <span className="text-[17px] font-bold">{title || ariaLabel || 'Выберите'}</span>
                  <button
                    type="button"
                    onClick={() => close()}
                    className="text-[17px] font-semibold text-[#2F6BEA] cursor-pointer"
                  >
                    Готово
                  </button>
                </div>
                {searchBox}
                {list}
              </div>
            </div>
          ) : (
            <div
              className="fixed z-[70] rounded-[14px] bg-white border border-[#E5E5EA] shadow-[0_12px_40px_rgba(0,0,0,0.14)] overflow-hidden select-pop"
              style={{ left: pos?.left, top: pos?.top, bottom: pos?.bottom, width: pos?.width }}
            >
              {searchBox}
              {list}
            </div>
          ),
          document.body
        )}
    </>
  );
}

/** Переключатель для 2–4 вариантов: всё видно сразу, без списка */
export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  ariaLabel
}: {
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  ariaLabel?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="grid gap-0.5 rounded-[12px] bg-[#E9E9EE] p-0.5"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={`t-tab justify-center !h-10 ${o.value === value ? 't-tab-active' : ''}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
